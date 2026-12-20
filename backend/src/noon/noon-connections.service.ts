import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { decrypt, encrypt } from '../common/crypto';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import { FeaturesService } from '../features/features.service';
import { JobsService } from '../jobs/jobs.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { NOON_COUNTRIES, noonPlatformEnabled } from './noon-config';
import {
  NoonApiClient,
  NoonApiError,
  type NoonSession,
} from './noon-api.client';
import {
  keyIdLast4,
  NoonKeyError,
  parseNoonKeyFile,
  type NoonKeyFile,
} from './noon-key';

export const NOON_FLAG = 'noon_marketplace';
const logger = createLogger('NoonConnections');
const REJECTED_ALERT_EVERY_MS = 24 * 60 * 60_000;

export interface NoonConnectionRow {
  id: number;
  shopId: number;
  credentialsEnc: string | null;
  keyIdLast4: string | null;
  projectCode: string | null;
  countries: string[] | null;
  webhookTokenHash: string | null;
  webhookApiKeyEnc: string | null;
  enabled: boolean | number;
  status: string | null;
  statusAt: Date | null;
  lastError: string | null;
  throttledUntil: Date | null;
  rejectedAlertedAt: Date | null;
  priceMarkup: Record<string, number> | null;
  stockBuffer: number | null;
  lastPriceSyncAt: Date | null;
  lastStockSyncAt: Date | null;
  lastStockReconcileAt: Date | null;
  lastOrderAt: Date | null;
}

export const sha256 = (s: string) =>
  createHash('sha256').update(s).digest('hex');

