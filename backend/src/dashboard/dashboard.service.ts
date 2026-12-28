import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { QueryParam } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { dateKeyInTimezone } from '../outlets/outlet-status';
import { roundMoney } from '../common/currency-minor-units';
import { zonedTimeToUtc } from '../riders/slot-time';
import { averageRatingOneDecimal } from './experience-rating';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;

const addDays = (dateKey: string, days: number) =>
  new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRolesService: BranchRolesService,
  ) {}

  private async shopLocale(shopId: number) {
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT timezone, currency FROM shop WHERE id = ?`,
      [shopId],
    );
    return {
      timezone: (shop?.timezone as string | null) || 'Asia/Dubai',
      currency: shop?.currency as string,
    };
  }

  // Resolves the requested [from, to] into the shop's own calendar days, plus the
  // immediately preceding period of equal length for period-over-period
  // comparisons. `toExclusive` is the start of the day after `to`, so range
  // checks are always `createdAt >= from && createdAt < toExclusive` — no
  // off-by-one from end-of-day time components. Days are counted on the calendar and
  // turned into instants one by one, so a clock change never shifts a boundary.
  private resolveRange(timezone: string, fromParam?: string, toParam?: string) {
    // "2026-02-14" is that day where the shop is; a full timestamp is an instant.
    const key = (value: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? value
        : dateKeyInTimezone(new Date(value), timezone);
    const toDate = key(toParam ?? new Date().toISOString());
    const fromDate = fromParam
      ? key(fromParam)
      : addDays(toDate, -(DEFAULT_WINDOW_DAYS - 1));
    const days =
      Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS) + 1;
    const start = (date: string) => zonedTimeToUtc(date, 0, timezone);

    return {
      fromDate,
      toDate,
      days,
      from: start(fromDate),
      toExclusive: start(addDays(toDate, 1)),
      prevFrom: start(addDays(fromDate, -days)),
      prevToExclusive: start(fromDate),
    };
  }

  private changePct(current: number, previous: number): number | null {
    if (previous === 0) return current === 0 ? 0 : null;
    return ((current - previous) / previous) * 100;
  }

  // Money is only ever the shop's own currency. Orders in another one (a marketplace,
  // or from before the shop changed currency) are listed apart, never added in.
  private async revenueAndCount(
    shopId: number,
    outletId: number | undefined,
    currency: string,
    from: Date,
    toExclusive: Date,
  ) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT currency, COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orderCount
         FROM \`order\`
        WHERE awaitingPayment = 0 AND shopId = ? AND status != 'cancelled' AND createdAt >= ? AND createdAt < ?
          ${outletId !== undefined ? 'AND outletId = ?' : ''}
        GROUP BY currency ORDER BY currency`,
      [
        shopId,
        from,
        toExclusive,
        ...(outletId !== undefined ? [outletId] : []),
      ],
    );
    const own = rows.find((r) => r.currency === currency);
    return {
      revenue: Number(own?.revenue ?? 0),
      orderCount: Number(own?.orderCount ?? 0),
      others: rows
        .filter((r) => r !== own)
        .map((r) => ({
          currency: r.currency as string,
          revenue: Number(r.revenue),
          orders: Number(r.orderCount),
        })),
    };
  }

  async getSummary(
    ctx: TenantContext,
    fromParam?: string,
    toParam?: string,
    requestedOutletId?: number,
  ) {
    const { timezone, currency } = await this.shopLocale(ctx.shopId);
    const { fromDate, toDate, from, toExclusive, prevFrom, prevToExclusive } =
      this.resolveRange(timezone, fromParam, toParam);
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    // A branch-role override only ever matters when a single concrete
    // outlet is in view — the "all branches" aggregate (outletId
    // undefined) is unaffected by design, same as every other list/
    // aggregate endpoint in this audit.
    if (outletId !== undefined) {
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'dashboard.view',
      );
    }
    const outletConditionSql = outletId !== undefined ? 'AND outletId = ?' : '';
    const outletParam = outletId !== undefined ? [outletId] : [];

    const [
      current,
      previous,
      totalOrdersRows,
      stageCounts,
      firstOrderByCustomer,
      channelGroups,
      outletCounts,
      outlets,
      ratingRows,
    ] = await Promise.all([
      this.revenueAndCount(ctx.shopId, outletId, currency, from, toExclusive),
      this.revenueAndCount(
        ctx.shopId,
        outletId,
        currency,
        prevFrom,
        prevToExclusive,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM \`order\`
         WHERE awaitingPayment = 0 AND shopId = ? ${outletConditionSql} AND createdAt >= ? AND createdAt < ?`,
        [ctx.shopId, ...outletParam, from, toExclusive],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT status, COUNT(*) AS c FROM \`order\`
         WHERE awaitingPayment = 0 AND shopId = ? ${outletConditionSql} AND createdAt >= ? AND createdAt < ?
         GROUP BY status`,
        [ctx.shopId, ...outletParam, from, toExclusive],
      ),
      // First order per customer (by phone) within the resolved scope, not
      // period-bounded — so "new this period" means their very first order
      // (at this outlet, if one is resolved; shop-wide otherwise) fell in
      // it, not just that they ordered again during it.
      this.db.query<RowDataPacket[]>(
        `SELECT customerPhone, MIN(createdAt) AS firstOrder FROM \`order\`
         WHERE awaitingPayment = 0 AND shopId = ? ${outletConditionSql}
         GROUP BY customerPhone`,
        [ctx.shopId, ...outletParam],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT channel, COUNT(*) AS c FROM \`order\`
         WHERE awaitingPayment = 0 AND shopId = ? ${outletConditionSql} AND status != 'cancelled' AND createdAt >= ? AND createdAt < ?
         GROUP BY channel`,
        [ctx.shopId, ...outletParam, from, toExclusive],
      ),
      // Per-outlet order volume for the Outlet Distribution panel — real
      // now that multi-branch exists, not the single-outlet-100% placeholder
      // this endpoint used before outlets were built.
      this.db.query<RowDataPacket[]>(
        `SELECT outletId, COUNT(*) AS c FROM \`order\`
         WHERE awaitingPayment = 0 AND shopId = ? ${outletConditionSql} AND createdAt >= ? AND createdAt < ?
         GROUP BY outletId`,
        [ctx.shopId, ...outletParam, from, toExclusive],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, name FROM outlet WHERE shopId = ? ${outletId !== undefined ? 'AND id = ?' : ''}`,
        outletId !== undefined ? [ctx.shopId, outletId] : [ctx.shopId],
      ),
      // Experience rating: answered post-purchase surveys only. A review
      // belongs to an order, so the period and outlet filters are the ORDER's
      // (o.createdAt, o.outletId), the same basis every figure above uses,
      // not when the customer answered. Both rows are scoped to the shop.
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c, COALESCE(SUM(s.rating), 0) AS total
           FROM surveyresponse s
           JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId
          WHERE o.awaitingPayment = 0 AND s.shopId = ? AND o.shopId = ?
            AND s.respondedAt IS NOT NULL AND s.rating IS NOT NULL
            AND o.createdAt >= ? AND o.createdAt < ?
            ${outletId !== undefined ? 'AND o.outletId = ?' : ''}`,
        [ctx.shopId, ctx.shopId, from, toExclusive, ...outletParam],
      ),
    ]);
    const ratingCount = Number(ratingRows[0].c);
    const totalOrders = Number(totalOrdersRows[0].c);

    const aov = (r: { revenue: number; orderCount: number }) =>
      r.orderCount > 0 ? r.revenue / r.orderCount : 0;

    const stageCountByStatus = Object.fromEntries(
      stageCounts.map((s) => [s.status as string, Number(s.c)]),
    );
    const ordersByStage = {
      placed: stageCountByStatus['pending'] ?? 0,
      accepted: stageCountByStatus['confirmed'] ?? 0,
      preparing: stageCountByStatus['preparing'] ?? 0,
      shipped: stageCountByStatus['out_for_delivery'] ?? 0,
      delivered: stageCountByStatus['delivered'] ?? 0,
    };

    const newCustomersIn = (rangeFrom: Date, rangeToExclusive: Date) =>
      firstOrderByCustomer.filter((c) => {
        const firstOrder = c.firstOrder as Date | null;
        return (
          firstOrder && firstOrder >= rangeFrom && firstOrder < rangeToExclusive
        );
      }).length;
    const currentNewCustomers = newCustomersIn(from, toExclusive);
    const previousNewCustomers = newCustomersIn(prevFrom, prevToExclusive);

    const channelTotal = channelGroups.reduce((sum, g) => sum + Number(g.c), 0);
    const channels = channelGroups
      .map((g) => ({
        channel: (g.channel as string | null) ?? 'Unspecified',
        count: Number(g.c),
        percentage: channelTotal > 0 ? (Number(g.c) / channelTotal) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    // Outlets with zero orders in the range still show up at 0% — a branch
    // that's been quiet is a real signal, not something to hide.
    const outletOrderTotal = outletCounts.reduce((sum, g) => sum + Number(g.c), 0);
    const countByOutlet = new Map(
      outletCounts.map((g) => [g.outletId as number, Number(g.c)]),
    );
    const outletBreakdown = outlets
      .map((o) => {
        const count = countByOutlet.get(o.id as number) ?? 0;
        return {
          outletId: o.id as number,
          name: o.name as string,
          orderCount: count,
          percentage:
            outletOrderTotal > 0 ? (count / outletOrderTotal) * 100 : 0,
        };
      })
      .sort((a, b) => b.orderCount - a.orderCount);

    return {
      period: { from: fromDate, to: toDate },
      currency,
      // This period's sales in any other currency.
      otherCurrencies: current.others,
      revenue: {
        current: current.revenue,
        previous: previous.revenue,
        changePct: this.changePct(current.revenue, previous.revenue),
      },
      avgBasketValue: {
        current: aov(current),
        previous: aov(previous),
        changePct: this.changePct(aov(current), aov(previous)),
      },
      totalOrders,
      customerGrowth: {
        current: currentNewCustomers,
        previous: previousNewCustomers,
        changePct: this.changePct(currentNewCustomers, previousNewCustomers),
      },
      experienceRating: {
        average: averageRatingOneDecimal(
          Number(ratingRows[0].total),
          ratingCount,
        ),
        count: ratingCount,
      },
      ordersByStage,
      outlets: outletBreakdown,
      channels,
    };
  }

  async getDailyRevenue(
    ctx: TenantContext,
    fromParam?: string,
    toParam?: string,
    requestedOutletId?: number,
  ) {
    const { timezone, currency } = await this.shopLocale(ctx.shopId);
    const { fromDate, days, from, toExclusive } = this.resolveRange(
      timezone,
      fromParam,
      toParam,
    );
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'dashboard.view',
      );
    }
    const outletFilter = outletId !== undefined ? 'AND outletId = ?' : '';
    const params: QueryParam[] = [from, ctx.shopId, currency, from, toExclusive];
    if (outletId !== undefined) params.push(outletId);

    // Quarter hours, because every time zone starts its day on one. The day each belongs
    // to is decided below from the shop's own midnights.
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT TIMESTAMPDIFF(MINUTE, ?, createdAt) DIV 15 AS quarter, SUM(total) AS revenue
       FROM \`order\`
       WHERE awaitingPayment = 0 AND shopId = ? AND currency = ? AND status != 'cancelled'
         AND createdAt >= ? AND createdAt < ?
         ${outletFilter}
       GROUP BY quarter
       ORDER BY quarter ASC`,
      params,
    );

    const series: { date: string; revenue: number }[] = [];
    let next = 0;
    for (let i = 0; i < days; i++) {
      const date = addDays(fromDate, i);
      // Nothing left, or nothing near this day: a long empty range costs nothing.
      if (
        next >= rows.length ||
        Number(rows[next].quarter) * 900_000 > (i + 2) * DAY_MS
      ) {
        series.push({ date, revenue: 0 });
        continue;
      }
      const end =
        zonedTimeToUtc(addDays(date, 1), 0, timezone).getTime() -
        from.getTime();
      let revenue = 0;
      for (; next < rows.length; next++) {
        if (Number(rows[next].quarter) * 900_000 >= end) break;
        revenue += Number(rows[next].revenue);
      }
      series.push({ date, revenue: roundMoney(revenue, currency) });
    }
    return series;
  }

  async getTopProducts(
    ctx: TenantContext,
    fromParam?: string,
    toParam?: string,
    limit = 5,
    requestedOutletId?: number,
  ) {
    const { timezone, currency } = await this.shopLocale(ctx.shopId);
    const { from, toExclusive } = this.resolveRange(
      timezone,
      fromParam,
      toParam,
    );
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'dashboard.view',
      );
    }
    const outletFilter = outletId !== undefined ? 'AND o.outletId = ?' : '';
    const params: QueryParam[] = [ctx.shopId, currency, from, toExclusive];
    if (outletId !== undefined) params.push(outletId);
    params.push(limit);

    // A derived-expression aggregate (quantity * priceAtPurchase varies per
    // line item, so it isn't a plain column sum) — raw SQL, same as the
    // daily-revenue DATE() grouping above.
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT oi.productId AS productId,
              SUM(oi.quantity * oi.priceAtPurchase) AS revenue,
              SUM(oi.quantity) AS unitsSold
       FROM orderitem oi
       JOIN \`order\` o ON o.id = oi.orderId
       WHERE o.awaitingPayment = 0 AND o.shopId = ? AND o.currency = ? AND o.status != 'cancelled'
         AND o.createdAt >= ? AND o.createdAt < ?
         ${outletFilter}
       GROUP BY oi.productId
       ORDER BY revenue DESC
       LIMIT ?`,
      params,
    );

    const productIds = rows.map((r) => r.productId as number);
    const products =
      productIds.length > 0
        ? await this.db.query<RowDataPacket[]>(
            `SELECT id, name, thumbnail FROM product WHERE id IN (${productIds.map(() => '?').join(', ')})`,
            productIds,
          )
        : [];
    const productById = new Map(
      products.map((p) => [p.id as number, p]),
    );

    return rows.map((r) => {
      const productId = r.productId as number;
      const product = productById.get(productId);
      return {
        productId,
        name: (product?.name as string | undefined) ?? 'Unknown product',
        thumbnail: (product?.thumbnail as string | undefined) ?? null,
        revenue: Number(r.revenue ?? 0),
        unitsSold: Number(r.unitsSold ?? 0),
      };
    });
  }

  // ANL-9: the live "today" card. Reads `order` directly rather than the
  // ANL-1 rollups, and that is the point - the nightly job rolls up YESTERDAY
  // at 01:00, so today has no rollup row until tomorrow morning. A card fed
  // from the rollups would be blank every day until 01:00 and then show the
  // wrong day.
  //
  // "Today" is the shop's own local day (dateKeyInTimezone, the same helper
  // the rollups, time slots and product-is-new all use), not the server's -
  // a Dubai merchant's day rolls over four hours before UTC does.
  //
  // Slot fill is keyed off deliveryDate, NOT createdAt: the question a florist
  // is asking mid-morning is "how full is each delivery window TODAY", which
  // includes an order placed three days ago for delivery today and excludes
  // one placed this morning for next week.
  async getToday(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRolesService.assertPermission(
        ctx,
        outletId,
        'dashboard.view',
      );
    }

    const { timezone, currency } = await this.shopLocale(ctx.shopId);
    const today = dateKeyInTimezone(new Date(), timezone);

    const outletSql = outletId !== undefined ? 'AND outletId = ?' : '';
    const outletSqlAliased =
      outletId !== undefined ? 'AND o.outletId = ?' : '';
    const outletParam: QueryParam[] = outletId !== undefined ? [outletId] : [];

    // Over-fetch a 3-day UTC window and bucket by the shop's local date key,
    // the same technique AnalyticsRollupService uses, so there is one timezone
    // rule in the codebase rather than two and no DST offset arithmetic.
    const windowStart = `${today} 00:00:00`;
    const [placedRows, slotRows] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT o.id, o.status, o.total, o.currency, o.createdAt
           FROM \`order\` o
          WHERE o.awaitingPayment = 0 AND o.shopId = ? ${outletSqlAliased}
            AND o.createdAt >= DATE_SUB(?, INTERVAL 1 DAY)
            AND o.createdAt < DATE_ADD(?, INTERVAL 2 DAY)`,
        [ctx.shopId, ...outletParam, windowStart, windowStart],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT deliveryTimeSlot, COUNT(*) AS c
           FROM \`order\`
          WHERE awaitingPayment = 0 AND shopId = ? ${outletSql}
            AND status <> 'cancelled'
            AND DATE(deliveryDate) = ?
          GROUP BY deliveryTimeSlot
          ORDER BY deliveryTimeSlot`,
        [ctx.shopId, ...outletParam, today],
      ),
    ]);

    const placedToday = placedRows.filter(
      (r) => dateKeyInTimezone(r.createdAt as Date, timezone) === today,
    );
    // Cancelled orders are excluded from money but still counted as activity,
    // so a merchant can see that something was placed and then cancelled
    // rather than the card silently under-reporting the day.
    const countable = placedToday.filter((r) => r.status !== 'cancelled');

    const byStatus: Record<string, number> = {};
    for (const r of placedToday) {
      const status = r.status as string;
      byStatus[status] = (byStatus[status] ?? 0) + 1;
    }

    const byCurrency = new Map<string, { revenue: number; orders: number }>();
    for (const r of countable) {
      const code = r.currency as string;
      const sum = byCurrency.get(code) ?? { revenue: 0, orders: 0 };
      sum.revenue += Number(r.total) || 0;
      sum.orders += 1;
      byCurrency.set(code, sum);
    }

    return {
      date: today,
      timezone,
      orders: countable.length,
      cancelledOrders: placedToday.length - countable.length,
      currency,
      revenue: roundMoney(byCurrency.get(currency)?.revenue ?? 0, currency),
      otherCurrencies: [...byCurrency]
        .filter(([code]) => code !== currency)
        .map(([code, sum]) => ({
          currency: code,
          revenue: roundMoney(sum.revenue, code),
          orders: sum.orders,
        })),
      ordersByStatus: byStatus,
      slots: slotRows
        .filter((r) => r.deliveryTimeSlot !== null)
        .map((r) => ({
          slot: r.deliveryTimeSlot as string,
          orders: Number(r.c),
        })),
      // Orders due today with no slot chosen: the merchant still has to
      // deliver them, so they belong on the card rather than being dropped
      // out of the slot list.
      unslotted: Number(
        slotRows.find((r) => r.deliveryTimeSlot === null)?.c ?? 0,
      ),
    };
  }

}
