import { ForbiddenException, Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { QueryParam } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { roundMoney } from '../common/currency-minor-units';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import type { Permission } from '../common/permissions';
import { pastAcceptBySql } from '../orders/marketplace-waiting';
import { FeaturesService } from '../features/features.service';
import { dateKeyInTimezone } from '../outlets/outlet-status';
import { RIDER_ONLINE } from '../riders/rider-candidates';
import { zonedTimeToUtc } from '../riders/slot-time';

const DAY = 86_400_000;

// The phone's home screen: what sold today and what needs somebody now. One request, so
// the page appears whole.
@Injectable()
export class HomeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRoles: BranchRolesService,
    private readonly features: FeaturesService,
  ) {}

  async get(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    const can = (permission: Permission) => this.can(ctx, outletId, permission);
    const [orders, dashboard, stock] = await Promise.all([
      can('orders.view'),
      ctx.role === 'cashier' ? false : can('dashboard.view'),
      ['cashier', 'order_manager'].includes(ctx.role)
        ? false
        : can('ingredients.view'),
    ]);
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT timezone, currency FROM shop WHERE id = ?`,
      [ctx.shopId],
    );
    const timezone = (shop.timezone as string | null) ?? 'Asia/Dubai';
    const currency = shop.currency as string;
    const [toAccept, ready, low, sales] = await Promise.all([
      orders ? this.toAccept(ctx.shopId, outletId) : null,
      orders ? this.readyNoRider(ctx.shopId, outletId) : null,
      stock ? this.runningLow(ctx.shopId, outletId) : null,
      dashboard
        ? this.salesToday(ctx.shopId, outletId, timezone, currency)
        : null,
    ]);
    return { timezone, currency, toAccept, ready, low, sales };
  }

  // A branch role without the permission sees the page without that part.
  private async can(
    ctx: TenantContext,
    outletId: number | undefined,
    permission: Permission,
  ): Promise<boolean> {
    if (outletId === undefined) return true;
    try {
      await this.branchRoles.assertPermission(ctx, outletId, permission);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  private async toAccept(shopId: number, outletId?: number) {
    const [r] = await this.db.query<RowDataPacket[]>(
      `SELECT SUM(late = 0) AS n, MIN(IF(late = 0, createdAt, NULL)) AS oldest,
              MIN(IF(late = 0, acceptBy, NULL)) AS acceptBy, SUM(late) AS late
         FROM (SELECT o.createdAt, ${pastAcceptBySql('o')} AS late,
                      (SELECT MIN(co.acceptBy) FROM channelorder co
                        WHERE co.orderId = o.id AND co.shopId = o.shopId AND co.state = 'pending_acceptance') AS acceptBy
                 FROM \`order\` o
                WHERE o.awaitingPayment = 0 AND o.shopId = ? AND o.status = 'pending' ${outletId === undefined ? '' : 'AND o.outletId = ?'}) t`,
      [new Date(), shopId, ...(outletId === undefined ? [] : [outletId])],
    );
    return {
      count: Number(r.n ?? 0),
      oldestAt: r.oldest as Date | null,
      // The least time left on a marketplace order; null = none has a deadline.
      acceptBy: r.acceptBy as Date | null,
      // Marketplace orders whose time to accept has passed. Never in `count`.
      late: Number(r.late ?? 0),
    };
  }

  // Only for a shop with its own riders: marked ready, and nobody has it.
  private async readyNoRider(shopId: number, outletId?: number) {
    if (!(await this.features.isEnabled(shopId, 'rider_accounts'))) return null;
    const outlet = outletId === undefined ? [] : [outletId];
    const [[r], [online]] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM \`order\` o
          WHERE o.awaitingPayment = 0 AND o.shopId = ? AND o.status = 'preparing' AND o.orderType = 'delivery' AND o.readyAt IS NOT NULL
            ${outlet.length ? 'AND o.outletId = ?' : ''}
            AND NOT EXISTS (SELECT 1 FROM deliveryrunstop s WHERE s.activeOrderId = o.id)
            AND NOT EXISTS (SELECT 1 FROM externaldelivery e WHERE e.orderId = o.id AND e.status <> 'cancelled')`,
        [shopId, ...outlet],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM driver d WHERE d.shopId = ? AND d.active = 1 AND ${RIDER_ONLINE}
          ${outlet.length ? 'AND EXISTS (SELECT 1 FROM driveroutlet x WHERE x.driverId = d.id AND x.outletId = ?)' : ''}`,
        [shopId, ...outlet],
      ),
    ]);
    return { count: Number(r.n), ridersOnline: Number(online.n) };
  }

  // The same rule as the inventory page's "Low stock only".
  private async runningLow(shopId: number, outletId?: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT i.name, i.unit, s.stockQuantity, COUNT(*) OVER () AS n
         FROM outletingredientstock s JOIN ingredient i ON i.id = s.ingredientId
        WHERE i.shopId = ? AND i.trackInventory = 1 AND s.lowStockThreshold IS NOT NULL
          AND s.stockQuantity <= s.lowStockThreshold ${outletId === undefined ? '' : 'AND s.outletId = ?'}
        ORDER BY s.stockQuantity, i.name LIMIT 1`,
      outletId === undefined ? [shopId] : [shopId, outletId],
    );
    const r = rows[0];
    return {
      count: r ? Number(r.n) : 0,
      first: r
        ? { name: r.name as string, left: Number(r.stockQuantity) }
        : null,
    };
  }

  // Orders placed today in the shop's own currency, cancelled ones left out, and the
  // same hours of the same weekday last week to compare with.
  private async salesToday(
    shopId: number,
    outletId: number | undefined,
    timezone: string,
    currency: string,
    now = new Date(),
  ) {
    const start = zonedTimeToUtc(dateKeyInTimezone(now, timezone), 0, timezone);
    const weekAgo = zonedTimeToUtc(
      dateKeyInTimezone(new Date(now.getTime() - 7 * DAY), timezone),
      0,
      timezone,
    );
    const params: QueryParam[] = [shopId];
    if (outletId !== undefined) params.push(outletId);
    const load = (from: Date, to: Date) =>
      this.db.query<RowDataPacket[]>(
        `SELECT total, currency, status, createdAt FROM \`order\`
          WHERE awaitingPayment = 0 AND shopId = ? ${outletId === undefined ? '' : 'AND outletId = ?'}
            AND status <> 'cancelled' AND createdAt >= ? AND createdAt < ?`,
        [...params, from, to],
      );
    const [placed, before] = await Promise.all([
      load(start, now),
      load(weekAgo, new Date(now.getTime() - 7 * DAY)),
    ]);
    // Only the shop's own currency makes a number here; the rest is listed apart.
    const own = (rows: RowDataPacket[]) =>
      rows.filter((r) => r.currency === currency);
    const sum = (rows: RowDataPacket[]) =>
      rows.reduce((total, r) => total + Number(r.total), 0);
    const today = own(placed);
    const others = [...new Set(placed.map((r) => r.currency as string))]
      .filter((code) => code !== currency)
      .sort()
      .map((code) => {
        const rows = placed.filter((r) => r.currency === code);
        return {
          currency: code,
          revenue: roundMoney(sum(rows), code),
          orders: rows.length,
        };
      });
    const hours = Math.floor((now.getTime() - start.getTime()) / 3_600_000) + 1;
    const byHour = Array.from({ length: hours }, () => 0);
    for (const r of today) {
      const h = Math.floor(
        ((r.createdAt as Date).getTime() - start.getTime()) / 3_600_000,
      );
      byHour[Math.min(Math.max(h, 0), hours - 1)] += Number(r.total);
    }
    const revenue = sum(today);
    const last = sum(own(before));
    return {
      revenue: roundMoney(revenue, currency),
      otherCurrencies: others,
      orders: today.length,
      average: today.length
        ? roundMoney(revenue / today.length, currency)
        : null,
      delivered: today.filter((r) => r.status === 'delivered').length,
      byHour: byHour.map((v) => roundMoney(v, currency)),
      // NULL when that day had no sales yet: there is nothing to compare with.
      change: last > 0 ? Math.round(((revenue - last) / last) * 100) : null,
    };
  }
}
