import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { decrypt, encrypt } from '../common/crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { FeaturesService } from '../features/features.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import type { ChannelconnectionRow, UdorastoreRow } from '../db/types';
import {
  UdoraApiClient,
  UdoraThrottledError,
  UdoraUnauthorizedError,
  type UdoraShop,
} from './udora-api.client';
import {
  newWebhookToken,
  validateUdoraCredentials,
  webhookTokenHash,
} from './udora-security';

const logger = createLogger('UdoraStore');

export const UDORA_FLAG = 'udora_integration';
export const UDORA_PROVIDER = 'udora';
const ALERT_INTERVAL_HOURS = 24;

export interface LoadedUdora {
  store: UdorastoreRow;
  conn: ChannelconnectionRow;
  token: string;
}

export interface UdoraView {
  available: boolean;
  status: 'disconnected' | 'needs_shop' | 'connected';
  udoraShop: {
    id: number;
    name: string | null;
    currency: string | null;
  } | null;
  outletId: number | null;
  writeBackEnabled: boolean;
  credentialStatus: 'rejected' | null;
  credentialStatusAt: Date | null;
  hasWebhookSecret: boolean;
  webhookPath: string | null;
  lastSyncAt: Date | null;
  lastWebhookAt: Date | null;
  lastError: string | null;
}