// One noon connection per shop. The key file is encrypted at rest and never
// returned, logged or put in an audit row: the admin sees the last 4 characters
// of key_id only. Every outbound call goes through session(), which answers null
// (nothing is called) when the platform switch, the shop's feature or the
// connection is off, the credentials were rejected, or noon asked us to wait.
@Injectable()
export class NoonConnectionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly api: NoonApiClient,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly jobs: JobsService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  async available(shopId: number): Promise<boolean> {
    return (
      noonPlatformEnabled() &&
      (await this.features.isEnabled(shopId, NOON_FLAG))
    );
  }

  async assertAvailable(shopId: number): Promise<void> {
    if (!noonPlatformEnabled()) {
      throw new NotFoundException('noon is not available yet');
    }
    if (!(await this.features.isEnabled(shopId, NOON_FLAG))) {
      throw new NotFoundException('noon is not turned on for this shop');
    }
  }

  async find(shopId: number): Promise<NoonConnectionRow | null> {
    const rows = await this.db.query<(NoonConnectionRow & RowDataPacket)[]>(
      `SELECT * FROM noonconnection WHERE shopId = ?`,
      [shopId],
    );
    return rows[0] ?? null;
  }

  // The session for calls, or null when nothing may be called for this shop.
  async session(shopId: number): Promise<NoonSession | null> {
    if (!(await this.available(shopId))) return null;
    const c = await this.find(shopId);
    if (!c || !c.enabled || !c.credentialsEnc || !c.projectCode) return null;
    if (c.status === 'credentials_rejected') return null;
    if (c.throttledUntil && c.throttledUntil.getTime() > Date.now())
      return null;
    let key: NoonKeyFile;
    try {
      key = parseNoonKeyFile(decrypt(c.credentialsEnc));
    } catch {
      return null;
    }
    return { shopId, key, projectCode: c.projectCode };
  }

  // What the admin page shows. Never the key, never the webhook secrets.
  async status(ctx: TenantContext) {
    const platformEnabled = noonPlatformEnabled();
    // The shop's own flag, reported on its own so the page (and Platform
    // admin) can tell "turned off platform-wide" from "not turned on for you".
    const featureEnabled = await this.features.isEnabled(ctx.shopId, NOON_FLAG);
    const c = await this.find(ctx.shopId);
    const warehouses = await this.db.query<RowDataPacket[]>(
      `SELECT w.warehouseCode, w.name, w.countryCode, w.outletId, o.name AS outletName
         FROM noonwarehouse w LEFT JOIN outlet o ON o.id = w.outletId AND o.shopId = w.shopId
        WHERE w.shopId = ? ORDER BY w.warehouseCode`,
      [ctx.shopId],
    );
    return {
      platformEnabled,
      featureEnabled,
      connected: !!c?.credentialsEnc,
      enabled: !!c?.enabled,
      keyIdLast4: c?.keyIdLast4 ?? null,
      projectCode: c?.projectCode ?? null,
      countries: c?.countries ?? ['ae'],
      status: c?.status ?? null,
      statusAt: c?.statusAt ?? null,
      lastError: c?.lastError ?? null,
      throttledUntil: c?.throttledUntil ?? null,
      webhookConfigured: !!c?.webhookTokenHash,
      priceMarkup: c?.priceMarkup ?? {},
      stockBuffer: c?.stockBuffer ?? 0,
      lastPriceSyncAt: c?.lastPriceSyncAt ?? null,
      lastStockSyncAt: c?.lastStockSyncAt ?? null,
      lastStockReconcileAt: c?.lastStockReconcileAt ?? null,
      lastOrderAt: c?.lastOrderAt ?? null,
      warehouses: warehouses.map((w) => ({
        warehouseCode: w.warehouseCode as string,
        name: (w.name as string | null) ?? null,
        countryCode: (w.countryCode as string | null) ?? null,
        outletId: (w.outletId as number | null) ?? null,
        outletName: (w.outletName as string | null) ?? null,
      })),
    };
  }

  // Upload or replace the service-account key file. The project code comes from
  // the file unless the merchant typed one. Saving runs Test connection.
  async saveKey(
    ctx: TenantContext,
    dto: { keyFile: string; projectCode?: string; countries?: string[] },
  ) {
    await this.assertAvailable(ctx.shopId);
    let key: NoonKeyFile;
    try {
      key = parseNoonKeyFile(dto.keyFile);
    } catch (e) {
      throw new BadRequestException(
        e instanceof NoonKeyError ? e.message : 'This is not a noon key file.',
      );
    }
    const projectCode = (dto.projectCode ?? '').trim() || key.projectCode;
    if (!projectCode || !/^[A-Za-z0-9_-]{1,64}$/.test(projectCode)) {
      throw new BadRequestException(
        'Enter the noon project code (it starts with PRJ).',
      );
    }
    const countries = this.normalizeCountries(dto.countries);
    const now = new Date();
    await this.db.execute(
      `INSERT INTO noonconnection (shopId, credentialsEnc, keyIdLast4, projectCode, countries, enabled, status, statusAt, lastError, updatedAt)
       VALUES (?, ?, ?, ?, ?, 1, NULL, NULL, NULL, ?)
       ON DUPLICATE KEY UPDATE credentialsEnc = VALUES(credentialsEnc), keyIdLast4 = VALUES(keyIdLast4),
         projectCode = VALUES(projectCode), countries = VALUES(countries), enabled = 1, status = NULL,
         statusAt = NULL, lastError = NULL, throttledUntil = NULL, updatedAt = VALUES(updatedAt)`,
      [
        ctx.shopId,
        encrypt(dto.keyFile),
        keyIdLast4(key.keyId),
        projectCode,
        JSON.stringify(countries),
        now,
      ],
    );
    this.api.forget(ctx.shopId);
    await this.audit.logCtx(ctx, {
      action: 'noon.key_saved',
      entityType: 'noon_connection',
      after: { keyIdLast4: keyIdLast4(key.keyId), projectCode, countries },
    });
    return this.testConnection(ctx);
  }

  normalizeCountries(input?: string[]): string[] {
    const list = (input ?? ['ae']).map((c) => String(c).trim().toLowerCase());
    const valid = [
      ...new Set(
        list.filter((c) => (NOON_COUNTRIES as readonly string[]).includes(c)),
      ),
    ];
    if (valid.length === 0)
      throw new BadRequestException('Choose at least one country (UAE first).');
    return valid;
  }

  async updateSettings(
    ctx: TenantContext,
    dto: {
      countries?: string[];
      priceMarkup?: Record<string, number>;
      stockBuffer?: number;
      enabled?: boolean;
    },
  ) {
    await this.assertAvailable(ctx.shopId);
    const c = await this.find(ctx.shopId);
    if (!c) throw new NotFoundException('Connect noon first');
    const sets: string[] = [];
    const params: (string | number)[] = [];
    if (dto.countries !== undefined) {
      sets.push('countries = ?');
      params.push(JSON.stringify(this.normalizeCountries(dto.countries)));
    }
    if (dto.priceMarkup !== undefined) {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(dto.priceMarkup)) {
        if (!(NOON_COUNTRIES as readonly string[]).includes(k)) continue;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 500) {
          throw new BadRequestException(
            'Markup must be between 0 and 500 percent',
          );
        }
        clean[k] = Math.round(n * 100) / 100;
      }
      sets.push('priceMarkup = ?');
      params.push(JSON.stringify(clean));
    }
    if (dto.stockBuffer !== undefined) {
      const n = Number(dto.stockBuffer);
      if (!Number.isInteger(n) || n < 0 || n > 10_000) {
        throw new BadRequestException(
          'Safety buffer must be a whole number from 0 to 10000',
        );
      }
      sets.push('stockBuffer = ?');
      params.push(n);
    }
    if (dto.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(dto.enabled ? 1 : 0);
    }
    if (sets.length === 0) return this.status(ctx);
    await this.db.execute(
      `UPDATE noonconnection SET ${sets.join(', ')}, updatedAt = ? WHERE shopId = ?`,
      [...params, new Date(), ctx.shopId],
    );
    await this.audit.logCtx(ctx, {
      action: 'noon.settings_changed',
      entityType: 'noon_connection',
      after: {
        countries: dto.countries,
        priceMarkup: dto.priceMarkup,
        stockBuffer: dto.stockBuffer,
        enabled: dto.enabled,
      },
    });
    return this.status(ctx);
  }

  // Test connection = login + whoami + list warehouses. The only call allowed
  // while the credentials are marked rejected: a success clears that.
  async testConnection(ctx: TenantContext) {
    await this.assertAvailable(ctx.shopId);
    const c = await this.find(ctx.shopId);
    if (!c?.credentialsEnc || !c.projectCode)
      throw new NotFoundException('Upload the noon key file first');
    let key: NoonKeyFile;
    try {
      key = parseNoonKeyFile(decrypt(c.credentialsEnc));
    } catch {
      throw new BadRequestException(
        'The stored key file could not be read. Upload it again.',
      );
    }
    const s: NoonSession = {
      shopId: ctx.shopId,
      key,
      projectCode: c.projectCode,
    };
    this.api.forget(ctx.shopId);
    try {
      await this.api.login(s);
      await this.api.whoami(s);
      const found: { code: string; name: string | null }[] = [];
      let next: string | undefined;
      for (let page = 0; page < 10; page++) {
        const res = await this.api.listWarehouses(s, next);
        for (const w of res.warehouses ?? []) {
          if (
            typeof w.warehouse_code === 'string' &&
            /^[A-Za-z0-9_-]{1,64}$/.test(w.warehouse_code)
          ) {
            found.push({
              code: w.warehouse_code,
              name:
                typeof w.display_name === 'string'
                  ? w.display_name.slice(0, 191)
                  : null,
            });
          }
        }
        next = res.next_token || undefined;
        if (!next) break;
      }
      for (const w of found) {
        await this.db.execute(
          `INSERT INTO noonwarehouse (shopId, warehouseCode, name, updatedAt) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), updatedAt = VALUES(updatedAt)`,
          [ctx.shopId, w.code, w.name, new Date()],
        );
      }
      await this.setStatus(ctx.shopId, 'connected', null);
      return {
        ok: true as const,
        warehouses: found.length,
        status: await this.status(ctx),
      };
    } catch (e) {
      await this.recordFailure(ctx.shopId, e, { fromTest: true });
      const msg =
        e instanceof NoonApiError && e.kind === 'credentials_rejected'
          ? 'noon refused this key. Check it is the right file and that it has not been removed or expired.'
          : e instanceof NoonApiError && e.kind === 'rate_limited'
            ? 'noon asked us to slow down. Try again in a minute.'
            : 'Could not reach noon. Try again in a minute.';
      return {
        ok: false as const,
        message: msg,
        status: await this.status(ctx),
      };
    }
  }

  async setStatus(shopId: number, status: string, error: string | null) {
    await this.db.execute(
      `UPDATE noonconnection SET status = ?, statusAt = ?, lastError = ?, throttledUntil = NULL,
         rejectedAlertedAt = IF(? = 'connected', NULL, rejectedAlertedAt), updatedAt = ?
       WHERE shopId = ?`,
      [
        status,
        new Date(),
        error ? error.slice(0, 500) : null,
        status,
        new Date(),
        shopId,
      ],
    );
  }

  // The circuit breaker. Credentials rejected: everything pauses (session()
  // answers null) until a successful Test connection or a new key, and the
  // merchant is alerted at most once a day. Rate limited: pause until noon's
  // Retry-After (at least a minute). Other failures: recorded, nothing pauses.
  async recordFailure(
    shopId: number,
    e: unknown,
    opts: { fromTest?: boolean } = {},
  ) {
    if (!(e instanceof NoonApiError)) {
      logger.error('noon call failed', {
        shopId,
        error: e instanceof Error ? e.name : 'unknown',
      });
      await this.db.execute(
        `UPDATE noonconnection SET lastError = ?, updatedAt = ? WHERE shopId = ?`,
        ['Unexpected error while talking to noon', new Date(), shopId],
      );
      return;
    }
    logger.warn('noon call failed', {
      shopId,
      kind: e.kind,
      httpStatus: e.httpStatus,
    });
    const now = new Date();
    if (e.kind === 'credentials_rejected') {
      await this.db.execute(
        `UPDATE noonconnection SET status = 'credentials_rejected', statusAt = ?, lastError = ?, updatedAt = ? WHERE shopId = ?`,
        [now, e.message.slice(0, 500), now, shopId],
      );
      if (!opts.fromTest) await this.alertRejected(shopId);
      return;
    }
    if (e.kind === 'rate_limited') {
      const until = new Date(
        Date.now() + Math.max(60, e.retryAfterSeconds ?? 60) * 1000,
      );
      await this.db.execute(
        `UPDATE noonconnection SET status = 'rate_limited', statusAt = ?, throttledUntil = ?, lastError = ?, updatedAt = ? WHERE shopId = ?`,
        [now, until, 'noon asked us to slow down', now, shopId],
      );
      return;
    }
    await this.db.execute(
      `UPDATE noonconnection SET lastError = ?, updatedAt = ? WHERE shopId = ?`,
      [e.message.slice(0, 500), now, shopId],
    );
  }

  private async alertRejected(shopId: number) {
    // Once per day: a CAS on rejectedAlertedAt, so two failing workers send one.
    const claim = await this.db.execute(
      `UPDATE noonconnection SET rejectedAlertedAt = ?
        WHERE shopId = ? AND (rejectedAlertedAt IS NULL OR rejectedAlertedAt < ?)`,
      [new Date(), shopId, new Date(Date.now() - REJECTED_ALERT_EVERY_MS)],
    );
    if (claim.affectedRows === 0) return;
    const outlet = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE shopId = ? ORDER BY id LIMIT 1`,
      [shopId],
    );
    if (!outlet[0]) return;
    const to = await this.notifications.resolveMerchantAlertRecipient(
      shopId,
      outlet[0].id as number,
    );
    await this.jobs.enqueue(
      shopId,
      'send_merchant_whatsapp_alert',
      {
        to,
        body: 'noon refused your API key, so products, prices, stock and orders are paused. Open Integrations > noon in Requital and upload a new key file.',
      },
      `noon:rejected:${shopId}:${new Date().toISOString().slice(0, 10)}`,
    );
  }

  // Map a noon warehouse to one of THIS shop's outlets (or unmap with null).
  // Creates the anchor channelconnection the order import uses.
  async mapWarehouse(
    ctx: TenantContext,
    warehouseCode: string,
    outletId: number | null,
  ) {
    await this.assertAvailable(ctx.shopId);
    const c = await this.find(ctx.shopId);
    if (!c?.projectCode) throw new NotFoundException('Connect noon first');
    const wh = await this.db.query<RowDataPacket[]>(
      `SELECT id, outletId, channelConnectionId FROM noonwarehouse WHERE shopId = ? AND warehouseCode = ?`,
      [ctx.shopId, warehouseCode],
    );
    if (!wh[0])
      throw new NotFoundException(
        'Warehouse not found. Run Test connection to load your warehouses.',
      );
    if (outletId !== null) {
      // Outlet ownership: the outlet must belong to the caller's shop.
      const outlet = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
        [outletId, ctx.shopId],
      );
      if (!outlet[0]) throw new NotFoundException('Outlet not found');
    }
    const externalLocationId = `${c.projectCode}:${warehouseCode}`;
    try {
      await this.db.transaction(async (conn) => {
        // Retire any anchor this warehouse had (a remap or an unmap).
        await conn.query(
          `UPDATE channelconnection SET enabled = 0, updatedAt = ?
            WHERE shopId = ? AND provider = 'noon' AND externalLocationId = ?`,
          [new Date(), ctx.shopId, externalLocationId],
        );
        let anchorId: number | null = null;
        if (outletId !== null) {
          const [existing] = await conn.query<RowDataPacket[]>(
            `SELECT id FROM channelconnection WHERE outletId = ? AND provider = 'noon' AND shopId = ? FOR UPDATE`,
            [outletId, ctx.shopId],
          );
          if (existing[0]) {
            anchorId = existing[0].id as number;
            await conn.query(
              `UPDATE channelconnection SET externalLocationId = ?, enabled = 1, locationVerifiedAt = ?, updatedAt = ? WHERE id = ?`,
              [externalLocationId, new Date(), new Date(), anchorId],
            );
          } else {
            const [res] = await conn.query(
              `INSERT INTO channelconnection (shopId, outletId, provider, externalLocationId, credentials, webhookSecret, enabled, locationVerifiedAt, updatedAt)
               VALUES (?, ?, 'noon', ?, NULL, NULL, 1, ?, ?)`,
              [
                ctx.shopId,
                outletId,
                externalLocationId,
                new Date(),
                new Date(),
              ],
            );
            anchorId = (res as { insertId: number }).insertId;
          }
        }
        await conn.query(
          `UPDATE noonwarehouse SET outletId = ?, channelConnectionId = ?, updatedAt = ? WHERE id = ?`,
          [outletId, anchorId, new Date(), wh[0].id],
        );
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) {
        throw new ConflictException(
          'That noon warehouse is already connected to another Requital shop.',
        );
      }
      throw e;
    }
    await this.audit.logCtx(ctx, {
      action: 'noon.warehouse_mapped',
      entityType: 'noon_connection',
      after: { warehouseCode, outletId },
    });
    return this.status(ctx);
  }

  // New webhook URL token and API key, shown ONCE (only the token's hash and the
  // encrypted key are stored). Paste both into the warehouse in Seller Lab.
  async regenerateWebhook(ctx: TenantContext) {
    await this.assertAvailable(ctx.shopId);
    const c = await this.find(ctx.shopId);
    if (!c) throw new NotFoundException('Connect noon first');
    const token = randomBytes(24).toString('base64url');
    const apiKey = randomBytes(24).toString('base64url');
    await this.db.execute(
      `UPDATE noonconnection SET webhookTokenHash = ?, webhookApiKeyEnc = ?, updatedAt = ? WHERE shopId = ?`,
      [sha256(token), encrypt(apiKey), new Date(), ctx.shopId],
    );
    await this.audit.logCtx(ctx, {
      action: 'noon.webhook_regenerated',
      entityType: 'noon_connection',
      after: {},
    });
    return { webhookPath: `/noon/webhook/${token}`, apiKey };
  }

  // Webhook routing: the connection comes ONLY from the URL token. The API key
  // header is compared in constant time. null = reject (same 2xx answer to noon,
  // nothing stored).
  async authenticateWebhook(
    token: string,
    presentedKey: string | null,
  ): Promise<NoonConnectionRow | null> {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
    const rows = await this.db.query<(NoonConnectionRow & RowDataPacket)[]>(
      `SELECT * FROM noonconnection WHERE webhookTokenHash = ?`,
      [sha256(token)],
    );
    const c = rows[0];
    if (!c || !c.webhookApiKeyEnc || !c.enabled) return null;
    if (!(await this.available(c.shopId))) return null;
    if (!presentedKey) return null;
    let expected: string;
    try {
      expected = decrypt(c.webhookApiKeyEnc);
    } catch {
      return null;
    }
    const a = Buffer.from(sha256(presentedKey));
    const b = Buffer.from(sha256(expected));
    return a.length === b.length && timingSafeEqual(a, b) ? c : null;
  }

  async disconnect(ctx: TenantContext) {
    await this.assertAvailable(ctx.shopId);
    await this.db.transaction(async (conn) => {
      await conn.query(
        `UPDATE noonconnection SET credentialsEnc = NULL, keyIdLast4 = NULL, webhookTokenHash = NULL,
           webhookApiKeyEnc = NULL, enabled = 0, status = NULL, updatedAt = ? WHERE shopId = ?`,
        [new Date(), ctx.shopId],
      );
      await conn.query(
        `UPDATE channelconnection SET enabled = 0, updatedAt = ? WHERE shopId = ? AND provider = 'noon'`,
        [new Date(), ctx.shopId],
      );
    });
    this.api.forget(ctx.shopId);
    await this.audit.logCtx(ctx, {
      action: 'noon.disconnected',
      entityType: 'noon_connection',
      after: {},
    });
    return this.status(ctx);
  }

  // The admin page's sync log (no credentials, no customer data).
  async recentLog(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT kind, ok, itemCount, httpStatus, detail, createdAt FROM noonsynclog
        WHERE shopId = ? ORDER BY id DESC LIMIT 100`,
      [shopId],
    );
    return rows.map((r) => ({
      kind: r.kind as string,
      ok: !!r.ok,
      itemCount: (r.itemCount as number | null) ?? null,
      httpStatus: (r.httpStatus as number | null) ?? null,
      detail: (r.detail as string | null) ?? null,
      createdAt: r.createdAt as Date,
    }));
  }

  async log(
    shopId: number,
    kind: string,
    ok: boolean,
    detail: string | null,
    itemCount: number | null = null,
    httpStatus: number | null = null,
  ) {
    await this.db.execute(
      `INSERT INTO noonsynclog (shopId, kind, ok, itemCount, httpStatus, detail) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        shopId,
        kind.slice(0, 16),
        ok ? 1 : 0,
        itemCount,
        httpStatus,
        detail ? detail.slice(0, 500) : null,
      ],
    );
  }
}
