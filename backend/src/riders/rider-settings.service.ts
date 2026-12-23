import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
  RIDER_SETTING_DEFAULTS,
  RIDER_SETTING_KEYS,
  loadRiderSettings,
} from './rider-settings';
import type { UpdateRiderSettingsDto } from './dto';

@Injectable()
export class RiderSettingsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogService,
  ) {}

  private async scope(ctx: TenantContext, requested?: number) {
    const outletId = resolveOutletFilter(ctx, requested);
    if (outletId === undefined) return 0;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, ctx.shopId],
    );
    if (!rows[0]) throw new NotFoundException('Branch not found');
    return outletId;
  }

  async get(ctx: TenantContext, requested?: number) {
    const outletId = await this.scope(ctx, requested);
    return loadRiderSettings(
      (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
      ctx.shopId,
      outletId,
    );
  }

  // Only the fields sent are written. null = the default (shop) or "same as the
  // shop" (branch).
  async update(
    ctx: TenantContext,
    requested: number | undefined,
    dto: UpdateRiderSettingsDto,
  ) {
    const outletId = await this.scope(ctx, requested);
    const keys = RIDER_SETTING_KEYS.filter((k) => dto[k] !== undefined);
    if (keys.length) {
      const before = await this.get(ctx, requested);
      await this.db.execute(
        `INSERT INTO ridersetting (shopId, outletId, scopeKey, ${keys.join(', ')})
         VALUES (?, ?, ?, ${keys.map(() => '?').join(', ')})
             ON DUPLICATE KEY UPDATE ${keys.map((k) => `${k} = VALUES(${k})`).join(', ')}, updatedAt = NOW(3)`,
        [
          ctx.shopId,
          outletId || null,
          outletId,
          ...keys.map((k) => dto[k] ?? null),
        ],
      );
      const was: Record<string, unknown> = outletId
        ? before.branch
        : before.shop;
      await this.audit.logCtx(ctx, {
        action: 'rider_settings.updated',
        entityType: 'rider_settings',
        entityId: outletId,
        before: Object.fromEntries(keys.map((k) => [k, was[k] ?? null])),
        after: Object.fromEntries(
          keys.map((k) => [
            k,
            dto[k] ?? (outletId ? null : RIDER_SETTING_DEFAULTS[k]),
          ]),
        ),
      });
    }
    return this.get(ctx, requested);
  }
}