// One Udora seller connection per Requital shop, stored in the marketplace
// framework's channelconnection row (provider 'udora'): the API token encrypted
// in `credentials`, the optional webhook signing secret encrypted in
// `webhookSecret`, the Udora shopId as externalLocationId (routingKey
// 'udora:<id>' is UNIQUE, so one Udora shop binds to at most one Requital shop).
// Nothing here ever returns, logs or audits a credential.
@Injectable()
export class UdoraStoreService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly api: UdoraApiClient,
    private readonly audit: AuditLogService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  async isAvailable(shopId: number): Promise<boolean> {
    return this.features.isEnabled(shopId, UDORA_FLAG);
  }

  async assertAvailable(shopId: number): Promise<void> {
    if (!(await this.isAvailable(shopId))) {
      throw new ForbiddenException('Udora is not enabled for this shop');
    }
  }

  async findStore(shopId: number): Promise<UdorastoreRow | null> {
    const rows = await this.db.query<(UdorastoreRow & RowDataPacket)[]>(
      `SELECT * FROM udorastore WHERE shopId = ?`,
      [shopId],
    );
    return rows[0] ?? null;
  }

  async findConnection(shopId: number): Promise<ChannelconnectionRow | null> {
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE shopId = ? AND provider = 'udora' ORDER BY id LIMIT 1`,
      [shopId],
    );
    return rows[0] ?? null;
  }

  tokenOf(conn: ChannelconnectionRow): string | null {
    if (!conn.credentials) return null;
    try {
      const parsed = JSON.parse(decrypt(conn.credentials)) as {
        apiToken?: unknown;
      };
      return typeof parsed.apiToken === 'string' && parsed.apiToken
        ? sanitizeCredentialValue(parsed.apiToken)
        : null;
    } catch {
      return null;
    }
  }

  secretOf(conn: ChannelconnectionRow): string | null {
    if (!conn.webhookSecret) return null;
    try {
      const s = sanitizeCredentialValue(decrypt(conn.webhookSecret));
      return s || null;
    } catch {
      return null;
    }
  }

  // Everything a background call needs, or null when the shop is not connected,
  // has no picked Udora shop, or the flag is off.
  async load(shopId: number): Promise<LoadedUdora | null> {
    const store = await this.findStore(shopId);
    if (!store || store.status !== 'connected' || store.udoraShopId === null)
      return null;
    const conn = await this.findConnection(shopId);
    if (!conn || !conn.enabled) return null;
    const token = this.tokenOf(conn);
    if (!token) return null;
    if (!(await this.isAvailable(shopId))) return null;
    return { store, conn, token };
  }

  async view(ctx: TenantContext): Promise<UdoraView> {
    const available = await this.isAvailable(ctx.shopId);
    const store = await this.findStore(ctx.shopId);
    const conn = store ? await this.findConnection(ctx.shopId) : null;
    let webhookPath: string | null = null;
    if (store?.webhookTokenEnc && store.status !== 'disconnected') {
      try {
        webhookPath = `/udora/webhook/${decrypt(store.webhookTokenEnc)}`;
      } catch {
        webhookPath = null;
      }
    }
    const status = (store?.status ?? 'disconnected') as UdoraView['status'];
    return {
      available,
      status,
      udoraShop:
        store && store.udoraShopId !== null
          ? {
              id: store.udoraShopId,
              name: store.udoraShopName,
              currency: store.currency,
            }
          : null,
      outletId: conn?.outletId ?? null,
      writeBackEnabled: !!store?.writeBackEnabled,
      credentialStatus:
        store?.credentialStatus === 'rejected' ? 'rejected' : null,
      credentialStatusAt:
        store?.credentialStatus === 'rejected'
          ? store.credentialStatusAt
          : null,
      hasWebhookSecret: !!conn?.webhookSecret && status !== 'disconnected',
      webhookPath,
      lastSyncAt: store?.lastSyncAt ?? null,
      lastWebhookAt: store?.lastWebhookAt ?? null,
      lastError: store?.lastError ?? null,
    };
  }

  private async resolveOutlet(
    ctx: TenantContext,
    outletId: number | undefined,
  ): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      outletId !== undefined
        ? `SELECT id FROM outlet WHERE id = ? AND shopId = ?`
        : `SELECT id FROM outlet WHERE shopId = ? ORDER BY id LIMIT 1`,
      outletId !== undefined ? [outletId, ctx.shopId] : [ctx.shopId],
    );
    if (!rows[0])
      throw new BadRequestException(
        'Choose one of your outlets for Udora orders',
      );
    return rows[0].id as number;
  }

  // Lists the Udora shops the token can see. A refusal is a field error on the
  // token, a network failure is a 502 (nothing saved in either case).
  private async shopsFor(token: string): Promise<UdoraShop[]> {
    try {
      return await this.api.shops(token);
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        throw new BadRequestException({
          statusCode: 400,
          message:
            'Udora refused this API token. Copy it again from your Udora seller account.',
          fieldErrors: { apiToken: 'Udora refused this API token.' },
        });
      }
      if (e instanceof UdoraThrottledError) {
        throw new BadGatewayException(
          'Udora is limiting requests right now. Try again in a minute.',
        );
      }
      throw new BadGatewayException(
        'Could not reach Udora. Try again in a minute.',
      );
    }
  }

  // Saves (or replaces) the token and optional webhook secret, lists the Udora
  // shops the token can see and, when there is exactly one, links it. With
  // several the merchant picks one (status 'needs_shop'). Write-back is OFF
  // after every connect.
  async connect(
    ctx: TenantContext,
    dto: { apiToken: string; webhookSecret?: string | null; outletId?: number },
  ): Promise<{ view: UdoraView; shops: UdoraShop[] }> {
    await this.assertAvailable(ctx.shopId);
    const v = validateUdoraCredentials(dto);
    if (v.errors.apiToken || v.errors.webhookSecret) {
      throw new BadRequestException({
        statusCode: 400,
        message: v.errors.apiToken ?? v.errors.webhookSecret,
        fieldErrors: v.errors,
      });
    }
    const outletId = await this.resolveOutlet(ctx, dto.outletId);
    const shops = await this.shopsFor(v.apiToken);
    if (shops.length === 0) {
      throw new BadRequestException(
        'This API token cannot see any active Udora shop.',
      );
    }
    const only = shops.length === 1 ? shops[0] : null;
    const existingStore = await this.findStore(ctx.shopId);
    const keepToken =
      existingStore?.webhookTokenEnc && existingStore.status !== 'disconnected'
        ? existingStore.webhookTokenEnc
        : null;
    const token = keepToken ? decrypt(keepToken) : newWebhookToken();
    const creds = encrypt(JSON.stringify({ apiToken: v.apiToken }));
    const secret = v.webhookSecret ? encrypt(v.webhookSecret) : null;
    const now = new Date();
    try {
      await this.db.transaction(async (c) => {
        const [rows] = await c.query<(ChannelconnectionRow & RowDataPacket)[]>(
          `SELECT id FROM channelconnection WHERE shopId = ? AND provider = 'udora' ORDER BY id LIMIT 1 FOR UPDATE`,
          [ctx.shopId],
        );
        let connectionId: number;
        if (rows[0]) {
          connectionId = rows[0].id;
          await c.query(
            `UPDATE channelconnection SET outletId = ?, externalLocationId = ?, credentials = ?, webhookSecret = ?,
                    enabled = 1, locationVerifiedAt = ?, lastError = NULL, updatedAt = ?
              WHERE id = ? AND shopId = ?`,
            [
              outletId,
              only ? String(only.shopId) : null,
              creds,
              secret,
              now,
              now,
              connectionId,
              ctx.shopId,
            ],
          );
        } else {
          const [res] = await c.query(
            `INSERT INTO channelconnection (shopId, outletId, provider, externalLocationId, credentials, webhookSecret, enabled, locationVerifiedAt, updatedAt)
             VALUES (?, ?, 'udora', ?, ?, ?, 1, ?, ?)`,
            [
              ctx.shopId,
              outletId,
              only ? String(only.shopId) : null,
              creds,
              secret,
              now,
              now,
            ],
          );
          connectionId = (res as { insertId: number }).insertId;
        }
        await c.query(
          `INSERT INTO udorastore (shopId, connectionId, status, udoraShopId, udoraShopName, currency, webhookTokenHash, webhookTokenEnc,
             writeBackEnabled, credentialStatus, credentialStatusAt, credentialAlertedAt, connectedAt, disconnectedAt, nextPollAt, pollFailures, lastError, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, ?, NULL, ?, 0, NULL, ?)
           ON DUPLICATE KEY UPDATE connectionId = VALUES(connectionId), status = VALUES(status), udoraShopId = VALUES(udoraShopId),
             udoraShopName = VALUES(udoraShopName), currency = VALUES(currency), webhookTokenHash = VALUES(webhookTokenHash),
             webhookTokenEnc = VALUES(webhookTokenEnc), writeBackEnabled = 0, credentialStatus = NULL, credentialStatusAt = NULL,
             credentialAlertedAt = NULL, connectedAt = VALUES(connectedAt), disconnectedAt = NULL, nextPollAt = VALUES(nextPollAt),
             pollFailures = 0, lastError = NULL, updatedAt = VALUES(updatedAt)`,
          [
            ctx.shopId,
            connectionId,
            only ? 'connected' : 'needs_shop',
            only?.shopId ?? null,
            only?.name ?? null,
            only?.currency ?? null,
            webhookTokenHash(token),
            encrypt(token),
            now,
            now,
            now,
          ],
        );
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) {
        throw new ConflictException(
          'This Udora shop is already connected to another Requital account.',
        );
      }
      throw e;
    }
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.connected',
        entityType: 'udorastore',
        entityId: ctx.shopId,
        after: {
          udoraShopId: only?.shopId ?? null,
          shops: shops.length,
          webhookSecret: !!secret,
        },
      },
    );
    return { view: await this.view(ctx), shops };
  }

  async listShops(ctx: TenantContext): Promise<UdoraShop[]> {
    await this.assertAvailable(ctx.shopId);
    const conn = await this.findConnection(ctx.shopId);
    const token = conn ? this.tokenOf(conn) : null;
    if (!token) throw new NotFoundException('Udora is not connected');
    return this.shopsFor(token);
  }

  // The merchant's choice among the shops the token can see (re-checked here).
  async pickShop(ctx: TenantContext, udoraShopId: number): Promise<UdoraView> {
    const shops = await this.listShops(ctx);
    const shop = shops.find((s) => s.shopId === udoraShopId);
    if (!shop)
      throw new BadRequestException(
        'That Udora shop is not available to this API token',
      );
    try {
      await this.db.transaction(async (c) => {
        await c.query(
          `UPDATE channelconnection SET externalLocationId = ?, updatedAt = ? WHERE shopId = ? AND provider = 'udora'`,
          [String(shop.shopId), new Date(), ctx.shopId],
        );
        await c.query(
          `UPDATE udorastore SET udoraShopId = ?, udoraShopName = ?, currency = ?, status = 'connected', nextPollAt = ?, updatedAt = ?
            WHERE shopId = ? AND status <> 'disconnected'`,
          [
            shop.shopId,
            shop.name,
            shop.currency,
            new Date(),
            new Date(),
            ctx.shopId,
          ],
        );
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) {
        throw new ConflictException(
          'This Udora shop is already connected to another Requital account.',
        );
      }
      throw e;
    }
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.shop_selected',
        entityType: 'udorastore',
        entityId: ctx.shopId,
        after: { udoraShopId: shop.shopId },
      },
    );
    return this.view(ctx);
  }

  // Ping (no auth) plus one authenticated read. A refusal marks the token
  // rejected (no alert: the merchant is looking at the answer); success clears it.
  async testConnection(
    ctx: TenantContext,
  ): Promise<{
    ok: boolean;
    message: string;
    reachable: boolean;
    shopVisible: boolean | null;
  }> {
    await this.assertAvailable(ctx.shopId);
    const store = await this.findStore(ctx.shopId);
    const conn = await this.findConnection(ctx.shopId);
    const token = conn ? this.tokenOf(conn) : null;
    if (!store || store.status === 'disconnected' || !token) {
      throw new NotFoundException('Udora is not connected');
    }
    let reachable = false;
    try {
      reachable = await this.api.ping();
    } catch {
      reachable = false;
    }
    try {
      const shops = await this.api.shops(token);
      await this.markAccepted(ctx.shopId);
      const visible =
        store.udoraShopId === null
          ? null
          : shops.some((s) => s.shopId === store.udoraShopId);
      return {
        ok: visible !== false,
        reachable: true,
        shopVisible: visible,
        message:
          visible === false
            ? 'Connected, but the selected Udora shop is not visible to this token any more.'
            : 'Connected to Udora.',
      };
    } catch (e) {
      if (e instanceof UdoraUnauthorizedError) {
        await this.markRejected(ctx.shopId, { alert: false });
        return {
          ok: false,
          reachable,
          shopVisible: null,
          message: 'Udora refused the saved API token.',
        };
      }
      if (e instanceof UdoraThrottledError) {
        return {
          ok: false,
          reachable,
          shopVisible: null,
          message:
            'Udora is limiting requests right now. Try again in a minute.',
        };
      }
      return {
        ok: false,
        reachable,
        shopVisible: null,
        message: 'Could not reach Udora.',
      };
    }
  }

  async setWriteBack(ctx: TenantContext, enabled: boolean): Promise<UdoraView> {
    await this.assertAvailable(ctx.shopId);
    const res = await this.db.execute(
      `UPDATE udorastore SET writeBackEnabled = ?, updatedAt = ? WHERE shopId = ? AND status <> 'disconnected'`,
      [enabled ? 1 : 0, new Date(), ctx.shopId],
    );
    if (res.affectedRows === 0)
      throw new NotFoundException('Udora is not connected');
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.writeback_changed',
        entityType: 'udorastore',
        entityId: ctx.shopId,
        after: { writeBackEnabled: enabled },
      },
    );
    return this.view(ctx);
  }

  // Forgets the credentials and the webhook URL; imported orders and their links
  // stay. Queued write-backs stop (marked failed with a clear reason).
  async disconnect(ctx: TenantContext): Promise<UdoraView> {
    await this.db.transaction(async (c) => {
      await c.query(
        `UPDATE channelconnection SET enabled = 0, credentials = NULL, webhookSecret = NULL, updatedAt = ?
          WHERE shopId = ? AND provider = 'udora'`,
        [new Date(), ctx.shopId],
      );
      await c.query(
        `UPDATE udorastore SET status = 'disconnected', webhookTokenHash = NULL, webhookTokenEnc = NULL, writeBackEnabled = 0,
                credentialStatus = NULL, credentialStatusAt = NULL, disconnectedAt = ?, updatedAt = ?
          WHERE shopId = ?`,
        [new Date(), new Date(), ctx.shopId],
      );
      await c.query(
        `UPDATE udorawriteback SET status = 'failed', lastError = 'Udora was disconnected', lockedAt = NULL, updatedAt = ?
          WHERE shopId = ? AND status = 'pending'`,
        [new Date(), ctx.shopId],
      );
    });
    await this.audit.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'udora.disconnected',
        entityType: 'udorastore',
        entityId: ctx.shopId,
      },
    );
    return this.view(ctx);
  }

  // Udora refused the saved token on a call. Keeps the FIRST rejection time and,
  // when asked, alerts the merchant at most once per 24 hours (CAS on
  // credentialAlertedAt), by WhatsApp with the email fallback.
  async markRejected(shopId: number, opts: { alert: boolean }): Promise<void> {
    try {
      await this.db.execute(
        `UPDATE udorastore SET credentialStatus = 'rejected', credentialStatusAt = COALESCE(credentialStatusAt, ?), updatedAt = ?
          WHERE shopId = ? AND status <> 'disconnected'`,
        [new Date(), new Date(), shopId],
      );
      if (!opts.alert) return;
      const since = new Date(Date.now() - ALERT_INTERVAL_HOURS * 3600_000);
      const claim = await this.db.execute(
        `UPDATE udorastore SET credentialAlertedAt = ?
          WHERE shopId = ? AND status <> 'disconnected' AND (credentialAlertedAt IS NULL OR credentialAlertedAt < ?)`,
        [new Date(), shopId, since],
      );
      if (claim.affectedRows === 0) return;
      const conn = await this.findConnection(shopId);
      if (!conn) return;
      const to = await this.notifications.resolveMerchantAlertRecipient(
        shopId,
        conn.outletId,
      );
      await this.jobs.enqueue(
        shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: 'Udora refused your saved API token, so new Udora orders cannot be imported. Create a new token in your Udora seller account (Profile, API integration) and paste it in Requital: Integrations, Sales channels, Udora.',
        },
        `udora:${shopId}:credentials-rejected:${new Date().toISOString().slice(0, 13)}`,
      );
    } catch (err) {
      logger.error('could not record a rejected Udora token', {
        shopId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async markAccepted(shopId: number): Promise<void> {
    await this.db.execute(
      `UPDATE udorastore SET credentialStatus = NULL, credentialStatusAt = NULL WHERE shopId = ? AND credentialStatus IS NOT NULL`,
      [shopId],
    );
  }
}
