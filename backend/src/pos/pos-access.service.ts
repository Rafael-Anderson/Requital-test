import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { PossettingRow, PostabRow } from '../db/types';
import { FeaturesService } from '../features/features.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import type { TenantContext } from '../common/tenant-context';
import type { PosSettingsDto } from './pos.dto';

export type PosSettings = Omit<PossettingRow, 'shopId' | 'updatedAt'>;

const DEFAULTS: PosSettings = {
  mode: 'counter',
  cashierMaxDiscountPercent: 0,
  cashierCustomItems: false,
  cashierRefunds: false,
  receiptFooter: null,
};

// Who may use the till, at which branch, and what the owner allows a cashier.
@Injectable()
export class PosAccessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly features: FeaturesService,
    private readonly branchRoles: BranchRolesService,
    private readonly auditLog: AuditLogService,
  ) {}

  async assertOn(shopId: number) {
    if (!(await this.features.isEnabled(shopId, 'point_of_sale')))
      throw new NotFoundException('Point of sale is not available');
  }

  // The branch this request works at. Somebody tied to one branch may name it or leave
  // it out; naming another one is the same 404 as a branch that does not exist.
  async outlet(ctx: TenantContext, requested?: number): Promise<number> {
    await this.assertOn(ctx.shopId);
    const id = resolveOutletFilter(ctx, requested);
    if (id === undefined) throw new BadRequestException('Choose a branch');
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!rows.length || (requested !== undefined && requested !== id))
      throw new NotFoundException('Branch not found');
    await this.branchRoles.assertPermission(ctx, id, 'orders.create');
    return id;
  }

  async findTab(ctx: TenantContext, key: string): Promise<PostabRow | null> {
    await this.assertOn(ctx.shopId);
    const rows = await this.db.query<(PostabRow & RowDataPacket)[]>(
      `SELECT * FROM postab WHERE shopId = ? AND clientKey = ?`,
      [ctx.shopId, key],
    );
    const tab = rows[0];
    if (!tab) return null;
    if (isOutletPinned(ctx) && ctx.outletId !== tab.outletId)
      throw new NotFoundException('Bill not found');
    await this.branchRoles.assertPermission(ctx, tab.outletId, 'orders.create');
    return tab;
  }

  async tab(ctx: TenantContext, key: string): Promise<PostabRow> {
    const tab = await this.findTab(ctx, key);
    if (!tab) throw new NotFoundException('Bill not found');
    return tab;
  }

  async settings(shopId: number): Promise<PosSettings> {
    const rows = await this.db.query<(PossettingRow & RowDataPacket)[]>(
      `SELECT mode, cashierMaxDiscountPercent, cashierCustomItems, cashierRefunds, receiptFooter
         FROM possetting WHERE shopId = ?`,
      [shopId],
    );
    const row = rows[0];
    if (!row) return { ...DEFAULTS };
    return {
      ...row,
      cashierMaxDiscountPercent: Number(row.cashierMaxDiscountPercent),
      cashierCustomItems: Boolean(row.cashierCustomItems),
      cashierRefunds: Boolean(row.cashierRefunds),
    };
  }

  async save(ctx: TenantContext, dto: PosSettingsDto) {
    await this.assertOn(ctx.shopId);
    const before = await this.settings(ctx.shopId);
    const next: PosSettings = {
      mode: dto.mode ?? before.mode,
      cashierMaxDiscountPercent:
        dto.cashierMaxDiscountPercent ?? before.cashierMaxDiscountPercent,
      cashierCustomItems: dto.cashierCustomItems ?? before.cashierCustomItems,
      cashierRefunds: dto.cashierRefunds ?? before.cashierRefunds,
      receiptFooter:
        dto.receiptFooter === undefined
          ? before.receiptFooter
          : dto.receiptFooter.trim() || null,
    };
    await this.db.execute(
      `INSERT INTO possetting (shopId, mode, cashierMaxDiscountPercent, cashierCustomItems, cashierRefunds, receiptFooter)
       VALUES (?, ?, ?, ?, ?, ?) AS n
       ON DUPLICATE KEY UPDATE mode = n.mode, cashierMaxDiscountPercent = n.cashierMaxDiscountPercent,
         cashierCustomItems = n.cashierCustomItems, cashierRefunds = n.cashierRefunds, receiptFooter = n.receiptFooter`,
      [
        ctx.shopId,
        next.mode,
        next.cashierMaxDiscountPercent,
        next.cashierCustomItems,
        next.cashierRefunds,
        next.receiptFooter,
      ],
    );
    await this.auditLog.logCtx(ctx, {
      action: 'pos.settings_changed',
      entityType: 'shop',
      entityId: ctx.shopId,
      before: { ...before },
      after: { ...next },
    });
    return next;
  }

  // What this person may do at the till. NULL percent: any discount.
  can(ctx: TenantContext, s: PosSettings) {
    const cashier = ctx.role === 'cashier';
    return {
      discountMaxPercent: cashier ? s.cashierMaxDiscountPercent : null,
      customItems: !cashier || s.cashierCustomItems,
      refund: !cashier || s.cashierRefunds,
      settings: ['admin', 'manager'].includes(ctx.role),
      tills: ['admin', 'manager', 'branch'].includes(ctx.role),
      dayReport: !cashier,
    };
  }

  // Everything the till needs to open.
  async start(ctx: TenantContext) {
    await this.assertOn(ctx.shopId);
    const [settings, shops, outlets] = await Promise.all([
      this.settings(ctx.shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT name, displayName, currency, taxInclusive FROM shop WHERE id = ?`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, name FROM outlet WHERE shopId = ? AND active = 1 ORDER BY id`,
        [ctx.shopId],
      ),
    ]);
    const shop = shops[0];
    return {
      mode: settings.mode,
      currency: shop.currency as string,
      taxInclusive: Boolean(shop.taxInclusive),
      shopName: (shop.displayName as string | null) || (shop.name as string),
      outlets: outlets
        .filter((o) => !isOutletPinned(ctx) || o.id === ctx.outletId)
        .map((o) => ({ id: o.id as number, name: o.name as string })),
      can: this.can(ctx, settings),
    };
  }
}
