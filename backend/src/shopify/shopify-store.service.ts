import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { decrypt, encrypt } from '../common/crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';
import { createLogger } from '../common/logging/logger';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import type { ChannelconnectionRow, ShopifystoreRow } from '../db/types';
import {
  ShopifyApiClient,
  ShopifyUnauthorizedError,
  type GraphqlResult,
  type ShopifyTokenGrant,
} from './shopify-api.client';

const logger = createLogger('ShopifyStore');

// Refresh a little before the hour is up, so a call never races the expiry.
const REFRESH_EARLY_MS = 5 * 60_000;
const REFRESH_LEASE_MS = 30_000;
export const REAUTH_ALERT_INTERVAL_MS = 24 * 3_600_000;

export interface ShopifyTokens {
  accessToken: string;
  refreshToken: string | null;
}

export interface LoadedStore {
  store: ShopifystoreRow;
  conn: ChannelconnectionRow;
}

export function encryptTokens(t: ShopifyTokens): string {
  return encrypt(JSON.stringify({ accessToken: t.accessToken, refreshToken: t.refreshToken }));
}

function decryptTokens(value: string | null): ShopifyTokens | null {
  if (!value) return null;
  try {
    const j = JSON.parse(decrypt(value)) as Record<string, unknown>;
    if (typeof j.accessToken !== 'string' || !j.accessToken) return null;
    return {
      accessToken: sanitizeCredentialValue(j.accessToken),
      refreshToken: typeof j.refreshToken === 'string' && j.refreshToken ? sanitizeCredentialValue(j.refreshToken) : null,
    };
  } catch {
    return null;
  }
}

