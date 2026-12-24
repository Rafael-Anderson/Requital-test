import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { amountDueDecimal } from '../common/amount-due';
import { minorToDecimal, decimalToMinor } from '../drivers/cash';
import { AuditLogService } from '../audit-log/audit-log.service';
import { DeliveryRunsService } from '../drivers/delivery-runs.service';
import { DriverAppService } from '../drivers/driver-app.service';
import { DriverCashService } from '../drivers/driver-cash.service';
import { RiderLocationService } from './rider-location.service';
import type {
  DeliverStopDto,
  FailStopDto,
} from '../drivers/dto/driver-app.dto';
import { connQuery, OrderOffersService } from './order-offers.service';
import { loadRiderSettings } from './rider-settings';
import { PushService, type PushKeys } from '../push/push.service';
import { slotEnd, startOfDay } from './slot-time';
import { distanceKm, toPin } from './distance';

const HISTORY_PAGE = 30;

interface Rider {
  id: number;
  name: string;
  isOnline: boolean;
  timezone: string;
}

const conflict = (code: string, message: string) =>
  new ConflictException({ statusCode: 409, code, message });

const pin = (lat: unknown, lng: unknown) => toPin({ lat, lng });

// Before accepting, the map shows the neighbourhood and not the door: about one
// kilometre, on purpose.
const areaPin = (lat: unknown, lng: unknown) => {
  const p = pin(lat, lng);
  return (
    p && {
      lat: Math.round(p.lat * 100) / 100,
      lng: Math.round(p.lng * 100) / 100,
    }
  );
};

// Stops this rider may see: every picked-up run of theirs, and a run not picked
// up yet only when it came from an order they were given (a run staff are still
// building is not theirs to see).
const MINE = `r.driverId = ? AND r.shopId = ? AND (r.status <> 'draft'
  OR EXISTS (SELECT 1 FROM orderoffer f WHERE f.runId = r.id AND f.status = 'accepted'))`;

// Everything a signed-in rider can do. The rider is always the caller's own
// driver record; no id of a shop, branch or driver is taken from the request.
// Every write is safe to send again.
@Injectable()
export class RiderService {
  constructor(
    private readonly db: DatabaseService,
    private readonly offers: OrderOffersService,
    private readonly runs: DeliveryRunsService,
    private readonly app: DriverAppService,
    private readonly cash: DriverCashService,
    private readonly audit: AuditLogService,
    private readonly push: PushService,
    private readonly location: RiderLocationService,
  ) {}

