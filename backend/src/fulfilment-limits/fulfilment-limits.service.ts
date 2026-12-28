import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { createLogger } from '../common/logging/logger';
import { roundMoney } from '../common/currency-minor-units';
import { isOutletPinned } from '../common/outlet-scope';
import type { TenantContext } from '../common/tenant-context';
import { trimDecimal } from '../database/decimal.util';
import { DatabaseService } from '../database/database.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { orderTag, PushService } from '../push/push.service';
import { zonedTimeToUtc } from '../riders/slot-time';
import {
  addDays,
  inSlot,
  leadMinutesFor,
  NO_LOAD,
  planDay,
  rowsFor,
  slotStartMinutes,
  todayIn,
  type DayLoad,
  type DayPlan,
  type LimitRow,
  type OrderType,
  type PlannedSlot,
  type Rules,
  type ShopHours,
  type SpecialDayRow,
} from './day-plan';
import type { SaveLimitsDto } from './dto/save-limits.dto';
import type { SaveSpecialDayDto } from './dto/save-special-day.dto';

const logger = createLogger('FulfilmentLimits');

// How long an online order keeps its place while the shopper is paying. After that
// somebody else may have it; if the first one still pays, the order is kept and the
// shop is told.
export const PLACE_HOLD_MINUTES = 30;
const ONLINE = `'card_online', 'paypal', 'tabby', 'tamara'`;
// An online order nobody paid for in time. Cancelled ones do not count either; every
// other order does, wherever it was sold.
const lapsedSql = (o: string) =>
  `(${o}.status = 'pending' AND ${o}.paymentStatus = 'unpaid' AND ${o}.paymentMethod IN (${ONLINE})
    AND COALESCE(${o}.paymentSessionAt, ${o}.createdAt) < NOW(3) - INTERVAL ${PLACE_HOLD_MINUTES} MINUTE)`;

type ShopForDays = ShopHours & {
  id: number;
  allowSameDayOrders: boolean;
  allowNextDayOrders: boolean;
};
type Query = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;

// A place somebody is about to take. claim() decides under the lock.
export interface PlaceClaim {
  shopId: number;
  outletId: number;
  type: OrderType;
  timezone: string;
  plan: DayPlan;
  slot: PlannedSlot;
}

export interface LimitProblem {
  code:
    | 'closed'
    | 'too_late'
    | 'too_soon'
    | 'day_full'
    | 'slot_full'
    | 'below_minimum';
  message: string;
}

const typeOf = (orderType: string | null | undefined): OrderType =>
  orderType === 'pickup' ? 'pickup' : 'delivery';

const LIMIT_COLUMNS = `outletId, orderType, maxPerSlot, maxPerDay, leadMinutes, minOrderAmount`;
const DAY_COLUMNS = `outletId, orderType, day, name, closed, openTime, closeTime, slotMinutes, maxPerSlot,
  maxPerDay, orderBy, minOrderAmount, feeMode, feeAmount`;

