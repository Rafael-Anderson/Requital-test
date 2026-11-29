import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { ShopifyoauthstateRow } from '../db/types';
import { ShopifyApiClient, type ShopifyTokenGrant } from './shopify-api.client';
import { missingScopes, readShopifyConfig, shopifyCallbackUrl, shopifyWebhookUrl } from './shopify-config';
import { normaliseShopDomain } from './shopify-domain';
import { verifyShopifyQueryHmac } from './shopify-hmac';
import { encryptTokens, ShopifyStoreService } from './shopify-store.service';

const logger = createLogger('ShopifyOAuth');

export const OAUTH_STATE_TTL_MS = 10 * 60_000;
export const SHOPIFY_FLAG = 'shopify_integration' as const;

// Topics registered through the API after install. The three compliance topics
// (customers/data_request, customers/redact, shop/redact) cannot be registered
// this way: they are set in the app's configuration in the Shopify Dev
// Dashboard, pointing at the same URL.
export const SHOPIFY_WEBHOOK_TOPICS = [
  'ORDERS_CREATE',
  'ORDERS_UPDATED',
  'ORDERS_CANCELLED',
  'ORDERS_PAID',
  'APP_UNINSTALLED',
] as const;

export type CallbackResult =
  | { ok: true; shopId: number }
  | { ok: false; reason: 'invalid' | 'expired' | 'scopes' | 'taken' | 'exchange' | 'flag' | 'config' };

