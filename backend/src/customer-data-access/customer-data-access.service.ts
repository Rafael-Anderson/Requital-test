import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import { SchedulerService } from '../jobs/scheduler.service';

const logger = createLogger('CustomerDataAccess');

// Rows older than this are purged nightly.
export const ACCESS_LOG_RETENTION_DAYS = 365;
const PURGE_BATCH = 5_000;

export type AccessResource =
  | 'order'
  | 'customer'
  | 'export'
  | 'shopify_app_orders'
  // A Udora Preview: Udora orders read live (masked phones, addresses). The
  // resourceId is the linked Udora shop (udorashoplink.id).
  | 'udora_preview';

export interface AccessEntry {
  resourceType: AccessResource;
  resourceId?: number | null;
  // The export kind for resourceType 'export'. A fixed identifier, never data.
  detail?: string | null;
}

export interface AccessLogRow {
  id: number;
  actorType: string;
  userId: number | null;
  actorName: string | null;
  impersonatedByPlatformAdminId: number | null;
  externalUserId: string | null;
  resourceType: string;
  resourceId: number | null;
  detail: string | null;
  ip: string | null;
  accessedAt: Date;
}

const ip = (raw: unknown): string | null =>
  typeof raw === 'string' && raw.length > 0 ? raw.slice(0, 64) : null;

// Who opened which customer's personal data (protected customer data level 2).
// Records the record id, never the data. A failed write is logged and
// swallowed (the same choice AuditLogService makes): an access log that fails
// must not stop a merchant reading their own order.
@Injectable()
export class CustomerDataAccessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
  ) {}

  async logStaff(ctx: TenantContext, entry: AccessEntry, reqIp: unknown): Promise<void> {
    // A driver context is not staff and never reaches the staff routes.
    await this.insert({
      shopId: ctx.shopId,
      actorType: 'staff',
      userId: ctx.userId,
      impersonatedBy: ctx.impersonatedByPlatformAdminId ?? null,
      externalUserId: null,
      entry,
      ip: ip(reqIp),
    });
  }

  async logShopifyApp(shopId: number, shopifyUserId: string | null, entry: AccessEntry, reqIp: unknown): Promise<void> {
    await this.insert({
      shopId,
      actorType: 'shopify_app',
      userId: null,
      impersonatedBy: null,
      externalUserId: shopifyUserId ? shopifyUserId.slice(0, 64) : null,
      entry,
      ip: ip(reqIp),
    });
  }

  // A platform admin (Requital staff, platform tier) reading a shop's customer
  // data, e.g. the Udora Preview. actorType 'platform_admin'; the admin's id is
  // recorded in impersonatedByPlatformAdminId (the column that already names a
  // platform admin), userId stays NULL.
  async logPlatformAdmin(
    shopId: number,
    platformAdminId: number,
    entry: AccessEntry,
    reqIp: unknown,
  ): Promise<void> {
    await this.insert({
      shopId,
      actorType: 'platform_admin',
      userId: null,
      impersonatedBy: platformAdminId,
      externalUserId: null,
      entry,
      ip: ip(reqIp),
    });
  }

  private async insert(r: {
    shopId: number;
    actorType: string;
    userId: number | null;
    impersonatedBy: number | null;
    externalUserId: string | null;
    entry: AccessEntry;
    ip: string | null;
  }): Promise<void> {
    try {
      await this.db.execute(
        `INSERT INTO customerdataaccess
           (shopId, actorType, userId, impersonatedByPlatformAdminId, externalUserId, resourceType, resourceId, detail, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          r.shopId,
          r.actorType,
          r.userId,
          r.impersonatedBy,
          r.externalUserId,
          r.entry.resourceType,
          r.entry.resourceId ?? null,
          r.entry.detail ? r.entry.detail.slice(0, 64) : null,
          r.ip,
        ],
      );
    } catch (e) {
      logger.error('customer data access log write failed', {
        shopId: r.shopId,
        resourceType: r.entry.resourceType,
        error: e instanceof Error ? e.message.slice(0, 160) : 'error',
      });
    }
  }

  // Newest first, one shop only. Shown to the shop's admins and to platform staff.
  async list(shopId: number, page: number, pageSize: number): Promise<{ data: AccessLogRow[]; page: number; pageSize: number; total: number }> {
    const offset = (page - 1) * pageSize;
    const rows = await this.db.query<(AccessLogRow & RowDataPacket)[]>(
      `SELECT a.id, a.actorType, a.userId, u.name AS actorName, a.impersonatedByPlatformAdminId, a.externalUserId,
              a.resourceType, a.resourceId, a.detail, a.ip, a.accessedAt
         FROM customerdataaccess a
         LEFT JOIN user u ON u.id = a.userId AND u.shopId = a.shopId
        WHERE a.shopId = ?
        ORDER BY a.id DESC
        LIMIT ? OFFSET ?`,
      [shopId, pageSize, offset],
    );
    const total = await this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM customerdataaccess WHERE shopId = ?`, [shopId]);
    return { data: rows.map((r) => ({ ...r })), page, pageSize, total: Number(total[0].n) };
  }

  @Cron('17 3 * * *')
  async nightly(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('customer-data-access-purge', 600, async () => {
      await this.purge();
    });
  }

  // Deletes rows older than the retention window, in batches.
  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - ACCESS_LOG_RETENTION_DAYS * 86_400_000);
    let removed = 0;
    for (;;) {
      const res = await this.db.execute(`DELETE FROM customerdataaccess WHERE accessedAt < ? ORDER BY id LIMIT ${PURGE_BATCH}`, [cutoff]);
      removed += res.affectedRows;
      if (res.affectedRows < PURGE_BATCH) break;
    }
    if (removed > 0) logger.info('customer data access log purged', { removed });
    return removed;
  }
}