// Owns the connected store row and its tokens: a valid access token for every
// call (refreshed under a per-store lease so only one refresh runs at a time,
// and the new pair stored atomically), and the needs_reauth transition with its
// once-per-24h merchant alert (the payment credential safeguard's pattern).
@Injectable()
export class ShopifyStoreService {
  constructor(
    private readonly db: DatabaseService,
    private readonly api: ShopifyApiClient,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  async findByShop(shopId: number): Promise<ShopifystoreRow | null> {
    const rows = await this.db.query<(ShopifystoreRow & RowDataPacket)[]>(
      `SELECT * FROM shopifystore WHERE shopId = ?`,
      [shopId],
    );
    return rows[0] ?? null;
  }

  async load(shopId: number): Promise<LoadedStore | null> {
    const store = await this.findByShop(shopId);
    if (!store?.connectionId) return null;
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE id = ? AND shopId = ? AND provider = 'shopify'`,
      [store.connectionId, shopId],
    );
    return rows[0] ? { store, conn: rows[0] } : null;
  }

  // A usable access token, or ShopifyUnauthorizedError (and the store is then
  // needs_reauth). Never returns a token for a disconnected store.
  async accessToken(shopId: number): Promise<{ loaded: LoadedStore; token: string }> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const loaded = await this.load(shopId);
      if (!loaded || loaded.store.status !== 'connected') {
        throw new ShopifyUnauthorizedError('Shopify store is not connected');
      }
      const tokens = decryptTokens(loaded.conn.credentials);
      if (!tokens) {
        await this.markNeedsReauth(shopId, 'stored token unreadable');
        throw new ShopifyUnauthorizedError();
      }
      const exp = loaded.store.accessTokenExpiresAt;
      if (!exp || exp.getTime() - Date.now() > REFRESH_EARLY_MS) {
        return { loaded, token: tokens.accessToken };
      }
      if (!tokens.refreshToken) {
        await this.markNeedsReauth(shopId, 'access token expired and cannot be refreshed');
        throw new ShopifyUnauthorizedError();
      }
      // One refresh at a time per store: claim the lease by CAS. A loser waits
      // and re-reads (the winner's new pair).
      const claim = randomBytes(16).toString('hex');
      const res = await this.db.execute(
        `UPDATE shopifystore SET refreshClaimToken = ?, refreshClaimedAt = ?
          WHERE id = ? AND status = 'connected'
            AND (refreshClaimedAt IS NULL OR refreshClaimedAt < ?)`,
        [claim, new Date(), loaded.store.id, new Date(Date.now() - REFRESH_LEASE_MS)],
      );
      if (res.affectedRows === 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      let grant: ShopifyTokenGrant;
      try {
        grant = await this.api.refresh(loaded.store.shopDomain, tokens.refreshToken);
      } catch (e) {
        await this.db.execute(
          `UPDATE shopifystore SET refreshClaimToken = NULL, refreshClaimedAt = NULL WHERE id = ? AND refreshClaimToken = ?`,
          [loaded.store.id, claim],
        );
        if (e instanceof ShopifyUnauthorizedError) {
          await this.markNeedsReauth(shopId, 'refresh token refused');
        }
        throw e;
      }
      await this.storeGrant(loaded, grant, claim);
      return { loaded: (await this.load(shopId))!, token: grant.accessToken };
    }
    throw new Error('Shopify token refresh is busy, try again');
  }

  // Both tables in ONE transaction, and only while this caller still holds the
  // lease: the refresh token rotates on every refresh, so losing the new pair
  // would lock the store out.
  private async storeGrant(loaded: LoadedStore, grant: ShopifyTokenGrant, claim: string) {
    await this.db.transaction(async (c) => {
      const [res] = await c.query(
        `UPDATE shopifystore SET accessTokenExpiresAt = ?, refreshTokenExpiresAt = COALESCE(?, refreshTokenExpiresAt),
                refreshClaimToken = NULL, refreshClaimedAt = NULL, updatedAt = ?
          WHERE id = ? AND refreshClaimToken = ?`,
        [grant.expiresAt, grant.refreshTokenExpiresAt, new Date(), loaded.store.id, claim],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1) {
        throw new Error('lost the Shopify refresh lease');
      }
      await c.query(
        `UPDATE channelconnection SET credentials = ?, updatedAt = ? WHERE id = ? AND shopId = ?`,
        [
          encryptTokens({
            accessToken: grant.accessToken,
            refreshToken: grant.refreshToken ?? decryptTokens(loaded.conn.credentials)?.refreshToken ?? null,
          }),
          new Date(),
          loaded.conn.id,
          loaded.conn.shopId,
        ],
      );
    });
  }

  // GraphQL with the store's token. A 401 marks the store needs_reauth (the
  // caller decides whether that is a retryable failure).
  async graphql<T>(shopId: number, query: string, variables: Record<string, unknown> = {}): Promise<GraphqlResult<T> & { loaded: LoadedStore }> {
    const { loaded, token } = await this.accessToken(shopId);
    try {
      const r = await this.api.graphql<T>(loaded.store.shopDomain, token, query, variables);
      return { ...r, loaded };
    } catch (e) {
      if (e instanceof ShopifyUnauthorizedError) {
        await this.markNeedsReauth(shopId, 'Shopify refused the access token');
      }
      throw e;
    }
  }

  // connected -> needs_reauth, and the merchant is alerted at most once per 24h
  // (CAS on reauthAlertedAt). Orders keep arriving (webhooks are signed by the
  // app, not the token); write-back and Sync again wait for reconnect.
  async markNeedsReauth(shopId: number, reason: string): Promise<void> {
    const res = await this.db.execute(
      `UPDATE shopifystore SET status = 'needs_reauth', updatedAt = ? WHERE shopId = ? AND status = 'connected'`,
      [new Date(), shopId],
    );
    if (res.affectedRows > 0) logger.warn('shopify store needs re-authorisation', { shopId, reason });
    const loaded = await this.load(shopId);
    if (!loaded || loaded.store.status !== 'needs_reauth') return;
    // No outlet number: the alert still goes, by email to the owner.
    const to = await this.notifications.resolveMerchantAlertRecipient(shopId, loaded.conn.outletId);
    const now = new Date();
    await this.db.transaction(async (c) => {
      const [claim] = await c.query(
        `UPDATE shopifystore SET reauthAlertedAt = ?
          WHERE id = ? AND status = 'needs_reauth' AND (reauthAlertedAt IS NULL OR reauthAlertedAt < ?)`,
        [now, loaded.store.id, new Date(now.getTime() - REAUTH_ALERT_INTERVAL_MS)],
      );
      if ((claim as { affectedRows: number }).affectedRows === 0) return;
      await this.jobs.enqueue(
        shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: 'Requital lost access to your Shopify store. Open Requital > Integrations > Shopify and press Reconnect so orders keep syncing.',
        },
        `shopify:${loaded.store.id}:reauth:${now.getTime()}`,
        { tx: c },
      );
    });
  }
}
