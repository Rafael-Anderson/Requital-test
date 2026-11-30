import { createHash } from 'crypto';
import {
  ForbiddenException,
  GoneException,
  Injectable,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { ShopifyoauthstateRow } from '../db/types';
import { ShopifyApiClient, type ShopifyTokenGrant } from './shopify-api.client';
import { missingScopes, readShopifyConfig, shopifyWebhookUrl } from './shopify-config';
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

  // RETIRED (2026-11-30, Shopify App Store requirement 2.3.1): Requital no longer
  // asks a merchant to type their myshopify.com address. A merchant installs the
  // app from the Shopify App Store and links it from the embedded App Home with a
  // one-time code (ShopifyAppHomeService). The route answers 410 so an old admin
  // tab gets a clear message instead of starting an install outside Shopify.
  start(): never {
    throw new GoneException(
      'Install Requital from the Shopify App Store, then link it to this shop with a link code from Settings > Integrations > Sales channels.',
    );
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
    await this.afterConnected({ shopId: st.shopId, userId: st.userId }, domain, grant, 'shopify.connected');
    return { ok: true, shopId: st.shopId };
  }

  // After commit: name, webhooks, backfill, audit. A failure here leaves a
  // connected store the merchant can "Sync again" (webhooks are retried by the
  // next relink); it never undoes the connection.
  async afterConnected(
    target: { shopId: number; userId: number },
    domain: string,
    grant: ShopifyTokenGrant,
    action: 'shopify.connected' | 'shopify.linked',
  ): Promise<void> {
    const cfg = readShopifyConfig();
    try {
      const r = await this.stores.graphql<{ shop: { name?: string } }>(target.shopId, `{ shop { name } }`);
      const name = typeof r.data.shop?.name === 'string' ? r.data.shop.name.slice(0, 255) : null;
      await this.db.execute(`UPDATE shopifystore SET shopName = ? WHERE shopId = ?`, [name, target.shopId]);
    } catch (e) {
      logger.warn('shopify shop name lookup failed', { shopId: target.shopId, error: e instanceof Error ? e.message.slice(0, 120) : 'error' });
    }
    if (cfg) await this.registerWebhooks(target.shopId, shopifyWebhookUrl(cfg));
    await this.db.execute(
      `UPDATE shopifystore SET backfillStatus = 'running', backfillCursor = NULL, backfillSince = ?, backfillImported = 0,
              backfillSkipped = 0, backfillFailed = 0, backfillStartedAt = ?, backfillFinishedAt = NULL, backfillNextAt = ?, backfillError = NULL
        WHERE shopId = ?`,
      [new Date(Date.now() - 60 * 86_400_000), new Date(), new Date(), target.shopId],
    );
    await this.audit.log(
      { shopId: target.shopId, actorUserId: target.userId },
      { action, entityType: 'shopifystore', after: { shopDomain: domain, scopes: grant.scope } },
    );
  }

  // Connection row (reused across reconnects of the same shop) and the store row,
  // in one transaction. The routingKey UNIQUE index refuses a store another shop
  // has connected (race-safe; the start check is only a friendly early answer).
  //
  // `inTx` runs first inside the same transaction (the link flow claims its
  // one-time code there, so a code is consumed only together with the
  // connection it creates).
  async storeConnection(
    st: { shopId: number; outletId: number },
    domain: string,
    grant: ShopifyTokenGrant,
    inTx?: (c: PoolConnection) => Promise<void>,
  ): Promise<boolean> {
    const creds = encryptTokens({ accessToken: grant.accessToken, refreshToken: grant.refreshToken });
    try {
      await this.db.transaction(async (c) => {
        if (inTx) await inTx(c);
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