@Injectable()
export class FulfilmentLimitsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly branchRoles: BranchRolesService,
    private readonly auditLog: AuditLogService,
    private readonly push: PushService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  // ------------------------------------------------------------- the rules

  async rules(shopId: number, outletId?: number): Promise<Rules> {
    const scope =
      outletId === undefined ? '' : 'AND (outletId IS NULL OR outletId = ?)';
    const params = outletId === undefined ? [shopId] : [shopId, outletId];
    const [limits, days] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT ${LIMIT_COLUMNS} FROM fulfilmentlimit WHERE shopId = ? ${scope}`,
        params,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT ${DAY_COLUMNS} FROM fulfilmentday WHERE shopId = ? ${scope} AND day >= ? ORDER BY day`,
        [...params, addDays(new Date().toISOString().slice(0, 10), -1)],
      ),
    ]);
    return {
      limits: limits as unknown as LimitRow[],
      days: days as unknown as SpecialDayRow[],
    };
  }

  private async productLead(shopId: number, productIds: number[]) {
    if (!productIds.length) return 0;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT MAX(leadMinutes) AS n FROM product WHERE shopId = ? AND id IN (${productIds.map(() => '?').join(', ')})`,
      [shopId, ...productIds],
    );
    return Number(rows[0]?.n ?? 0);
  }

  // Whether dates are decided by these settings at all. False for a shop that never
  // opened the page: its checkout then works exactly as it always did.
  private managesDates(
    rules: Rules,
    outletId: number,
    type: OrderType,
    productLead: number,
  ): boolean {
    if (productLead > 0) return true;
    const { own, shop } = rowsFor(rules, outletId, type);
    return (
      [own, shop].some(
        (r) => r && (r.maxPerSlot || r.maxPerDay || r.leadMinutes),
      ) ||
      rules.days.some(
        (d) =>
          d.orderType === type &&
          (d.outletId === null || d.outletId === outletId),
      )
    );
  }

  // What the storefront needs before it asks for days: which ways of ordering have
  // managed dates, and the minimum order of each. Per branch.
  async publicSummary(shop: ShopForDays, outletIds: number[]) {
    const shopId = shop.id;
    const [rules, lead, areas] = await Promise.all([
      this.rules(shopId),
      this.db.query<RowDataPacket[]>(
        `SELECT 1 FROM product WHERE shopId = ? AND leadMinutes > 0 LIMIT 1`,
        [shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT z.outletId, MAX(z.minOrderAmount) AS top FROM deliveryzone z JOIN outlet o ON o.id = z.outletId
          WHERE o.shopId = ? AND z.isActive = 1 GROUP BY z.outletId`,
        [shopId],
      ),
    ]);
    const any = rules.limits.length > 0 || rules.days.length > 0;
    return new Map(
      outletIds.map((id) => {
        const min = (type: OrderType) => {
          const { own, shop } = rowsFor(rules, id, type);
          const n = own?.minOrderAmount ?? shop?.minOrderAmount ?? null;
          return n !== null && Number(n) > 0 ? trimDecimal(n) : null;
        };
        const top = areas.find((a) => a.outletId === id)?.top as
          string | undefined;
        return [
          id,
          {
            managedDates: (['delivery', 'pickup'] as const).filter((t) =>
              this.managesDates(rules, id, t, lead.length ? 1 : 0),
            ),
            // The shop's own notice, without any product's. Null when it asks for none.
            deliveryNoticeMinutes:
              leadMinutesFor(rules, id, 'delivery', 0) || null,
            minOrder: { delivery: min('delivery'), pickup: min('pickup') },
            // Areas with a minimum of their own. Only told once the shop uses these
            // settings, so a shop that does not looks the same as before.
            minOrderAreasUpTo:
              any && top && Number(top) > 0 ? trimDecimal(top) : null,
            openToday: (['delivery', 'pickup'] as const).some((t) =>
              this.withinSpecialHours(rules, shop, id, t),
            ),
          },
        ] as const;
      }),
    );
  }

  // ------------------------------------------------------- how full it is

  // Orders per day of one branch, counted from the orders themselves: a cancelled or
  // moved order frees its place without anybody doing anything.
  private async loads(
    query: Query,
    shop: { id: number; timezone: string },
    outletId: number,
    type: OrderType,
    from: string,
    to: string,
    exceptOrderId = 0,
  ): Promise<Map<string, DayLoad>> {
    const which = `o.shopId = ? AND o.outletId = ? AND o.status <> 'cancelled' AND o.id <> ?
      AND COALESCE(o.orderType, 'delivery') ${type === 'pickup' ? '=' : '<>'} 'pickup' AND NOT ${lapsedSql('o')}`;
    const base = [shop.id, outletId, exceptOrderId];
    // FORCE INDEX: left alone MySQL reads the shop's whole order history through a
    // shopId key (25 ms and growing at 20,000 orders, inside the day's lock) instead of
    // the few orders of these days.
    const dated = await query(
      `SELECT DATE_FORMAT(o.deliveryDate, '%Y-%m-%d') AS day, o.deliveryTimeSlot AS slot, COUNT(*) AS n
         FROM \`order\` o FORCE INDEX (order_outletId_deliveryDate_idx)
        WHERE ${which} AND o.deliveryDate >= ? AND o.deliveryDate < ?
        GROUP BY day, slot`,
      [...base, `${from} 00:00:00`, `${addDays(to, 1)} 00:00:00`],
    );
    const out = new Map<string, DayLoad>();
    const add = (day: string, start: number | null, count: number) => {
      const load = out.get(day) ?? { total: 0, at: [] };
      load.total += count;
      load.at.push({ start, count });
      out.set(day, load);
    };
    for (const r of dated)
      add(
        r.day as string,
        slotStartMinutes(r.slot as string | null),
        Number(r.n),
      );
    // No date = as soon as possible, which is how marketplace orders arrive: it takes
    // a place at the moment it came in.
    const today = todayIn(shop.timezone);
    if (from <= today) {
      const undated = await query(
        `SELECT o.createdAt FROM \`order\` o
          WHERE ${which} AND o.deliveryDate IS NULL AND o.createdAt >= ? AND o.createdAt < ?`,
        [
          ...base,
          zonedTimeToUtc(from, 0, shop.timezone),
          zonedTimeToUtc(addDays(to, 1), 0, shop.timezone),
        ],
      );
      for (const r of undated) {
        const at = r.createdAt as Date;
        const day = todayIn(shop.timezone, at);
        const minutes = Math.floor(
          (at.getTime() - zonedTimeToUtc(day, 0, shop.timezone).getTime()) /
            60_000,
        );
        add(day, minutes, 1);
      }
    }
    return out;
  }

  private pool: Query = (sql, params) =>
    this.db.query<RowDataPacket[]>(sql, params as never);

  private state(
    plan: DayPlan,
    load: DayLoad,
  ): 'open' | 'full' | 'closed' | 'late' {
    if (plan.closed) return 'closed';
    if (plan.tooLate) return 'late';
    if (plan.maxPerDay !== null && load.total >= plan.maxPerDay) return 'full';
    if (!plan.slots.length) return 'late';
    return plan.slots.every((s) => this.slotFull(plan, load, s))
      ? 'full'
      : 'open';
  }

  private slotFull(plan: DayPlan, load: DayLoad, slot: PlannedSlot) {
    return plan.maxPerSlot !== null && inSlot(load, slot) >= plan.maxPerSlot;
  }

  // The days a shopper can choose from. Says full or free, never how many.
  async availability(
    shop: ShopForDays,
    outletId: number,
    type: OrderType,
    productIds: number[],
    from: string,
    days: number,
  ) {
    const now = new Date();
    const today = todayIn(shop.timezone, now);
    const start = from < today ? today : from;
    const end = addDays(start, days - 1);
    const [rules, productLead, loads] = await Promise.all([
      this.rules(shop.id, outletId),
      this.productLead(shop.id, productIds),
      this.loads(this.pool, shop, outletId, type, start, end),
    ]);
    const lead = leadMinutesFor(rules, outletId, type, productLead);
    const tomorrow = addDays(today, 1);
    // Whether this cart cannot be ordered without a date.
    const required = this.managesDates(rules, outletId, type, productLead);
    const list = Array.from({ length: days }, (_, i) => addDays(start, i)).map(
      (day) => {
        const plan = planDay(shop, rules, outletId, type, day, now, {
          leadMinutes: lead,
        });
        const load = loads.get(day) ?? NO_LOAD;
        const refused =
          (day === today && !shop.allowSameDayOrders) ||
          (day === tomorrow && !shop.allowNextDayOrders);
        const state = refused ? ('closed' as const) : this.state(plan, load);
        const bookable = state === 'open' || state === 'full';
        return {
          day,
          state,
          name: plan.name,
          fee: plan.fee
            ? { mode: plan.fee.mode, amount: trimDecimal(plan.fee.amount) }
            : null,
          minOrder: plan.minOrder === null ? null : String(plan.minOrder),
          slots: bookable
            ? plan.slots.map((s) => ({
                slot: s.label,
                full: state === 'full' || this.slotFull(plan, load, s),
              }))
            : [],
        };
      },
    );
    return { required, days: list };
  }

  // ------------------------------------------------------- taking a place

  // Before the order is written: is this date and slot one the shop offers? null = the
  // shop does not manage its dates here, and the ordinary slot check applies.
  // Throws in the shopper's words.
  async prepareClaim(
    shop: ShopForDays,
    outletId: number,
    type: OrderType,
    productIds: number[],
    day: string | undefined,
    slotLabel: string | undefined,
  ): Promise<PlaceClaim | null> {
    const [rules, productLead] = await Promise.all([
      this.rules(shop.id, outletId),
      this.productLead(shop.id, productIds),
    ]);
    if (!this.managesDates(rules, outletId, type, productLead)) return null;
    if (!day) {
      throw new BadRequestException(
        `Choose a ${type === 'pickup' ? 'pickup' : 'delivery'} date`,
      );
    }
    if (!slotLabel) throw new BadRequestException('A time slot is required');
    const now = new Date();
    const lead = leadMinutesFor(rules, outletId, type, productLead);
    const plan = planDay(shop, rules, outletId, type, day, now, {
      leadMinutes: lead,
    });
    if (plan.closed)
      throw new BadRequestException(
        `${type === 'pickup' ? 'Pickup' : 'Delivery'} is not available on this date`,
      );
    if (plan.tooLate)
      throw new BadRequestException('Orders for this date have closed');
    const slot = plan.slots.find((s) => s.label === slotLabel);
    if (!slot) {
      const known = planDay(shop, rules, outletId, type, day, now, {
        ignoreClock: true,
      }).slots.some((s) => s.label === slotLabel);
      throw new BadRequestException(
        known && lead > 0
          ? 'This time is too soon for the shop to prepare your order. Choose a later one.'
          : 'This time slot is no longer available',
      );
    }
    await this.ensureLockRow(outletId, type, day);
    return {
      shopId: shop.id,
      outletId,
      type,
      timezone: shop.timezone,
      plan,
      slot,
    };
  }

  // Outside any transaction, so that nobody waits on somebody else's insert.
  private async ensureLockRow(outletId: number, type: OrderType, day: string) {
    const found = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM fulfilmentdaylock WHERE outletId = ? AND orderType = ? AND day = ?`,
      [outletId, type, day],
    );
    if (!found.length) {
      await this.db.execute(
        `INSERT IGNORE INTO fulfilmentdaylock (outletId, orderType, day) VALUES (?, ?, ?)`,
        [outletId, type, day],
      );
    }
  }

  // Two steps, and the order matters: every lock of the transaction is taken first
  // (this one before the customer's), and only then is anything counted. MySQL fixes
  // what a transaction sees at its first plain read.
  async lockDay(conn: PoolConnection, claim: PlaceClaim): Promise<void> {
    if (claim.plan.maxPerDay === null && claim.plan.maxPerSlot === null) return;
    await conn.query(
      `SELECT 1 FROM fulfilmentdaylock WHERE outletId = ? AND orderType = ? AND day = ? FOR UPDATE`,
      [claim.outletId, claim.type, claim.plan.day],
    );
  }

  async assertPlaceLeft(
    conn: PoolConnection,
    claim: PlaceClaim,
    exceptOrderId = 0,
  ): Promise<void> {
    const problem = await this.fullness(conn, claim, exceptOrderId);
    if (!problem) return;
    throw new ConflictException({
      statusCode: 409,
      code: problem,
      message:
        problem === 'day_full'
          ? 'This day has just filled up. Choose another day.'
          : `${claim.slot.label} has just filled up. Choose another time.`,
    });
  }

  private async fullness(
    conn: PoolConnection | null,
    claim: PlaceClaim,
    exceptOrderId = 0,
  ): Promise<'day_full' | 'slot_full' | null> {
    const { plan, slot } = claim;
    if (plan.maxPerDay === null && plan.maxPerSlot === null) return null;
    const query: Query = conn
      ? async (sql, params) =>
          (await conn.query<RowDataPacket[]>(sql, params as never))[0]
      : this.pool;
    const load =
      (
        await this.loads(
          query,
          { id: claim.shopId, timezone: claim.timezone },
          claim.outletId,
          claim.type,
          plan.day,
          plan.day,
          exceptOrderId,
        )
      ).get(plan.day) ?? NO_LOAD;
    if (plan.maxPerDay !== null && load.total >= plan.maxPerDay)
      return 'day_full';
    return this.slotFull(plan, load, slot) ? 'slot_full' : null;
  }

  // The fee and the minimum of one date, for the price of an order.
  async pricing(
    shopId: number,
    outletId: number,
    type: OrderType,
    day: string | undefined,
    shop: ShopHours,
  ): Promise<{
    minOrder: number | null;
    // The minimum was set for this date, not for the shop.
    minimumOfDay: boolean;
    fee: DayPlan['fee'];
  }> {
    const rules = await this.rules(shopId, outletId);
    if (!rules.limits.length && !rules.days.length)
      return { minOrder: null, minimumOfDay: false, fee: null };
    // Without a date only the ordinary minimum can apply.
    const plan = planDay(
      shop,
      day ? rules : { ...rules, days: [] },
      outletId,
      type,
      day ?? todayIn(shop.timezone),
      new Date(),
      { ignoreClock: true },
    );
    return {
      minOrder: plan.minOrder,
      minimumOfDay: plan.minimumOfDay,
      fee: plan.fee,
    };
  }

  // Whether the shop takes orders right now because this very day has its own hours
  // (open late on 14 February, say).
  async openBySpecialHours(
    shop: ShopForDays,
    outletId: number,
    type: OrderType,
  ): Promise<boolean> {
    return this.withinSpecialHours(
      await this.rules(shop.id, outletId),
      shop,
      outletId,
      type,
    );
  }

  private withinSpecialHours(
    rules: Rules,
    shop: ShopForDays,
    outletId: number,
    type: OrderType,
  ): boolean {
    const now = new Date();
    const day = todayIn(shop.timezone, now);
    const row =
      rules.days.find(
        (d) => d.day === day && d.orderType === type && d.outletId === outletId,
      ) ??
      rules.days.find(
        (d) => d.day === day && d.orderType === type && d.outletId === null,
      );
    if (!row?.openTime || !row.closeTime || row.closed) return false;
    const at = (t: string) =>
      zonedTimeToUtc(day, slotStartMinutes(t)!, shop.timezone);
    return now >= at(row.openTime) && now < at(row.closeTime);
  }

  // --------------------------------------------------------------- staff

  // Everything a manual order would go over, in words. Staff may go ahead anyway.
  async problemsFor(
    shopId: number,
    input: {
      outletId: number;
      orderType?: string | null;
      day?: string | null;
      slot?: string | null;
      productIds?: number[];
      subtotal?: number;
      exceptOrderId?: number;
    },
  ): Promise<LimitProblem[]> {
    const rules = await this.rules(shopId, input.outletId);
    const type = typeOf(input.orderType);
    const productLead = await this.productLead(shopId, input.productIds ?? []);
    if (!rules.limits.length && !rules.days.length && !productLead) return [];
    const shop = await this.shopRow(shopId);
    const now = new Date();
    const day = input.day || todayIn(shop.timezone, now);
    const lead = leadMinutesFor(rules, input.outletId, type, productLead);
    const plan = planDay(shop, rules, input.outletId, type, day, now, {
      ignoreClock: true,
    });
    const problems: LimitProblem[] = [];
    if (plan.closed)
      problems.push({
        code: 'closed',
        message: plan.name
          ? `Closed on this date (${plan.name}).`
          : 'Closed on this date.',
      });
    if (
      planDay(shop, rules, input.outletId, type, day, now).tooLate &&
      !plan.closed
    )
      problems.push({
        code: 'too_late',
        message: 'The last time to order for this date has passed.',
      });
    const start = slotStartMinutes(input.slot ?? null);
    if (
      input.day &&
      lead > 0 &&
      start !== null &&
      zonedTimeToUtc(day, start, shop.timezone).getTime() <
        now.getTime() + lead * 60_000
    )
      problems.push({
        code: 'too_soon',
        message: `This is sooner than the shop needs to prepare (${duration(lead)}).`,
      });
    if (
      input.subtotal !== undefined &&
      plan.minOrder !== null &&
      input.subtotal < plan.minOrder
    )
      problems.push({
        code: 'below_minimum',
        message: `Below the minimum order of ${shop.currency} ${roundMoney(plan.minOrder, shop.currency)}.`,
      });
    if (!plan.closed) {
      const slot: PlannedSlot = plan.slots.find(
        (s) => start !== null && start >= s.start && start < s.end,
      ) ?? { label: input.slot ?? '', start: -1, end: -1 };
      const full = await this.fullness(
        null,
        {
          shopId,
          outletId: input.outletId,
          type,
          timezone: shop.timezone,
          plan,
          slot,
        },
        input.exceptOrderId,
      );
      if (full === 'day_full')
        problems.push({
          code: full,
          message: `This day is full (${plan.maxPerDay} orders).`,
        });
      if (full === 'slot_full')
        problems.push({
          code: full,
          message: `${slot.label} is full (${plan.maxPerSlot} orders).`,
        });
    }
    return problems;
  }

  // The place a manual order takes, for lockDay and assertPlaceLeft in its own
  // transaction. null = nothing is counted for that date.
  async staffClaim(
    shopId: number,
    outletId: number,
    orderType: string | null | undefined,
    day: string | null | undefined,
    slotLabel: string | null | undefined,
  ): Promise<PlaceClaim | null> {
    const rules = await this.rules(shopId, outletId);
    if (!day || (!rules.limits.length && !rules.days.length)) return null;
    const type = typeOf(orderType);
    const shop = await this.shopRow(shopId);
    const plan = planDay(shop, rules, outletId, type, day, new Date(), {
      ignoreClock: true,
    });
    if (plan.maxPerDay === null && plan.maxPerSlot === null) return null;
    const start = slotStartMinutes(slotLabel ?? null);
    const slot = plan.slots.find(
      (s) => start !== null && start >= s.start && start < s.end,
    ) ?? { label: slotLabel ?? '', start: -1, end: -1 };
    await this.ensureLockRow(outletId, type, day);
    return { shopId, outletId, type, timezone: shop.timezone, plan, slot };
  }

  // The same question from a screen, before anything is saved.
  async check(
    ctx: TenantContext,
    input: {
      outletId: number;
      orderType?: string;
      day?: string;
      slot?: string;
      exceptOrderId?: number;
    },
  ) {
    await this.assertOutlet(ctx, input.outletId, 'orders.view');
    return { problems: await this.problemsFor(ctx.shopId, input) };
  }

  // Refuses with the list unless staff already said "take it anyway".
  async assertStaffMay(
    shopId: number,
    input: Parameters<FulfilmentLimitsService['problemsFor']>[1],
    allowed: boolean | undefined,
  ): Promise<LimitProblem[]> {
    const problems = await this.problemsFor(shopId, input);
    if (problems.length && !allowed) {
      throw new ConflictException({
        statusCode: 409,
        code: 'over_limit',
        message: problems.map((p) => p.message).join(' '),
        problems,
      });
    }
    return problems;
  }

  // An order that is already sold and turns out to be over a limit: kept, marked, and
  // the branch is told. Never throws, never touches the order otherwise.
  async flagIfOver(
    orderId: number,
    shopId: number,
    reason: 'paid_late' | 'payment_link',
  ): Promise<void> {
    try {
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT id, outletId, orderType, shopOrderNumber, deliveryTimeSlot, DATE_FORMAT(deliveryDate, '%Y-%m-%d') AS day
           FROM \`order\` WHERE id = ? AND shopId = ? AND status <> 'cancelled'`,
        [orderId, shopId],
      );
      const order = rows[0];
      if (!order) return;
      const problems = await this.problemsFor(shopId, {
        outletId: order.outletId as number,
        orderType: order.orderType as string | null,
        day: order.day as string | null,
        slot: order.deliveryTimeSlot as string | null,
        exceptOrderId: orderId,
      });
      if (
        !problems.some((p) => p.code === 'day_full' || p.code === 'slot_full')
      )
        return;
      const mine = await this.db.execute(
        `UPDATE \`order\` SET overLimit = ? WHERE id = ? AND shopId = ? AND overLimit IS NULL`,
        [reason, orderId, shopId],
      );
      if (mine.affectedRows !== 1) return;
      this.push.notify(
        shopId,
        await this.staffOf(shopId, order.outletId as number),
        {
          topic: 'orders',
          title: `Order #${order.shopOrderNumber} is over your limit`,
          body: 'It is paid, and its time was already full. Make room or call the customer.',
          url: `/orders?orderId=${orderId}`,
          tag: orderTag(orderId),
          ttlSeconds: 3600,
        },
      );
    } catch (error) {
      logger.error('could not check a sold order against the limits', {
        orderId,
        shopId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  // Its hold had run out when the money came: the place may belong to somebody else.
  async afterPayment(order: {
    id: number;
    shopId: number;
    createdAt: Date;
    paymentSessionAt?: Date | null;
    draftOrderId?: number | null;
  }): Promise<void> {
    // A payment link never held a place: its order is made when the customer pays.
    if (order.draftOrderId)
      return this.flagIfOver(order.id, order.shopId, 'payment_link');
    const held = order.paymentSessionAt ?? order.createdAt;
    if (Date.now() - held.getTime() < PLACE_HOLD_MINUTES * 60_000) return;
    await this.flagIfOver(order.id, order.shopId, 'paid_late');
  }

  private async staffOf(shopId: number, outletId: number): Promise<number[]> {
    const users = await this.db.query<RowDataPacket[]>(
      `SELECT id, role FROM user WHERE shopId = ? AND disabledAt IS NULL
          AND role IN ('admin', 'manager', 'branch', 'order_manager', 'cashier')
          AND (role = 'admin' OR outletId IS NULL OR outletId = ?)`,
      [shopId, outletId],
    );
    const to: number[] = [];
    for (const u of users) {
      const may = await this.branchRoles.resolveEffectivePermissions(
        {
          userId: u.id as number,
          shopId,
          role: u.role as string,
        } as TenantContext,
        outletId,
      );
      if (may === null || may.has('orders.view')) to.push(u.id as number);
    }
    return to;
  }

  // Moves an order to another date or slot. Its old place is free the moment this
  // commits. The price stays what the customer agreed to.
  async reschedule(
    ctx: TenantContext,
    orderId: number,
    dto: {
      deliveryDate: string;
      deliveryTimeSlot: string;
      allowOverLimit?: boolean;
      tellCustomer?: boolean;
    },
  ) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT outletId, orderType FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
      [orderId, ctx.shopId],
    );
    const order = rows[0];
    if (!order || (isOutletPinned(ctx) && order.outletId !== ctx.outletId))
      throw new NotFoundException('Order not found');
    const outletId = order.outletId as number;
    await this.branchRoles.assertPermission(ctx, outletId, 'orders.manage');
    const shop = await this.shopRow(ctx.shopId);
    if (dto.deliveryDate < todayIn(shop.timezone))
      throw new BadRequestException('Choose a date that has not passed');
    const type = typeOf(order.orderType as string | null);
    const input = {
      outletId,
      orderType: type,
      day: dto.deliveryDate,
      slot: dto.deliveryTimeSlot,
      exceptOrderId: orderId,
    };
    const problems = await this.assertStaffMay(
      ctx.shopId,
      input,
      dto.allowOverLimit,
    );
    const claim = await this.staffClaim(
      ctx.shopId,
      outletId,
      type,
      dto.deliveryDate,
      dto.deliveryTimeSlot,
    );
    const before = await this.db.transaction(async (conn) => {
      const [locked] = await conn.query<RowDataPacket[]>(
        `SELECT status, deliveryTimeSlot, DATE_FORMAT(deliveryDate, '%Y-%m-%d') AS day
           FROM \`order\` WHERE awaitingPayment = 0 AND id = ? AND shopId = ? FOR UPDATE`,
        [orderId, ctx.shopId],
      );
      const now = locked[0];
      if (
        !['pending', 'confirmed', 'preparing'].includes(now?.status as string)
      )
        throw new ConflictException(
          'This order can no longer be moved to another time',
        );
      if (claim) {
        await this.lockDay(conn, claim);
        // Free a moment ago, taken by a shopper since.
        if (!problems.length) await this.assertPlaceLeft(conn, claim, orderId);
      }
      await conn.query(
        `UPDATE \`order\` SET deliveryDate = ?, deliveryTimeSlot = ?, overLimit = ? WHERE awaitingPayment = 0 AND id = ? AND shopId = ?`,
        [
          new Date(dto.deliveryDate),
          dto.deliveryTimeSlot,
          problems.length ? 'staff' : null,
          orderId,
          ctx.shopId,
        ],
      );
      return {
        day: now.day as string | null,
        slot: now.deliveryTimeSlot as string | null,
      };
    });
    // After the commit: a message that cannot be queued never undoes the move.
    const told = dto.tellCustomer
      ? await this.notifications.notifyOrderMoved(ctx.shopId, orderId, before)
      : null;
    await this.auditLog.logCtx(ctx, {
      action: 'order.rescheduled',
      entityType: 'order',
      entityId: orderId,
      before,
      after: {
        day: dto.deliveryDate,
        slot: dto.deliveryTimeSlot,
        ...(problems.length ? { overLimit: problems.map((p) => p.code) } : {}),
        ...(told ? { customerTold: told === 'sent' } : {}),
      },
    });
    return { ok: true, ...(told ? { told } : {}) };
  }

  // How full the coming days are, for one branch. Numbers: this one is for staff.
  async overview(
    ctx: TenantContext,
    outletId: number,
    from: string | undefined,
    days: number,
  ) {
    await this.assertOutlet(ctx, outletId, 'orders.view');
    const [shop, rules] = await Promise.all([
      this.shopRow(ctx.shopId),
      this.rules(ctx.shopId, outletId),
    ]);
    const now = new Date();
    const today = todayIn(shop.timezone, now);
    const start = from ?? today;
    const end = addDays(start, days - 1);
    const of = async (type: OrderType) => {
      const loads = await this.loads(
        this.pool,
        shop,
        outletId,
        type,
        start,
        end,
      );
      return new Map(
        Array.from({ length: days }, (_, i) => addDays(start, i)).map((day) => {
          const plan = planDay(shop, rules, outletId, type, day, now, {
            ignoreClock: true,
          });
          const load = loads.get(day) ?? NO_LOAD;
          const inSlots = plan.slots.map((s) => ({
            slot: s.label,
            orders: inSlot(load, s),
            limit: plan.maxPerSlot,
          }));
          return [
            day,
            {
              closed: plan.closed,
              name: plan.name,
              orders: load.total,
              limit: plan.maxPerDay,
              slots: inSlots,
              // Due that day, but at no time the shop offers.
              otherTimes:
                load.total - inSlots.reduce((n, s) => n + s.orders, 0),
            },
          ] as const;
        }),
      );
    };
    const [delivery, pickup] = await Promise.all([
      of('delivery'),
      of('pickup'),
    ]);
    return {
      today,
      days: Array.from({ length: days }, (_, i) => addDays(start, i)).map(
        (day) => ({
          day,
          delivery: delivery.get(day)!,
          pickup: pickup.get(day)!,
        }),
      ),
    };
  }

  // ------------------------------------------------------------ settings

  async settings(ctx: TenantContext) {
    const [shop, rules] = await Promise.all([
      this.shopRow(ctx.shopId),
      this.rules(ctx.shopId),
    ]);
    const money = (n: string | null) => (n === null ? null : trimDecimal(n));
    return {
      today: todayIn(shop.timezone),
      currency: shop.currency,
      limits: rules.limits.map((l) => ({
        ...l,
        minOrderAmount: money(l.minOrderAmount),
      })),
      days: rules.days.map((d) => ({
        ...d,
        closed: d.closed === null ? null : Boolean(d.closed),
        minOrderAmount: money(d.minOrderAmount),
        feeAmount: money(d.feeAmount),
      })),
    };
  }

  async saveLimits(ctx: TenantContext, dto: SaveLimitsDto) {
    const outletId = dto.outletId ?? null;
    if (outletId !== null) await this.assertOwnOutlet(ctx.shopId, outletId);
    const before = (await this.rules(ctx.shopId)).limits.filter(
      (l) => l.outletId === outletId,
    );
    const now = new Date();
    await this.db.transaction(async (conn) => {
      await conn.query(
        `DELETE FROM fulfilmentlimit WHERE shopId = ? AND outletId <=> ?`,
        [ctx.shopId, outletId],
      );
      for (const type of ['delivery', 'pickup'] as const) {
        const v = dto[type];
        const row = [
          v.maxPerSlot ?? null,
          v.maxPerDay ?? null,
          v.leadMinutes ?? null,
          v.minOrderAmount ?? null,
        ];
        // Nothing set = no row, so a shop that clears everything is as it was.
        if (row.every((n) => n === null || (outletId === null && n === 0)))
          continue;
        await conn.query(
          `INSERT INTO fulfilmentlimit (shopId, outletId, orderType, maxPerSlot, maxPerDay, leadMinutes, minOrderAmount, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [ctx.shopId, outletId, type, ...row, now],
        );
      }
    });
    await this.auditLog.logCtx(ctx, {
      action: 'fulfilment_limits.updated',
      entityType: outletId === null ? 'shop' : 'outlet',
      entityId: outletId ?? ctx.shopId,
      before: { limits: before },
      after: { delivery: dto.delivery, pickup: dto.pickup },
    });
    return this.settings(ctx);
  }

  async saveDay(ctx: TenantContext, dto: SaveSpecialDayDto) {
    const outletId = dto.outletId ?? null;
    if (outletId !== null) await this.assertOwnOutlet(ctx.shopId, outletId);
    const last = dto.lastDay ?? dto.day;
    if (last < dto.day)
      throw new BadRequestException('The last day is before the first');
    const days: string[] = [];
    for (let d = dto.day; d <= last; d = addDays(d, 1)) {
      days.push(d);
      if (days.length > 31)
        throw new BadRequestException('Choose at most 31 days at once');
    }
    for (const v of [dto.delivery, dto.pickup]) {
      if (Boolean(v.openTime) !== Boolean(v.closeTime))
        throw new BadRequestException(
          'Give both an opening and a closing time',
        );
      if (v.openTime && v.closeTime && v.openTime >= v.closeTime)
        throw new BadRequestException(
          'The closing time must be after the opening time',
        );
      if (v.feeMode && v.feeAmount == null)
        throw new BadRequestException('Enter the delivery fee for this date');
    }
    const now = new Date();
    const shop = await this.shopRow(ctx.shopId);
    if (last < todayIn(shop.timezone))
      throw new BadRequestException('This date has already passed');
    await this.db.transaction(async (conn) => {
      await conn.query(
        `DELETE FROM fulfilmentday WHERE shopId = ? AND outletId <=> ? AND day IN (${days.map(() => '?').join(', ')})`,
        [ctx.shopId, outletId, ...days],
      );
      for (const day of days) {
        for (const type of ['delivery', 'pickup'] as const) {
          const v = dto[type];
          // Nothing special for pickup that day: no row, so pickup is as usual.
          if (type === 'pickup' && Object.values(v).every((x) => x == null))
            continue;
          await conn.query(
            `INSERT INTO fulfilmentday (shopId, outletId, orderType, day, name, closed, openTime, closeTime, slotMinutes,
               maxPerSlot, maxPerDay, orderBy, minOrderAmount, feeMode, feeAmount, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              ctx.shopId,
              outletId,
              type,
              day,
              dto.name?.trim() || null,
              v.closed ?? null,
              v.openTime ?? null,
              v.closeTime ?? null,
              v.slotMinutes ?? null,
              v.maxPerSlot ?? null,
              v.maxPerDay ?? null,
              v.orderBy ?? null,
              v.minOrderAmount ?? null,
              type === 'delivery' ? (v.feeMode ?? null) : null,
              type === 'delivery' && v.feeMode ? (v.feeAmount ?? null) : null,
              now,
            ],
          );
        }
      }
    });
    await this.auditLog.logCtx(ctx, {
      action: 'special_day.saved',
      entityType: outletId === null ? 'shop' : 'outlet',
      entityId: outletId ?? ctx.shopId,
      after: {
        days,
        name: dto.name ?? null,
        delivery: dto.delivery,
        pickup: dto.pickup,
      },
    });
    return this.settings(ctx);
  }

  async removeDay(ctx: TenantContext, day: string, outletId?: number) {
    const gone = await this.db.execute(
      `DELETE FROM fulfilmentday WHERE shopId = ? AND outletId <=> ? AND day = ?`,
      [ctx.shopId, outletId ?? null, day],
    );
    if (!gone.affectedRows) throw new NotFoundException('Date not found');
    await this.auditLog.logCtx(ctx, {
      action: 'special_day.removed',
      entityType: outletId === undefined ? 'shop' : 'outlet',
      entityId: outletId ?? ctx.shopId,
      before: { day },
    });
    return this.settings(ctx);
  }

  private async shopRow(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, currency, timezone, deliveryHours, pickupHours, deliveryTimeSlotGapMinutes, pickupTimeSlotGapMinutes,
              allowSameDayOrders, allowNextDayOrders
         FROM shop WHERE id = ?`,
      [shopId],
    );
    return rows[0] as unknown as ShopForDays & { currency: string };
  }

  private async assertOwnOutlet(shopId: number, outletId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, shopId],
    );
    if (!rows.length) throw new NotFoundException('Outlet not found');
  }

  private async assertOutlet(
    ctx: TenantContext,
    outletId: number,
    permission: 'orders.view',
  ) {
    if (isOutletPinned(ctx) && ctx.outletId !== outletId)
      throw new NotFoundException('Outlet not found');
    await this.assertOwnOutlet(ctx.shopId, outletId);
    await this.branchRoles.assertPermission(ctx, outletId, permission);
  }
}

export function duration(minutes: number): string {
  if (minutes % 1440 === 0) {
    const d = minutes / 1440;
    return `${d} ${d === 1 ? 'day' : 'days'}`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} ${h === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} minutes`;
}