  private async rider(ctx: TenantContext): Promise<Rider> {
    await this.offers.assertOn(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT d.id, d.name, d.isOnline, s.timezone FROM driver d JOIN shop s ON s.id = d.shopId
        WHERE d.userId = ? AND d.shopId = ? AND d.active = 1`,
      [ctx.userId, ctx.shopId],
    );
    const d = rows[0];
    if (!d) throw new NotFoundException('You are not set up to deliver');
    return {
      id: d.id as number,
      name: d.name as string,
      isOnline: Boolean(d.isOnline),
      timezone: d.timezone as string,
    };
  }

  private driverCtx(ctx: TenantContext, rider: Rider): TenantContext {
    return {
      userId: 0,
      shopId: ctx.shopId,
      role: 'admin',
      outletId: null,
      driver: { id: rider.id, name: rider.name },
    };
  }

  // ------------------------------------------------------------------ reads

  async me(ctx: TenantContext) {
    const rider = await this.rider(ctx);
    const [outlets, regions, zones, today, todo, held] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT o.id, o.name FROM driveroutlet x JOIN outlet o ON o.id = x.outletId AND o.shopId = ?
          WHERE x.driverId = ? ORDER BY o.name`,
        [ctx.shopId, rider.id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT g.nameEn AS name FROM driverregion x JOIN region g ON g.id = x.regionId WHERE x.driverId = ? ORDER BY g.nameEn`,
        [rider.id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT z.name FROM driverzone x JOIN deliveryzone z ON z.id = x.zoneId WHERE x.driverId = ? ORDER BY z.name`,
        [rider.id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
          WHERE r.driverId = ? AND s.shopId = ? AND s.status = 'delivered' AND s.deliveredAt >= ?`,
        [rider.id, ctx.shopId, startOfDay(rider.timezone)],
      ),
      this.liveStops(ctx.shopId, rider.id),
      this.cash.heldByDriver(ctx.shopId, rider.id),
    ]);
    return {
      name: rider.name,
      isOnline: rider.isOnline,
      outlets: outlets.map((o) => ({
        id: o.id as number,
        name: o.name as string,
      })),
      // Empty = every area.
      areas: [...regions, ...zones].map((a) => a.name as string),
      deliveredToday: Number(today[0].n),
      toDo: todo.length,
      cashHeld: held,
      timezone: rider.timezone,
      // What a browser needs to ask for notifications. null = not set up.
      pushKey: this.push.publicKey(),
    };
  }

  async setOnline(ctx: TenantContext, online: boolean) {
    const rider = await this.rider(ctx);
    await this.db.execute(
      `UPDATE driver SET onlineChangedAt = IF(isOnline = ?, onlineChangedAt, NOW(3)), isOnline = ?, lastSeenAt = NOW(3)
        WHERE id = ? AND shopId = ?`,
      [online ? 1 : 0, online ? 1 : 0, rider.id, ctx.shopId],
    );
    return { isOnline: online };
  }

  // What the app asks for every few seconds. No name, phone, address or pin of
  // the customer: those come only once the order is the rider's.
  async openOffers(ctx: TenantContext) {
    const rider = await this.rider(ctx);
    await this.db.execute(
      `UPDATE driver SET lastSeenAt = NOW(3)
        WHERE id = ? AND shopId = ? AND (lastSeenAt IS NULL OR lastSeenAt < DATE_SUB(NOW(3), INTERVAL 30 SECOND))`,
      [rider.id, ctx.shopId],
    );
    const [rows, live] = await Promise.all([
      rider.isOnline
        ? this.db.query<RowDataPacket[]>(
            `SELECT f.id, f.round, f.outletId, f.acceptSeconds, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), f.expiresAt)) AS secondsLeft,
                    o.area, g.nameEn AS region, o.deliveryDate, o.deliveryTimeSlot, o.dropoffLatitude, o.dropoffLongitude,
                    o.paymentMethod, o.cashCollectedAt, o.total, o.giftCardAmount, o.storeCreditAmount, o.currency,
                    t.name AS outletName, t.latitude, t.longitude,
                    (SELECT COALESCE(SUM(i.quantity), 0) FROM orderitem i WHERE i.orderId = o.id) AS items,
                    (SELECT i.productName FROM orderitem i WHERE i.orderId = o.id ORDER BY i.id LIMIT 1) AS itemName
               FROM orderofferdriver od
               JOIN orderoffer f ON f.id = od.offerId AND f.shopId = ? AND f.status = 'open' AND f.expiresAt > NOW(3)
               JOIN \`order\` o ON o.id = f.orderId AND o.shopId = f.shopId AND o.status IN ('preparing', 'out_for_delivery')
               JOIN outlet t ON t.id = f.outletId
               LEFT JOIN region g ON g.id = o.regionId
              WHERE od.driverId = ? AND od.status = 'offered'
              ORDER BY f.expiresAt, f.id`,
            [ctx.shopId, rider.id],
          )
        : Promise.resolve([]),
      this.liveStops(ctx.shopId, rider.id),
    ]);
    const reasonRequired = new Map<number, boolean>();
    for (const id of new Set(rows.map((r) => r.outletId as number))) {
      reasonRequired.set(
        id,
        (await this.settings(ctx.shopId, id)).declineReasonRequired,
      );
    }
    return {
      isOnline: rider.isOnline,
      // Lets the app notice an order given to them directly.
      stopIds: live.map((s) => s.id as number),
      offers: rows.map((r) => {
        const shop = pin(r.latitude, r.longitude);
        return {
          id: r.id as number,
          round: r.round as number,
          secondsLeft: Number(r.secondsLeft),
          acceptSeconds: r.acceptSeconds as number,
          area: (r.area as string | null) || (r.region as string | null),
          region: r.region as string | null,
          branch: { name: r.outletName as string, pin: shop },
          distanceKm: distanceKm(
            { lat: r.latitude, lng: r.longitude },
            { lat: r.dropoffLatitude, lng: r.dropoffLongitude },
          ),
          areaPin: areaPin(r.dropoffLatitude, r.dropoffLongitude),
          items: Number(r.items),
          itemName: r.itemName as string | null,
          latestAt: slotEnd(
            r.deliveryDate as Date | null,
            r.deliveryTimeSlot as string | null,
            rider.timezone,
          ),
          deliveryDate: r.deliveryDate as Date | null,
          timeSlot: r.deliveryTimeSlot as string | null,
          cash: this.cashDue(r),
          reasonRequired: reasonRequired.get(r.outletId as number) ?? false,
        };
      }),
    };
  }

  private cashDue(o: RowDataPacket) {
    if (o.paymentMethod !== 'cash_on_delivery' || o.cashCollectedAt !== null)
      return null;
    return { amount: amountDueDecimal(o), currency: o.currency as string };
  }

  private async settings(shopId: number, outletId: number) {
    return (
      await loadRiderSettings(
        (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
        shopId,
        outletId,
      )
    ).effective;
  }

  private liveStops(shopId: number, driverId: number) {
    return this.db.query<RowDataPacket[]>(
      `SELECT s.id, r.status AS runStatus, r.proofRequirement, r.outletId, t.name AS outletName, t.latitude, t.longitude,
              o.dropoffLatitude, o.dropoffLongitude, o.deliveryDate, o.deliveryTimeSlot,
              EXISTS (SELECT 1 FROM orderoffer f WHERE f.runId = r.id) AS offered
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
         JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId AND o.status IN ('preparing', 'out_for_delivery')
         JOIN outlet t ON t.id = r.outletId
        WHERE ${MINE} AND s.status = 'pending' AND r.status IN ('draft', 'dispatched', 'in_progress')
        ORDER BY s.id`,
      [driverId, shopId],
    );
  }

  // The rider's open orders, with what the job needs and nothing else.
  async orders(ctx: TenantContext) {
    const rider = await this.rider(ctx);
    const live = await this.liveStops(ctx.shopId, rider.id);
    if (!live.length) return [];
    const views = await this.app.stopViews(
      `s.shopId = ? AND s.id IN (${live.map(() => '?').join(', ')})`,
      [ctx.shopId, ...live.map((s) => s.id as number)],
    );
    const handBack = new Map<number, boolean>();
    for (const id of new Set(live.map((s) => s.outletId as number))) {
      handBack.set(id, (await this.settings(ctx.shopId, id)).canHandBack);
    }
    const byId = new Map(live.map((s) => [s.id as number, s]));
    return views.map((v) => {
      const s = byId.get(v.id)!;
      const pickedUp = s.runStatus !== 'draft';
      const mayReturn = handBack.get(s.outletId as number) === true;
      return {
        ...v,
        pickedUp,
        canHandBack: !pickedUp && mayReturn && Number(s.offered) === 1,
        proofRequirement: s.proofRequirement as string,
        deliveryDate: s.deliveryDate as Date | null,
        latestAt: slotEnd(
          s.deliveryDate as Date | null,
          s.deliveryTimeSlot as string | null,
          rider.timezone,
        ),
        distanceKm: distanceKm(
          { lat: s.latitude, lng: s.longitude },
          { lat: s.dropoffLatitude, lng: s.dropoffLongitude },
        ),
        pin: pin(s.dropoffLatitude, s.dropoffLongitude),
        branch: {
          name: s.outletName as string,
          pin: pin(s.latitude, s.longitude),
        },
      };
    });
  }

  // Closed work: what happened and the cash, never who the customer was.
  async history(ctx: TenantContext, page = 1) {
    const rider = await this.rider(ctx);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.id, o.shopOrderNumber, COALESCE(NULLIF(o.area, ''), g.nameEn) AS area, s.status, s.failureReason,
              COALESCE(s.deliveredAt, s.failedAt) AS closedAt, s.cashCollectedAmount, s.cashCurrency, s.cashHeld
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
         JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId
         LEFT JOIN region g ON g.id = o.regionId
        WHERE ${MINE.replace("r.status <> 'draft'", "r.status NOT IN ('draft', 'cancelled')")} AND s.status IN ('delivered', 'failed')
        ORDER BY closedAt DESC, s.id DESC LIMIT ? OFFSET ?`,
      [rider.id, ctx.shopId, HISTORY_PAGE + 1, (page - 1) * HISTORY_PAGE],
    );
    return {
      more: rows.length > HISTORY_PAGE,
      items: rows.slice(0, HISTORY_PAGE).map((r) => ({
        id: r.id as number,
        orderNumber: r.shopOrderNumber as number,
        area: r.area as string | null,
        status: r.status as string,
        reason: r.failureReason as string | null,
        closedAt: r.closedAt as Date | null,
        cash:
          r.cashCollectedAmount === null
            ? null
            : {
                amount: this.money(r.cashCollectedAmount, r.cashCurrency),
                currency: r.cashCurrency as string,
              },
        cashHeld: r.cashHeld === null ? null : Boolean(r.cashHeld),
      })),
    };
  }

  private money(value: unknown, currency: unknown): string {
    const c = currency as string;
    return minorToDecimal(decimalToMinor(String(value), c) ?? 0, c);
  }

  async cashSummary(ctx: TenantContext) {
    const rider = await this.rider(ctx);
    const [held, orders, handovers] = await Promise.all([
      this.cash.heldByDriver(ctx.shopId, rider.id),
      this.db.query<RowDataPacket[]>(
        `SELECT s.id, o.shopOrderNumber, COALESCE(NULLIF(o.area, ''), g.nameEn) AS area, s.deliveredAt, s.cashCollectedAmount, s.cashCurrency
           FROM deliveryrunstop s
           JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
           JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId
           LEFT JOIN region g ON g.id = o.regionId
          WHERE r.driverId = ? AND s.shopId = ? AND s.cashHeld = 1 ORDER BY s.deliveredAt DESC, s.id DESC LIMIT 100`,
        [rider.id, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id, currency, expected, received, note, createdAt FROM drivercashhandover
          WHERE driverId = ? AND shopId = ? ORDER BY id DESC LIMIT 30`,
        [rider.id, ctx.shopId],
      ),
    ]);
    return {
      held,
      // What the amount is made of.
      orders: orders.map((o) => ({
        id: o.id as number,
        orderNumber: o.shopOrderNumber as number,
        area: o.area as string | null,
        deliveredAt: o.deliveredAt as Date | null,
        amount: this.money(o.cashCollectedAmount, o.cashCurrency),
        currency: o.cashCurrency as string,
      })),
      handovers: handovers.map((h) => ({
        id: h.id as number,
        currency: h.currency as string,
        expected: this.money(h.expected, h.currency),
        received: this.money(h.received, h.currency),
        note: h.note as string | null,
        createdAt: h.createdAt as Date,
      })),
    };
  }

  // ----------------------------------------------------------------- offers

  async accept(ctx: TenantContext, offerId: number) {
    const rider = await this.rider(ctx);
    const outcome = await this.offers.tx(async (conn) => {
      // One rider's own accepts run one after the other, so two phones cannot
      // pass the maximum together.
      const [me] = await conn.query<RowDataPacket[]>(
        `SELECT isOnline FROM driver WHERE id = ? AND shopId = ? AND active = 1 FOR UPDATE`,
        [rider.id, ctx.shopId],
      );
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT f.*, od.status AS mine, (f.expiresAt <= NOW(3)) AS timeUp, o.status AS orderStatus
           FROM orderofferdriver od
           JOIN orderoffer f ON f.id = od.offerId AND f.shopId = ?
           JOIN \`order\` o ON o.id = f.orderId
          WHERE od.offerId = ? AND od.driverId = ?`,
        [ctx.shopId, offerId, rider.id],
      );
      const offer = rows[0];
      if (!me[0] || !offer) throw new NotFoundException('Offer not found');
      if (offer.status === 'accepted' && offer.acceptedDriverId === rider.id) {
        return { orderId: offer.orderId as number, first: false };
      }
      if (offer.status === 'accepted') throw conflict('taken', 'Already taken');
      if (
        offer.status === 'cancelled' ||
        !['preparing', 'out_for_delivery'].includes(offer.orderStatus as string)
      ) {
        throw conflict('cancelled', 'This order was taken back by the shop');
      }
      if (
        offer.status !== 'open' ||
        Number(offer.timeUp) === 1 ||
        offer.mine !== 'offered'
      ) {
        throw conflict('expired', 'The time to accept is over');
      }
      if (!me[0].isOnline) throw conflict('offline', 'Go online to accept');
      const { maxActiveOrders } = (
        await loadRiderSettings(
          connQuery(conn),
          ctx.shopId,
          offer.outletId as number,
        )
      ).effective;
      if (maxActiveOrders > 0) {
        const [busy] = await conn.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
            WHERE r.driverId = ? AND s.shopId = ? AND s.activeOrderId IS NOT NULL
              AND r.status IN ('draft', 'dispatched', 'in_progress')`,
          [rider.id, ctx.shopId],
        );
        if (Number(busy[0].n) >= maxActiveOrders) {
          throw conflict(
            'full',
            'You already have the most orders allowed. Finish one first',
          );
        }
      }
      if (!(await this.offers.give(conn, offerId, ctx.shopId, rider.id))) {
        // Somebody moved it between the read and the write.
        const [now] = await conn.query<RowDataPacket[]>(
          `SELECT status FROM orderoffer WHERE id = ? FOR SHARE`,
          [offerId],
        );
        throw now[0]?.status === 'accepted'
          ? conflict('taken', 'Already taken')
          : now[0]?.status === 'cancelled'
            ? conflict('cancelled', 'This order was taken back by the shop')
            : conflict('expired', 'The time to accept is over');
      }
      return { orderId: offer.orderId as number, first: true };
    });
    if (outcome.first) {
      await this.audit.logCtx(this.driverCtx(ctx, rider), {
        action: 'order.rider_accepted',
        entityType: 'order',
        entityId: outcome.orderId,
        after: { driverId: rider.id },
      });
    }
    const stops = await this.db.query<RowDataPacket[]>(
      `SELECT s.id FROM orderoffer f JOIN deliveryrunstop s ON s.runId = f.runId AND s.orderId = f.orderId
        WHERE f.id = ? AND f.shopId = ?`,
      [offerId, ctx.shopId],
    );
    return { accepted: true, stopId: (stops[0]?.id as number) ?? null };
  }

  async decline(ctx: TenantContext, offerId: number, reason?: string) {
    const rider = await this.rider(ctx);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT f.outletId, f.orderId, od.status FROM orderofferdriver od
         JOIN orderoffer f ON f.id = od.offerId AND f.shopId = ?
        WHERE od.offerId = ? AND od.driverId = ?`,
      [ctx.shopId, offerId, rider.id],
    );
    const offer = rows[0];
    if (!offer) throw new NotFoundException('Offer not found');
    const settings = await this.settings(ctx.shopId, offer.outletId as number);
    if (settings.declineReasonRequired && !reason) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'reason_required',
        message: 'Say why you cannot take it',
      });
    }
    const res = await this.db.execute(
      `UPDATE orderofferdriver SET status = 'declined', reason = ?, respondedAt = NOW(3)
        WHERE offerId = ? AND driverId = ? AND status = 'offered'`,
      [reason ?? null, offerId, rider.id],
    );
    // Too late, or sent twice: there is nothing left to refuse.
    if (res.affectedRows === 0) return { declined: true };
    // The last one to say no does not make the others wait for the clock.
    await this.offers.nobodyTook(offerId);
    return { declined: true };
  }

  // --------------------------------------------------------- notifications

  async pushOn(ctx: TenantContext, keys: PushKeys) {
    await this.rider(ctx);
    return this.push.subscribe(ctx, keys);
  }

  // Not behind the shop flag: turning notifications off always works.
  pushOff(ctx: TenantContext) {
    return this.push.unsubscribe(ctx);
  }

  async pushTest(ctx: TenantContext) {
    await this.rider(ctx);
    const sent = await this.push.send(
      ctx.shopId,
      [ctx.userId],
      {
        topic: 'test',
        title: 'Notifications work',
        body: 'New orders will show here like this',
        url: '/deliveries',
        tag: 'test',
        ttlSeconds: 60,
      },
      ctx.sessionId ?? '',
    );
    return { sent: sent > 0 };
  }

  // ----------------------------------------------------------------- orders

  private async ownStop(ctx: TenantContext, rider: Rider, stopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.id, s.status, s.orderId, s.runId, r.status AS runStatus, r.outletId, s.failureReason
         FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
        WHERE s.id = ? AND ${MINE}`,
      [stopId, rider.id, ctx.shopId],
    );
    if (!rows[0]) throw new NotFoundException('Not found');
    return rows[0];
  }

  // "Picked up": the run leaves, which moves the order to out for delivery and
  // tells the customer, exactly as when staff dispatch it.
  async pickup(ctx: TenantContext, stopId: number) {
    const rider = await this.rider(ctx);
    const stop = await this.ownStop(ctx, rider, stopId);
    if (stop.runStatus === 'draft') {
      try {
        await this.runs.dispatch(
          this.driverCtx(ctx, rider),
          stop.runId as number,
        );
      } catch (error) {
        const now = await this.ownStop(ctx, rider, stopId);
        // A second tap that lost to the first one.
        if (now.status !== 'pending' || now.runStatus === 'draft') throw error;
      }
      return { pickedUp: true };
    }
    if (stop.status !== 'pending') {
      throw conflict('closed', 'This order is no longer with you');
    }
    return { pickedUp: true };
  }

  async handBack(ctx: TenantContext, stopId: number, reason?: string) {
    const rider = await this.rider(ctx);
    const stop = await this.ownStop(ctx, rider, stopId);
    if (stop.failureReason === 'handed_back') return { handedBack: true };
    const { canHandBack } = await this.settings(
      ctx.shopId,
      stop.outletId as number,
    );
    if (!canHandBack) {
      throw conflict('not_allowed', 'Ask the shop to take this order back');
    }
    const orderId = stop.orderId as number;
    const done = await this.offers.tx(async (conn) => {
      const taken = await this.offers.takeBack(
        conn,
        ctx.shopId,
        orderId,
        'handed_back',
        rider.id,
      );
      if (taken === null) return false;
      await conn.query(
        `UPDATE orderoffer SET attention = 'handed_back' WHERE runId = ? AND orderId = ? AND shopId = ?`,
        [stop.runId, orderId, ctx.shopId],
      );
      return true;
    });
    if (!done) {
      throw conflict('not_allowed', 'You already picked this order up');
    }
    await this.audit.logCtx(this.driverCtx(ctx, rider), {
      action: 'order.rider_handed_back',
      entityType: 'order',
      entityId: orderId,
      after: { reason: reason ?? null },
    });
    return { handedBack: true };
  }

  private async auth(ctx: TenantContext, stopId: number) {
    await this.offers.assertOn(ctx.shopId);
    return { shopId: ctx.shopId, userId: ctx.userId, stopId };
  }

  async sendCode(ctx: TenantContext, stopId: number) {
    return this.app.sendCode(await this.auth(ctx, stopId), stopId);
  }

  async uploadPhoto(
    ctx: TenantContext,
    stopId: number,
    file: Express.Multer.File | undefined,
  ) {
    return this.app.uploadPhoto(await this.auth(ctx, stopId), stopId, file);
  }

  async deliver(ctx: TenantContext, stopId: number, dto: DeliverStopDto) {
    const res = await this.app.deliver(
      await this.auth(ctx, stopId),
      stopId,
      dto,
    );
    await this.location.endIfDone(ctx);
    return res;
  }

  async fail(ctx: TenantContext, stopId: number, dto: FailStopDto) {
    const res = await this.app.fail(await this.auth(ctx, stopId), stopId, dto);
    // The order stays out for delivery; staff are told so they can send it again.
    await this.db.execute(
      `UPDATE orderoffer f JOIN deliveryrunstop s ON s.runId = f.runId AND s.orderId = f.orderId
          SET f.attention = 'failed'
        WHERE s.id = ? AND f.shopId = ? AND f.status = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM deliveryrunstop x WHERE x.activeOrderId = s.orderId)`,
      [stopId, ctx.shopId],
    );
    await this.location.endIfDone(ctx);
    return res;
  }

  // -------------------------------------------------- where they are, on the way

  async trackOn(ctx: TenantContext) {
    await this.rider(ctx);
    return this.location.start(ctx);
  }

  // Not behind the shop flag: stopping always works.
  trackOff(ctx: TenantContext) {
    return this.location.stop(ctx);
  }
}