// outletId is checked against ctx.shopId in start() (FROM outlet WHERE id AND shopId).
export interface ConnectInput {
  shopDomain: unknown;
  outletId?: number;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class ShopifyOAuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly api: ShopifyApiClient,
    private readonly stores: ShopifyStoreService,
  ) {}

  async assertFlag(shopId: number): Promise<void> {
    if (!(await this.features.isEnabled(shopId, SHOPIFY_FLAG))) {
      throw new ForbiddenException('Shopify is not enabled for this shop');
    }
  }

  // Staff-authenticated, admin-only, shop-scoped. Returns the URL to send the
  // merchant to. The state nonce is single-use, short-lived, and bound to this
  // shop, this user, the chosen outlet and this store domain; only its hash is
  // stored.
  async start(ctx: TenantContext, input: ConnectInput) {
    await this.assertFlag(ctx.shopId);
    const cfg = readShopifyConfig();
    if (!cfg) throw new ServiceUnavailableException('Shopify is not available yet. The platform has not set it up.');
    const domain = normaliseShopDomain(input.shopDomain);
    if (!domain) {
      throw new BadRequestException('Enter your store address ending in .myshopify.com');
    }
    const outlets =
      input.outletId !== undefined
        ? await this.db.query<RowDataPacket[]>(
            `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
            [input.outletId, ctx.shopId],
          )
        : await this.db.query<RowDataPacket[]>(
            `SELECT id FROM outlet WHERE shopId = ? ORDER BY id ASC LIMIT 1`,
            [ctx.shopId],
          );
    if (!outlets[0]) throw new BadRequestException('outletId is invalid for this shop');
    const taken = await this.db.query<RowDataPacket[]>(
      `SELECT shopId FROM channelconnection WHERE routingKey = ?`,
      [`shopify:${domain}`],
    );
    if (taken[0] && taken[0].shopId !== ctx.shopId) {
      throw new ConflictException('That Shopify store is connected to another Requital account');
    }
    const state = randomBytes(32).toString('hex');
    await this.db.execute(`DELETE FROM shopifyoauthstate WHERE expiresAt < ?`, [new Date()]);
    await this.db.execute(
      `INSERT INTO shopifyoauthstate (stateHash, shopId, userId, outletId, shopDomain, expiresAt) VALUES (?, ?, ?, ?, ?, ?)`,
      [sha256(state), ctx.shopId, ctx.userId, outlets[0].id as number, domain, new Date(Date.now() + OAUTH_STATE_TTL_MS)],
    );
    const q = new URLSearchParams({
      client_id: cfg.apiKey,
      scope: cfg.scopes.join(','),
      redirect_uri: shopifyCallbackUrl(cfg),
      state,
    });
    await this.audit.logCtx(ctx, { action: 'shopify.connect_started', entityType: 'shopifystore', after: { shopDomain: domain } });
    return { authorizeUrl: `https://${domain}/admin/oauth/authorize?${q.toString()}` };
  }

  // Public (Shopify redirects the browser here; the SameSite=Strict staff cookie
  // is not sent on that cross-site navigation, which is why the state carries
  // the shop and user). Order of checks: query HMAC, domain shape, state (single
  // use, unexpired, same domain), the user is still an admin of that shop, the
  // flag, then the code exchange and the granted scopes.
  async callback(query: Record<string, unknown>): Promise<CallbackResult> {
    const cfg = readShopifyConfig();
    if (!cfg) return { ok: false, reason: 'config' };
    if (!verifyShopifyQueryHmac(query, cfg.apiSecret)) return { ok: false, reason: 'invalid' };
    const domain = normaliseShopDomain(query.shop);
    if (!domain || domain !== query.shop) return { ok: false, reason: 'invalid' };
    const state = typeof query.state === 'string' && /^[a-f0-9]{64}$/.test(query.state) ? query.state : null;
    const code = typeof query.code === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(query.code) ? query.code : null;
    if (!state || !code) return { ok: false, reason: 'invalid' };
    const rows = await this.db.query<(ShopifyoauthstateRow & RowDataPacket)[]>(
      `SELECT * FROM shopifyoauthstate WHERE stateHash = ?`,
      [sha256(state)],
    );
    const st = rows[0];
    if (!st || st.shopDomain !== domain) return { ok: false, reason: 'invalid' };
    const claim = await this.db.execute(
      `UPDATE shopifyoauthstate SET usedAt = ? WHERE stateHash = ? AND usedAt IS NULL AND expiresAt > ?`,
      [new Date(), st.stateHash, new Date()],
    );
    if (claim.affectedRows !== 1) return { ok: false, reason: 'expired' };
    const users = await this.db.query<RowDataPacket[]>(
      `SELECT u.id FROM user u JOIN shop s ON s.id = u.shopId
        WHERE u.id = ? AND u.shopId = ? AND u.role = 'admin' AND s.suspendedAt IS NULL`,
      [st.userId, st.shopId],
    );
    if (!users[0]) return { ok: false, reason: 'invalid' };
    if (!(await this.features.isEnabled(st.shopId, SHOPIFY_FLAG))) return { ok: false, reason: 'flag' };

    let grant: ShopifyTokenGrant;
    try {
      grant = await this.api.exchangeCode(domain, code);
    } catch (e) {
      logger.warn('shopify code exchange failed', { shopId: st.shopId, error: e instanceof Error ? e.message.slice(0, 120) : 'error' });
      return { ok: false, reason: 'exchange' };
    }
    if (missingScopes(grant.scope).length > 0) return { ok: false, reason: 'scopes' };

    const connected = await this.storeConnection(st, domain, grant);
    if (!connected) return { ok: false, reason: 'taken' };

    // After commit: name, webhooks, backfill. A failure here leaves a connected
    // store the merchant can "Sync again" (webhooks are retried by the next
    // reconnect); it never undoes the connection.
    try {
      const r = await this.stores.graphql<{ shop: { name?: string } }>(st.shopId, `{ shop { name } }`);
      const name = typeof r.data.shop?.name === 'string' ? r.data.shop.name.slice(0, 255) : null;
      await this.db.execute(`UPDATE shopifystore SET shopName = ? WHERE shopId = ?`, [name, st.shopId]);
    } catch (e) {
      logger.warn('shopify shop name lookup failed', { shopId: st.shopId, error: e instanceof Error ? e.message.slice(0, 120) : 'error' });
    }
    await this.registerWebhooks(st.shopId, shopifyWebhookUrl(cfg));
    await this.db.execute(
      `UPDATE shopifystore SET backfillStatus = 'running', backfillCursor = NULL, backfillSince = ?, backfillImported = 0,
              backfillSkipped = 0, backfillFailed = 0, backfillStartedAt = ?, backfillFinishedAt = NULL, backfillNextAt = ?, backfillError = NULL
        WHERE shopId = ?`,
      [new Date(Date.now() - 60 * 86_400_000), new Date(), new Date(), st.shopId],
    );
    await this.audit.log(
      { shopId: st.shopId, actorUserId: st.userId },
      { action: 'shopify.connected', entityType: 'shopifystore', after: { shopDomain: domain, scopes: grant.scope } },
    );
    return { ok: true, shopId: st.shopId };
  }

  // Connection row (reused across reconnects of the same shop) and the store row,
  // in one transaction. The routingKey UNIQUE index refuses a store another shop
  // has connected (race-safe; the start check is only a friendly early answer).
  private async storeConnection(
    st: ShopifyoauthstateRow,
    domain: string,
    grant: ShopifyTokenGrant,
  ): Promise<boolean> {
    const creds = encryptTokens({ accessToken: grant.accessToken, refreshToken: grant.refreshToken });
    try {
      await this.db.transaction(async (c) => {
        const [existing] = await c.query<RowDataPacket[]>(
          `SELECT id FROM channelconnection WHERE shopId = ? AND provider = 'shopify' ORDER BY id LIMIT 1 FOR UPDATE`,
          [st.shopId],
        );
        let connectionId: number;
        if (existing[0]) {
          connectionId = existing[0].id as number;
          // outletId is immutable while orders reference the connection only in
          // the sense that old orders keep their own outlet; new orders follow it.
          await c.query(
            `UPDATE channelconnection SET outletId = ?, externalLocationId = ?, credentials = ?, webhookSecret = NULL,
                    enabled = 1, locationVerifiedAt = ?, lastError = NULL, updatedAt = ?
              WHERE id = ? AND shopId = ?`,
            [st.outletId, domain, creds, new Date(), new Date(), connectionId, st.shopId],
          );
        } else {
          const [res] = await c.query(
            `INSERT INTO channelconnection (shopId, outletId, provider, externalLocationId, credentials, enabled, locationVerifiedAt, updatedAt)
             VALUES (?, ?, 'shopify', ?, ?, 1, ?, ?)`,
            [st.shopId, st.outletId, domain, creds, new Date(), new Date()],
          );
          connectionId = (res as { insertId: number }).insertId;
        }
        await c.query(
          `INSERT INTO shopifystore (shopId, connectionId, shopDomain, status, scopes, accessTokenExpiresAt, refreshTokenExpiresAt,
             connectedAt, disconnectedAt, reauthAlertedAt, redactedAt, updatedAt)
           VALUES (?, ?, ?, 'connected', ?, ?, ?, ?, NULL, NULL, NULL, ?)
           ON DUPLICATE KEY UPDATE connectionId = VALUES(connectionId), shopDomain = VALUES(shopDomain), status = 'connected',
             scopes = VALUES(scopes), accessTokenExpiresAt = VALUES(accessTokenExpiresAt), refreshTokenExpiresAt = VALUES(refreshTokenExpiresAt),
             refreshClaimToken = NULL, refreshClaimedAt = NULL, connectedAt = VALUES(connectedAt), disconnectedAt = NULL,
             reauthAlertedAt = NULL, redactedAt = NULL, updatedAt = VALUES(updatedAt)`,
          [st.shopId, connectionId, domain, grant.scope.slice(0, 500), grant.expiresAt, grant.refreshTokenExpiresAt, new Date(), new Date()],
        );
      });
      return true;
    } catch (e) {
      if (isDuplicateKeyError(e)) return false;
      throw e;
    }
  }

  async registerWebhooks(shopId: number, callbackUrl: string): Promise<{ registered: number; failed: number }> {
    let registered = 0;
    let failed = 0;
    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
      try {
        const r = await this.stores.graphql<{
          webhookSubscriptionCreate: { userErrors: { message: string }[] } | null;
        }>(
          shopId,
          `mutation($topic: WebhookSubscriptionTopic!, $url: URL!) {
            webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
              webhookSubscription { id } userErrors { field message }
            }
          }`,
          { topic, url: callbackUrl },
        );
        const errs = r.data.webhookSubscriptionCreate?.userErrors ?? [];
        // "already taken" on a reconnect means the subscription exists: fine.
        if (errs.length === 0 || errs.every((x) => /taken|already/i.test(x.message))) registered += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) logger.warn('shopify webhook registration incomplete', { shopId, failed });
    return { registered, failed };
  }

  // Merchant-initiated. Requital forgets the tokens and stops importing; orders
  // already imported stay. The app stays installed in Shopify until the merchant
  // removes it there (the admin says so).
  async disconnect(ctx: TenantContext) {
    await this.disconnectShop(ctx.shopId, 'merchant');
    await this.audit.logCtx(ctx, { action: 'shopify.disconnected', entityType: 'shopifystore' });
    return { disconnected: true };
  }

  async disconnectShop(shopId: number, reason: string): Promise<void> {
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE channelconnection SET enabled = 0, credentials = NULL, updatedAt = ? WHERE shopId = ? AND provider = 'shopify'`,
        [new Date(), shopId],
      );
      await c.query(
        `UPDATE shopifystore SET status = 'disconnected', disconnectedAt = ?, accessTokenExpiresAt = NULL, refreshTokenExpiresAt = NULL,
                refreshClaimToken = NULL, refreshClaimedAt = NULL,
                backfillStatus = IF(backfillStatus = 'running', 'failed', backfillStatus),
                backfillError = IF(backfillStatus = 'running', 'Store disconnected', backfillError), updatedAt = ?
          WHERE shopId = ?`,
        [new Date(), new Date(), shopId],
      );
    });
    logger.info('shopify store disconnected', { shopId, reason });
  }
}
