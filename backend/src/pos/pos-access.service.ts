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
import { roundingCoins } from './pos-rounding';

export type PosSettings = Omit<
  PossettingRow,
  'shopId' | 'updatedAt' | 'cashRounding'
> & { cashRounding: number | null };

const DEFAULTS: PosSettings = {
  mode: 'counter',
  cashierMaxDiscountPercent: 0,
  cashierCustomItems: false,
  cashierRefunds: false,
  receiptFooter: null,
  serviceChargePercent: 0,
  waiterPayments: false,
  kitchenOrders: 'none',
  kitchenLateMinutes: 15,
  guestOrders: 'off',
  kioskOn: false,
  bookingOn: false,
  bookingAuto: false,
  bookingMinutes: 90,
  bookingMaxGuests: 8,
  bookingDays: 30,
  bookingNoticeMinutes: 60,
  cashRounding: null,
};
const COLUMNS = Object.keys(DEFAULTS) as (keyof PosSettings)[];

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

  // Price lists serve the till and company sales. One of the two is enough.
  async assertLists(shopId: number) {
    if (!(await this.features.isEnabled(shopId, 'company_sales')))
      await this.assertOn(shopId);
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
      `SELECT ${COLUMNS.join(', ')} FROM possetting WHERE shopId = ?`,
      [shopId],
    );
    const row = rows[0];
    if (!row) return { ...DEFAULTS };
    return {
      ...row,
      cashierMaxDiscountPercent: Number(row.cashierMaxDiscountPercent),
      cashierCustomItems: Boolean(row.cashierCustomItems),
      cashierRefunds: Boolean(row.cashierRefunds),
      serviceChargePercent: Number(row.serviceChargePercent),
      waiterPayments: Boolean(row.waiterPayments),
      kioskOn: Boolean(row.kioskOn),
      bookingOn: Boolean(row.bookingOn),
      bookingAuto: Boolean(row.bookingAuto),
      cashRounding: row.cashRounding === null ? null : Number(row.cashRounding),
    };
  }

  async save(ctx: TenantContext, dto: PosSettingsDto) {
    await this.assertOn(ctx.shopId);
    const before = await this.settings(ctx.shopId);
    const { receiptFooter, ...rest } = dto;
    if (dto.cashRounding && dto.cashRounding !== before.cashRounding) {
      const [shop] = await this.db.query<RowDataPacket[]>(
        `SELECT currency FROM shop WHERE id = ?`,
        [ctx.shopId],
      );
      if (!roundingCoins(shop.currency as string).includes(dto.cashRounding))
        throw new BadRequestException(
          'Choose a coin of your currency to round cash to',
        );
    }
    // What was not sent stays as it is.
    const next: PosSettings = {
      ...before,
      ...Object.fromEntries(
        Object.entries(rest).filter(([, v]) => v !== undefined),
      ),
      ...(receiptFooter === undefined
        ? {}
        : { receiptFooter: receiptFooter.trim() || null }),
    };
    await this.db.execute(
      `INSERT INTO possetting (shopId, ${COLUMNS.join(', ')})
       VALUES (?, ${COLUMNS.map(() => '?').join(', ')}) AS n
       ON DUPLICATE KEY UPDATE ${COLUMNS.map((c) => `${c} = n.${c}`).join(', ')}`,
      [ctx.shopId, ...COLUMNS.map((c) => next[c])],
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
    // The kitchen may do nothing at the till, which is what `waiter` below says too.
    const kitchen = ctx.role === 'kitchen';
    const waiter = ctx.role === 'waiter' || kitchen;
    const cashier = ctx.role === 'cashier' || waiter;
    return {
      // A waiter takes orders. Money, discounts and customers are for the till.
      orders: !kitchen,
      kitchen: !waiter || kitchen,
      pay: !kitchen && (!waiter || s.waiterPayments),
      discount: !waiter,
      discountMaxPercent: waiter
        ? 0
        : cashier
          ? s.cashierMaxDiscountPercent
          : null,
      customers: !waiter,
      sales: !waiter,
      till: !waiter,
      customItems: !cashier || (s.cashierCustomItems && !waiter),
      refund: !cashier || (s.cashierRefunds && !waiter),
      // Taking the service charge off a bill.
      service: !cashier,
      // Special price lists they may choose by hand: some are only for managers.
      priceLists: waiter ? 'none' : cashier ? 'some' : 'all',
      settings: ['admin', 'manager'].includes(ctx.role),
      floor: ['admin', 'manager', 'branch'].includes(ctx.role),
      tills: ['admin', 'manager', 'branch'].includes(ctx.role),
      dayReport: !cashier,
      // Bookings with a phone number. A waiter sees who comes, on the plan.
      bookings: !waiter,
    };
  }

  // Everything the till needs to open.
  async start(ctx: TenantContext) {
    await this.assertOn(ctx.shopId);
    const [settings, shops, outlets, stations] = await Promise.all([
      this.settings(ctx.shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT name, displayName, currency, taxInclusive, practiceKind FROM shop WHERE id = ?`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, name FROM outlet WHERE shopId = ? AND active = 1 ORDER BY id`,
        [ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, name FROM posstation WHERE shopId = ? AND removedAt IS NULL ORDER BY sortOrder, id`,
        [ctx.shopId],
      ),
    ]);
    const shop = shops[0];
    return {
      mode: settings.mode,
      serviceChargePercent: settings.serviceChargePercent,
      cashRounding: settings.cashRounding,
      guests:
        settings.kioskOn || ['ask', 'direct'].includes(settings.guestOrders),
      bookings: settings.bookingOn,
      currency: shop.currency as string,
      taxInclusive: Boolean(shop.taxInclusive),
      // Not NULL: this is practice mode, and nothing here is real.
      practice: (shop.practiceKind as string | null) ?? null,
      shopName: (shop.displayName as string | null) || (shop.name as string),
      outlets: outlets
        .filter((o) => !isOutletPinned(ctx) || o.id === ctx.outletId)
        .map((o) => ({ id: o.id as number, name: o.name as string })),
      stations: stations.map((s) => ({
        id: s.id as number,
        name: s.name as string,
      })),
      can: this.can(ctx, settings),
    };
  }
}
