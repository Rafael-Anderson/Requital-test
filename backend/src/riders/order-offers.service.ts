import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError, isLockConflict } from '../database/mysql-errors';
import type { OrderofferRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { resolveOutletFilter } from '../common/outlet-scope';
import { createLogger } from '../common/logging/logger';
import { AuditLogService } from '../audit-log/audit-log.service';
import { BranchRolesService } from '../branch-roles/branch-roles.service';
import { FeaturesService } from '../features/features.service';
import {
  DeliveryRunsService,
  RUNNABLE_ORDER_STATUSES,
} from '../drivers/delivery-runs.service';
import { PushService } from '../push/push.service';
import { completeRunIfDone, connExec } from '../drivers/run-lifecycle';
import {
  loadRiderSettings,
  type Query,
  type RiderSettings,
  type SendMode,
} from './rider-settings';
import {
  loadCandidates,
  type Candidate,
  type OrderPlace,
} from './rider-candidates';
import { distanceKm, toPin } from './distance';
import {
  RiderLocationService,
  type RiderPlace,
} from './rider-location.service';
import { slotStart } from './slot-time';
import { assignedMessage, offerMessage, takenBackMessage } from './rider-push';
import type { SendOrderDto } from './dto';

const logger = createLogger('OrderOffers');
const SWEEP_MS = 3000;

type OfferRow = OrderofferRow & RowDataPacket;
interface SendableOrder extends OrderPlace {
  shopId: number;
  shopOrderNumber: number;
  status: string;
  orderType: string | null;
  readyAt: Date | null;
  deliveryDate: Date | null;
  deliveryTimeSlot: string | null;
  timezone: string;
  region: string | null;
  outletLat: number | null;
  outletLng: number | null;
  external: boolean;
  marketplaceCourier: boolean;
}

export const connQuery =
  (conn: PoolConnection): Query =>
  async (sql, params) =>
    (await conn.query<RowDataPacket[]>(sql, params))[0];

const conflict = (code: string, message: string) =>
  new ConflictException({ statusCode: 409, code, message });

// Why an order cannot go to a rider now; null = it can.
function blockedReason(o: SendableOrder): string | null {
  if (o.orderType !== 'delivery') return 'This is not a delivery order';
  if (o.marketplaceCourier)
    return "The marketplace's own rider collects this order";
  if (o.external) return 'This order is already with an outside courier';
  if (o.status === 'delivered' || o.status === 'cancelled')
    return 'This order is finished';
  if (!RUNNABLE_ORDER_STATUSES.includes(o.status))
    return 'Start preparing the order first';
  return null;
}

// Sends an order to the shop's own riders. One offer row per attempt; the order
// itself moves only through a delivery run, so history, proof and cash work the
// same however a rider got the order.
@Injectable()
export class OrderOffersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly runs: DeliveryRunsService,
    private readonly branchRoles: BranchRolesService,
    private readonly features: FeaturesService,
    private readonly audit: AuditLogService,
    private readonly push: PushService,
    private readonly location: RiderLocationService,
  ) {}

  private sweeping = false;

  private readonly poolQuery: Query = (sql, params) =>
    this.db.query<RowDataPacket[]>(sql, params);

  // Two people acting on one order at the same instant can deadlock; the loser
  // simply tries again.
  async tx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction(fn);
      } catch (error) {
        if (!isLockConflict(error) || attempt === 4) throw error;
      }
    }
  }

  async assertOn(shopId: number) {
    if (!(await this.features.isEnabled(shopId, 'rider_accounts'))) {
      throw new NotFoundException('Riders are not turned on for this shop');
    }
  }

  // The scoped lookup every by-order call goes through: another shop's order and
  // another branch's are the same 404 as a missing one.
  private async loadOrder(
    ctx: TenantContext,
    orderId: number,
    permission: 'deliveries.view' | 'deliveries.manage',
  ): Promise<SendableOrder> {
    await this.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopId, o.outletId, o.shopOrderNumber, o.status, o.orderType, o.readyAt,
              o.regionId, o.area, o.deliveryDate, o.deliveryTimeSlot, o.dropoffLatitude, o.dropoffLongitude,
              s.timezone, g.nameEn AS region, t.latitude AS outletLat, t.longitude AS outletLng,
              EXISTS (SELECT 1 FROM externaldelivery e WHERE e.orderId = o.id AND e.status <> 'cancelled') AS external,
              EXISTS (SELECT 1 FROM channelorder co WHERE co.orderId = o.id AND co.handover = 'marketplace_courier') AS marketplaceCourier
         FROM \`order\` o JOIN shop s ON s.id = o.shopId
         JOIN outlet t ON t.id = o.outletId
         LEFT JOIN region g ON g.id = o.regionId
        WHERE o.id = ? AND o.shopId = ?${outletId === undefined ? '' : ' AND o.outletId = ?'}`,
      outletId === undefined
        ? [orderId, ctx.shopId]
        : [orderId, ctx.shopId, outletId],
    );
    const o = rows[0];
    if (!o) throw new NotFoundException(`Order ${orderId} not found`);
    await this.branchRoles.assertPermission(
      ctx,
      o.outletId as number,
      permission,
    );
    return {
      ...(o as unknown as SendableOrder),
      external: Number(o.external) === 1,
      marketplaceCourier: Number(o.marketplaceCourier) === 1,
    };
  }

  private async settingsFor(shopId: number, outletId: number) {
    return (await loadRiderSettings(this.poolQuery, shopId, outletId))
      .effective;
  }

  // -------------------------------------------------------------- staff reads

  // Everything the "Send to a rider" sheet needs, and the live state it shows
  // once the order is out on offer.
  async stateOf(ctx: TenantContext, orderId: number) {
    const order = await this.loadOrder(ctx, orderId, 'deliveries.view');
    const [settings, riders, offers, assigned] = await Promise.all([
      this.settingsFor(ctx.shopId, order.outletId),
      loadCandidates(this.poolQuery, ctx.shopId, order),
      this.db.query<OfferRow[]>(
        `SELECT *, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), expiresAt)) AS secondsLeft
           FROM orderoffer WHERE orderId = ? AND shopId = ? ORDER BY id DESC LIMIT 1`,
        [orderId, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT s.id AS stopId, s.runId, r.status AS runStatus, r.dispatchedAt, d.id AS driverId, d.name
           FROM deliveryrunstop s
           JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
           JOIN driver d ON d.id = r.driverId AND d.shopId = r.shopId
          WHERE s.activeOrderId = ? AND s.shopId = ?`,
        [orderId, ctx.shopId],
      ),
    ]);
    const offer = offers[0];
    const asked = offer
      ? await this.db.query<RowDataPacket[]>(
          `SELECT od.driverId, d.name, od.status, od.reason, od.respondedAt
             FROM orderofferdriver od JOIN driver d ON d.id = od.driverId
            WHERE od.offerId = ? ORDER BY d.name, d.id`,
          [offer.id],
        )
      : [];
    const full = (c: Candidate) =>
      settings.maxActiveOrders > 0 &&
      c.activeOrders >= settings.maxActiveOrders;
    const a = assigned[0];
    const place =
      a && a.runStatus !== 'draft'
        ? (await this.location.of(ctx.shopId, [a.driverId as number])).get(
            a.driverId as number,
          )
        : undefined;
    return {
      orderId,
      blocked: blockedReason(order),
      readyAt: order.readyAt,
      orderNumber: order.shopOrderNumber,
      area: order.area || order.region,
      distanceKm: distanceKm(
        { lat: order.outletLat, lng: order.outletLng },
        { lat: order.dropoffLatitude, lng: order.dropoffLongitude },
      ),
      settings: {
        defaultMode: settings.defaultMode,
        acceptEnabled: settings.acceptEnabled,
        acceptSeconds: settings.acceptSeconds,
      },
      riders: riders.map((c) => ({
        driverId: c.driverId,
        name: c.name,
        isOnline: c.isOnline,
        lastSeenAt: c.lastSeenAt,
        activeOrders: c.activeOrders,
        coversArea: c.coversArea,
        full: full(c),
      })),
      counts: {
        all: riders.filter((c) => c.isOnline && !full(c)).length,
        area: riders.filter((c) => c.isOnline && !full(c) && c.coversArea)
          .length,
      },
      offer: offer
        ? {
            id: offer.id,
            mode: offer.mode,
            status: offer.status,
            round: offer.round,
            sendAt: offer.sendAt,
            acceptSeconds: offer.acceptSeconds,
            secondsLeft:
              offer.status === 'open' ? Number(offer.secondsLeft) : null,
            attention: offer.attention,
            createdAt: offer.createdAt,
            riders: asked.map((r) => ({
              driverId: r.driverId as number,
              name: r.name as string,
              status: r.status as string,
              reason: r.reason as string | null,
              respondedAt: r.respondedAt as Date | null,
            })),
          }
        : null,
      assigned: a
        ? {
            driverId: a.driverId as number,
            name: a.name as string,
            stopId: a.stopId as number,
            runId: a.runId as number,
            pickedUp: a.runStatus !== 'draft',
            pickedUpAt: a.dispatchedAt as Date | null,
            // null = not shared, or no word for a while.
            place: place ?? null,
          }
        : null,
    };
  }

  // The board: which orders are on offer now, and which need somebody to look.
  async live(ctx: TenantContext, requestedOutletId?: number) {
    await this.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(ctx, outletId, 'deliveries.view');
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT f.id, f.orderId, o.shopOrderNumber, f.outletId, f.status, f.mode, f.sendAt, f.attention,
              GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), f.expiresAt)) AS secondsLeft,
              (SELECT COUNT(*) FROM orderofferdriver od WHERE od.offerId = f.id) AS asked,
              (SELECT COUNT(*) FROM orderofferdriver od WHERE od.offerId = f.id AND od.status = 'declined') AS declined
         FROM orderoffer f JOIN \`order\` o ON o.id = f.orderId AND o.shopId = f.shopId
        WHERE f.shopId = ? ${outletId === undefined ? '' : 'AND f.outletId = ?'}
          AND (f.activeOrderId IS NOT NULL OR f.attention IS NOT NULL)
          AND o.status IN ('preparing', 'out_for_delivery')
        ORDER BY f.id DESC LIMIT 200`,
      outletId === undefined ? [ctx.shopId] : [ctx.shopId, outletId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      orderId: r.orderId as number,
      orderNumber: r.shopOrderNumber as number,
      outletId: r.outletId as number,
      status: r.status as string,
      mode: r.mode as string,
      sendAt: r.sendAt as Date | null,
      secondsLeft: r.status === 'open' ? Number(r.secondsLeft) : null,
      asked: Number(r.asked),
      declined: Number(r.declined),
      attention: r.attention as string | null,
    }));
  }

  // Riders carrying an order of this branch now. A rider who does not share their
  // place is listed too, so nobody is taken for lost.
  async onTheWay(ctx: TenantContext, requestedOutletId?: number) {
    await this.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, requestedOutletId);
    if (outletId !== undefined) {
      await this.branchRoles.assertPermission(ctx, outletId, 'deliveries.view');
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT d.id AS driverId, d.name, o.id AS orderId, o.shopOrderNumber, COALESCE(NULLIF(o.area, ''), g.nameEn) AS area,
              r.dispatchedAt, o.dropoffLatitude, o.dropoffLongitude
         FROM deliveryrunstop s
         JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId AND r.status IN ('dispatched', 'in_progress')
         JOIN driver d ON d.id = r.driverId AND d.shopId = r.shopId
         JOIN \`order\` o ON o.id = s.orderId AND o.shopId = s.shopId AND o.status = 'out_for_delivery'
         LEFT JOIN region g ON g.id = o.regionId
        WHERE s.shopId = ? AND s.status = 'pending' ${outletId === undefined ? '' : 'AND r.outletId = ?'}
        ORDER BY d.name, d.id, s.id LIMIT 200`,
      outletId === undefined ? [ctx.shopId] : [ctx.shopId, outletId],
    );
    const places = await this.location.of(ctx.shopId, [
      ...new Set(rows.map((r) => r.driverId as number)),
    ]);
    const riders = new Map<
      number,
      {
        driverId: number;
        name: string;
        place: RiderPlace | null;
        orders: {
          orderId: number;
          orderNumber: number;
          area: string | null;
          pickedUpAt: Date | null;
          pin: { lat: number; lng: number } | null;
        }[];
      }
    >();
    for (const r of rows) {
      const id = r.driverId as number;
      const rider = riders.get(id) ?? {
        driverId: id,
        name: r.name as string,
        place: places.get(id) ?? null,
        orders: [],
      };
      rider.orders.push({
        orderId: r.orderId as number,
        orderNumber: r.shopOrderNumber as number,
        area: r.area as string | null,
        pickedUpAt: r.dispatchedAt as Date | null,
        pin: toPin({ lat: r.dropoffLatitude, lng: r.dropoffLongitude }),
      });
      riders.set(id, rider);
    }
    return [...riders.values()];
  }

  // ------------------------------------------------------------- staff writes

  async send(ctx: TenantContext, dto: SendOrderDto) {
    const order = await this.loadOrder(ctx, dto.orderId, 'deliveries.manage');
    const settings = await this.settingsFor(ctx.shopId, order.outletId);
    const result = await this.sendOrder(order, settings, {
      mode: dto.mode,
      driverIds: dto.driverIds,
      acceptSeconds: dto.acceptSeconds,
      replace: dto.replace === true,
      overLimit: dto.overLimit === true,
      userId: ctx.userId,
    });
    await this.audit.logCtx(ctx, {
      action: result.driverId ? 'order.rider_assigned' : 'order.rider_offered',
      entityType: 'order',
      entityId: order.id,
      after: {
        mode: dto.mode,
        ...(result.driverId ? { driverId: result.driverId } : {}),
        riders: result.asked,
      },
    });
    return this.stateOf(ctx, order.id);
  }

  private async sendOrder(
    order: SendableOrder,
    settings: RiderSettings,
    opts: {
      mode: SendMode;
      driverIds?: number[];
      acceptSeconds?: number;
      replace?: boolean;
      overLimit?: boolean;
      userId: number | null;
      // The waiting row this send turns into an offer.
      waitingId?: number;
      auto?: boolean;
    },
  ): Promise<{ offerId: number; driverId: number | null; asked: number }> {
    const blocked = blockedReason(order);
    if (blocked) throw conflict('not_sendable', blocked);
    const direct = opts.mode === 'direct' && !opts.auto;
    const all = await loadCandidates(this.poolQuery, order.shopId, order);
    const hasRoom = (c: Candidate) =>
      settings.maxActiveOrders === 0 ||
      c.activeOrders < settings.maxActiveOrders;

    let chosen: Candidate[];
    if (direct) {
      const wanted = new Set(opts.driverIds ?? []);
      if (!wanted.size) throw new BadRequestException('Choose a rider');
      chosen = all.filter((c) => wanted.has(c.driverId));
      // Another shop's rider, another branch's and a missing one read the same.
      if (chosen.length !== wanted.size) {
        throw new BadRequestException('Choose riders of this branch');
      }
      if (chosen.length > 1) chosen = chosen.filter((c) => c.isOnline);
      if (!chosen.length) {
        throw conflict('nobody_online', 'None of these riders is online');
      }
      if (!opts.overLimit) {
        chosen = chosen.filter(hasRoom);
        if (!chosen.length) {
          throw conflict(
            'rider_full',
            wanted.size > 1
              ? 'These riders already have the most orders allowed'
              : 'This rider already has the most orders allowed',
          );
        }
      }
    } else {
      const online = all.filter((c) => c.isOnline && hasRoom(c));
      chosen =
        opts.mode === 'area' ? online.filter((c) => c.coversArea) : online;
      if (!chosen.length) {
        throw opts.mode === 'area' && online.length
          ? conflict(
              'nobody_covers',
              'No online rider covers this area. Offer it to all, or choose a rider',
            )
          : conflict('nobody_online', 'No rider of this branch is free online');
      }
    }

    // One chosen rider, or a shop that does not use accept: it is theirs now.
    const immediate =
      (direct && (opts.driverIds?.length ?? 0) === 1) ||
      !settings.acceptEnabled ||
      (opts.auto && opts.mode === 'direct')
        ? [...chosen].sort(
            (a, b) =>
              a.activeOrders - b.activeOrders || a.driverId - b.driverId,
          )[0]
        : null;

    let takenFrom: number | null = null;
    const offerId = await this.tx(async (conn) => {
      takenFrom = null;
      if (opts.waitingId) {
        const [claimed] = await conn.query<ResultSetHeader>(
          `UPDATE orderoffer SET status = 'cancelled', activeOrderId = NULL, closedAt = NOW(3)
            WHERE id = ? AND shopId = ? AND status = 'waiting'`,
          [opts.waitingId, order.shopId],
        );
        if (claimed.affectedRows === 0) return 0;
      }
      if (opts.replace) {
        await this.closeOpenOffer(conn, order.shopId, order.id);
        takenFrom = await this.takeBack(
          conn,
          order.shopId,
          order.id,
          'reassigned',
        );
      }
      const [busy] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM deliveryrunstop WHERE activeOrderId = ? AND shopId = ?`,
        [order.id, order.shopId],
      );
      if (busy.length) {
        throw conflict('already_assigned', 'A rider already has this order');
      }
      await conn.query(
        `UPDATE orderoffer SET attention = NULL WHERE orderId = ? AND shopId = ? AND attention IS NOT NULL`,
        [order.id, order.shopId],
      );
      const seconds = opts.acceptSeconds ?? settings.acceptSeconds;
      let id: number;
      try {
        const [res] = await conn.query<ResultSetHeader>(
          `INSERT INTO orderoffer (shopId, outletId, orderId, activeOrderId, mode, status, maxRounds, ifNobody,
                                   acceptSeconds, proof, expiresAt, createdByUserId)
           VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND), ?)`,
          [
            order.shopId,
            order.outletId,
            order.id,
            order.id,
            opts.mode,
            settings.maxRounds,
            settings.ifNobody,
            seconds,
            settings.proof,
            seconds,
            opts.userId,
          ],
        );
        id = res.insertId;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw conflict('already_offered', 'This order is already on offer');
        }
        throw error;
      }
      const list = immediate ? [immediate] : chosen;
      await conn.query(
        `INSERT INTO orderofferdriver (offerId, driverId) VALUES ${list.map(() => '(?, ?)').join(', ')}`,
        list.flatMap((c) => [id, c.driverId]),
      );
      if (immediate) {
        await this.give(conn, id, order.shopId, immediate.driverId);
      }
      return id;
    });
    const told = immediate ? [immediate] : chosen;
    // Asked again in the same press: that one message says enough.
    if (takenFrom !== null && !told.some((c) => c.driverId === takenFrom)) {
      await this.tellTakenBack(order, takenFrom);
    }
    if (offerId) {
      const summary = this.summaryOf(order);
      this.push.notify(
        order.shopId,
        // Somebody who gives the order to themselves already knows.
        told.map((c) => c.userId).filter((id) => id !== opts.userId),
        immediate
          ? assignedMessage(order.id, await this.stopOf(offerId), summary)
          : offerMessage(
              order.id,
              offerId,
              summary,
              opts.acceptSeconds ?? settings.acceptSeconds,
            ),
      );
    }
    return {
      offerId,
      driverId: immediate?.driverId ?? null,
      asked: immediate ? 1 : chosen.length,
    };
  }

  private async stopOf(offerId: number): Promise<number | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT s.id FROM orderoffer f JOIN deliveryrunstop s ON s.runId = f.runId AND s.orderId = f.orderId WHERE f.id = ?`,
      [offerId],
    );
    return (rows[0]?.id as number) ?? null;
  }

  // What a phone may show before the order is the rider's.
  private summaryOf(o: SendableOrder) {
    return {
      area: o.area || o.region,
      distanceKm: distanceKm(
        { lat: o.outletLat, lng: o.outletLng },
        { lat: o.dropoffLatitude, lng: o.dropoffLongitude },
      ),
    };
  }

  private async tellTakenBack(order: SendableOrder, driverId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT userId FROM driver WHERE id = ? AND shopId = ? AND userId IS NOT NULL`,
      [driverId, order.shopId],
    );
    this.push.notify(
      order.shopId,
      rows.map((r) => r.userId as number),
      takenBackMessage(order.id, order.shopOrderNumber),
    );
  }

  async cancelOffer(ctx: TenantContext, orderId: number) {
    const order = await this.loadOrder(ctx, orderId, 'deliveries.manage');
    const closed = await this.tx(async (conn) => {
      await conn.query(
        `UPDATE orderoffer SET attention = NULL WHERE orderId = ? AND shopId = ? AND attention IS NOT NULL`,
        [order.id, order.shopId],
      );
      return this.closeOpenOffer(conn, order.shopId, order.id);
    });
    if (closed) {
      await this.audit.logCtx(ctx, {
        action: 'order.rider_offer_cancelled',
        entityType: 'order',
        entityId: order.id,
      });
    }
    return this.stateOf(ctx, orderId);
  }

  // Takes the order back from the rider who has it. It stays in its status, so
  // it can be sent again.
  async unassign(ctx: TenantContext, orderId: number) {
    const order = await this.loadOrder(ctx, orderId, 'deliveries.manage');
    const driverId = await this.tx((conn) =>
      this.takeBack(conn, order.shopId, order.id, 'reassigned'),
    );
    if (driverId === null) {
      throw conflict('not_assigned', 'No rider has this order');
    }
    await this.tellTakenBack(order, driverId);
    await this.audit.logCtx(ctx, {
      action: 'order.rider_removed',
      entityType: 'order',
      entityId: order.id,
      before: { driverId },
    });
    return this.stateOf(ctx, orderId);
  }

  // "Ready to leave". Sends the order by itself when the shop asked for that.
  async markReady(ctx: TenantContext, orderId: number) {
    const order = await this.loadOrder(ctx, orderId, 'deliveries.manage');
    const res = await this.db.execute(
      `UPDATE \`order\` SET readyAt = NOW(3)
        WHERE id = ? AND shopId = ? AND status = 'preparing' AND readyAt IS NULL`,
      [order.id, order.shopId],
    );
    if (res.affectedRows === 0) {
      if (order.readyAt === null) {
        throw conflict('not_preparing', 'Start preparing the order first');
      }
      return this.stateOf(ctx, orderId);
    }
    await this.audit.logCtx(ctx, {
      action: 'order.ready',
      entityType: 'order',
      entityId: order.id,
    });
    const settings = await this.settingsFor(ctx.shopId, order.outletId);
    if (settings.sendAutomatically && blockedReason(order) === null) {
      await this.queueAutomatic(order, settings);
    }
    return this.stateOf(ctx, orderId);
  }

  // A row that sends itself: now, or ahead of a scheduled slot. Staff see it and
  // can cancel it or send at once (`replace`).
  private async queueAutomatic(order: SendableOrder, settings: RiderSettings) {
    const slot = slotStart(
      order.deliveryDate,
      order.deliveryTimeSlot,
      order.timezone,
    );
    const wait = slot
      ? Math.max(
          0,
          Math.floor(
            (slot.getTime() -
              settings.scheduledLeadMinutes * 60_000 -
              Date.now()) /
              1000,
          ),
        )
      : 0;
    try {
      const res = await this.db.execute(
        `INSERT INTO orderoffer (shopId, outletId, orderId, activeOrderId, mode, status, ifNobody, acceptSeconds, proof, sendAt)
         SELECT ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND)
           FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM deliveryrunstop WHERE activeOrderId = ?)`,
        [
          order.shopId,
          order.outletId,
          order.id,
          order.id,
          settings.defaultMode,
          settings.ifNobody,
          settings.acceptSeconds,
          settings.proof,
          wait,
          order.id,
        ],
      );
      if (res.affectedRows && wait === 0) await this.sendWaiting(res.insertId);
    } catch (error) {
      // Already on offer by hand: nothing to do.
      if (!isDuplicateKeyError(error)) throw error;
    }
  }

  private async sendWaiting(offerId: number) {
    const rows = await this.db.query<OfferRow[]>(
      `SELECT * FROM orderoffer WHERE id = ? AND status = 'waiting'`,
      [offerId],
    );
    const waiting = rows[0];
    if (!waiting) return;
    const ctx = this.systemCtx(waiting.shopId);
    try {
      const order = await this.loadOrder(
        ctx,
        waiting.orderId,
        'deliveries.manage',
      );
      const settings = await this.settingsFor(order.shopId, order.outletId);
      const sent = await this.sendOrder(order, settings, {
        mode: waiting.mode,
        userId: null,
        waitingId: offerId,
        auto: true,
      });
      if (sent.offerId) {
        await this.audit.logCtx(ctx, {
          action: sent.driverId
            ? 'order.rider_assigned'
            : 'order.rider_offered',
          entityType: 'order',
          entityId: order.id,
          after: { mode: waiting.mode, automatic: true, riders: sent.asked },
        });
      }
    } catch (error) {
      if (
        !(error instanceof ConflictException) &&
        !(error instanceof NotFoundException)
      )
        throw error;
      // Nobody to send it to, or the order moved on: staff decide.
      await this.db.execute(
        `UPDATE orderoffer SET status = 'expired', activeOrderId = NULL, closedAt = NOW(3), attention = 'nobody'
          WHERE id = ? AND status = 'waiting'`,
        [offerId],
      );
    }
  }

  private systemCtx(shopId: number): TenantContext {
    return {
      userId: 0,
      shopId,
      role: 'admin',
      outletId: null,
      systemActorLabel: 'Automatic sending',
    };
  }

  // ------------------------------------------------------- shared, on a `conn`

  private async closeOpenOffer(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
  ): Promise<boolean> {
    const [open] = await conn.query<OfferRow[]>(
      `SELECT id FROM orderoffer WHERE activeOrderId = ? AND shopId = ? FOR UPDATE`,
      [orderId, shopId],
    );
    if (!open[0]) return false;
    await conn.query(
      `UPDATE orderoffer SET status = 'cancelled', activeOrderId = NULL, closedAt = NOW(3) WHERE id = ?`,
      [open[0].id],
    );
    await conn.query(
      `UPDATE orderofferdriver SET status = 'missed' WHERE offerId = ? AND status = 'offered'`,
      [open[0].id],
    );
    return true;
  }

  // Ends the live stop this order is on. Returns whose it was, or null.
  async takeBack(
    conn: PoolConnection,
    shopId: number,
    orderId: number,
    reason: 'reassigned' | 'handed_back',
    onlyDriverId?: number,
  ): Promise<number | null> {
    const [stops] = await conn.query<RowDataPacket[]>(
      `SELECT s.id, s.runId, r.driverId, r.status
         FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId AND r.shopId = s.shopId
        WHERE s.activeOrderId = ? AND s.shopId = ? FOR UPDATE`,
      [orderId, shopId],
    );
    const stop = stops[0];
    if (!stop) return null;
    if (onlyDriverId !== undefined && stop.driverId !== onlyDriverId)
      return null;
    // Before pick-up only: once it is out, a rider reports "could not deliver".
    if (reason === 'handed_back' && stop.status !== 'draft') return null;
    await conn.query(
      `UPDATE deliveryrunstop SET status = 'failed', failureReason = ?, failedAt = NOW(3),
              activeOrderId = NULL, otpHash = NULL, otpSalt = NULL, updatedAt = NOW(3)
        WHERE id = ? AND shopId = ?`,
      [reason, stop.id, shopId],
    );
    const [closed] = await conn.query<ResultSetHeader>(
      `UPDATE deliveryrun r SET r.status = 'cancelled', r.cancelledAt = NOW(3), r.updatedAt = NOW(3)
        WHERE r.id = ? AND r.shopId = ? AND r.status IN ('draft', 'dispatched', 'in_progress')
          AND NOT EXISTS (SELECT 1 FROM deliveryrunstop s WHERE s.runId = r.id AND s.id <> ?)`,
      [stop.runId, shopId, stop.id],
    );
    if (closed.affectedRows === 0 && stop.status !== 'draft') {
      await completeRunIfDone(connExec(conn), shopId, stop.runId as number);
    }
    return stop.driverId as number;
  }

  // The one place an offer becomes somebody's order. The UPDATE is the whole
  // race: whoever moves the row from 'open' has it, everyone else changes 0 rows.
  async give(
    conn: PoolConnection,
    offerId: number,
    shopId: number,
    driverId: number,
  ): Promise<boolean> {
    const [won] = await conn.query<ResultSetHeader>(
      `UPDATE orderoffer
          SET status = 'accepted', activeOrderId = NULL, acceptedDriverId = ?, acceptedAt = NOW(3), closedAt = NOW(3)
        WHERE id = ? AND shopId = ? AND status = 'open' AND expiresAt > NOW(3)`,
      [driverId, offerId, shopId],
    );
    if (won.affectedRows === 0) return false;
    const [offers] = await conn.query<OfferRow[]>(
      `SELECT * FROM orderoffer WHERE id = ?`,
      [offerId],
    );
    const offer = offers[0];
    await this.runs.checkOrders(conn, shopId, offer.outletId, [offer.orderId]);
    const [run] = await conn.query<ResultSetHeader>(
      `INSERT INTO deliveryrun (shopId, outletId, driverId, proofRequirement, createdByUserId) VALUES (?, ?, ?, ?, ?)`,
      [shopId, offer.outletId, driverId, offer.proof, offer.createdByUserId],
    );
    await this.runs.insertStops(conn, shopId, run.insertId, [offer.orderId]);
    await conn.query(`UPDATE orderoffer SET runId = ? WHERE id = ?`, [
      run.insertId,
      offerId,
    ]);
    await conn.query(
      `UPDATE orderofferdriver SET status = IF(driverId = ?, 'accepted', IF(status = 'offered', 'missed', status)),
              respondedAt = IF(driverId = ?, NOW(3), respondedAt)
        WHERE offerId = ?`,
      [driverId, driverId, offerId],
    );
    return true;
  }

  // Time is up, or everyone said no. What happens next is the shop's setting,
  // frozen on the offer. A rider who declined is not asked again.
  async nobodyTook(offerId: number): Promise<void> {
    const asked = await this.tx((conn) => this.closeRound(conn, offerId));
    if (!asked.length) return;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT f.shopId, f.acceptSeconds, o.id, o.area, g.nameEn AS region, o.dropoffLatitude, o.dropoffLongitude,
              t.latitude AS outletLat, t.longitude AS outletLng
         FROM orderoffer f JOIN \`order\` o ON o.id = f.orderId JOIN outlet t ON t.id = f.outletId
         LEFT JOIN region g ON g.id = o.regionId WHERE f.id = ?`,
      [offerId],
    );
    const o = rows[0] as RowDataPacket & SendableOrder;
    if (!o) return;
    this.push.notify(
      o.shopId,
      asked,
      offerMessage(o.id, offerId, this.summaryOf(o), o.acceptSeconds as number),
    );
  }

  // Returns the users the next round asks; none = it stopped here.
  private async closeRound(
    conn: PoolConnection,
    offerId: number,
  ): Promise<number[]> {
    const [rows] = await conn.query<OfferRow[]>(
      `SELECT f.*, (f.expiresAt <= NOW(3)) AS timeUp FROM orderoffer f WHERE f.id = ? FOR UPDATE`,
      [offerId],
    );
    const offer = rows[0];
    if (!offer || offer.status !== 'open') return [];
    const [asked] = await conn.query<RowDataPacket[]>(
      `SELECT driverId, status FROM orderofferdriver WHERE offerId = ?`,
      [offerId],
    );
    const waiting = asked.some((a) => a.status === 'offered');
    if (waiting && Number(offer.timeUp) !== 1) return [];
    await conn.query(
      `UPDATE orderofferdriver SET status = 'missed' WHERE offerId = ? AND status = 'offered'`,
      [offerId],
    );
    const widen = offer.ifNobody === 'all' && offer.mode !== 'all';
    const again = offer.ifNobody === 'again' && offer.round <= offer.maxRounds;
    const next =
      widen || again ? await this.nextRound(conn, offer, widen, asked) : [];
    if (!next.length) {
      await conn.query(
        `UPDATE orderoffer SET status = 'expired', activeOrderId = NULL, closedAt = NOW(3), attention = 'nobody' WHERE id = ?`,
        [offerId],
      );
      return [];
    }
    await conn.query(
      `UPDATE orderoffer SET round = round + 1, mode = ?, expiresAt = DATE_ADD(NOW(3), INTERVAL acceptSeconds SECOND) WHERE id = ?`,
      [widen ? 'all' : offer.mode, offerId],
    );
    await conn.query(
      `INSERT INTO orderofferdriver (offerId, driverId) VALUES ${next.map(() => '(?, ?)').join(', ')}
           ON DUPLICATE KEY UPDATE status = 'offered', respondedAt = NULL`,
      next.flatMap((c) => [offerId, c.driverId]),
    );
    return next.map((c) => c.userId);
  }

  private async nextRound(
    conn: PoolConnection,
    offer: OfferRow,
    widen: boolean,
    asked: RowDataPacket[],
  ): Promise<Candidate[]> {
    const query = connQuery(conn);
    const orders = await query(
      `SELECT id, outletId, regionId, area, dropoffLatitude, dropoffLongitude, status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [offer.orderId, offer.shopId],
    );
    const order = orders[0] as (RowDataPacket & OrderPlace) | undefined;
    if (!order || !RUNNABLE_ORDER_STATUSES.includes(order.status as string))
      return [];
    const { maxActiveOrders } = (
      await loadRiderSettings(query, offer.shopId, offer.outletId)
    ).effective;
    const declined = new Set(
      asked
        .filter((a) => a.status === 'declined')
        .map((a) => a.driverId as number),
    );
    const before = new Set(asked.map((a) => a.driverId as number));
    return (await loadCandidates(query, offer.shopId, order)).filter(
      (c) =>
        c.isOnline &&
        !declined.has(c.driverId) &&
        (maxActiveOrders === 0 || c.activeOrders < maxActiveOrders) &&
        (widen ||
          offer.mode === 'all' ||
          (offer.mode === 'area' ? c.coversArea : before.has(c.driverId))),
    );
  }

  // The clock. Each row is handled by its own compare-and-swap, so a second
  // instance, a restart or a rider accepting at the last moment cannot double it.
  @Interval(SWEEP_MS)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || this.sweeping) return;
    this.sweeping = true;
    try {
      await this.sweep();
    } finally {
      this.sweeping = false;
    }
  }

  // An order staff finished or cancelled by hand takes its offer and its rider's
  // open job with it.
  private async closeFinished(shopId?: number) {
    const mine = shopId === undefined ? '' : ' AND f.shopId = ?';
    const params = shopId === undefined ? [] : [shopId];
    await this.db.execute(
      `UPDATE orderoffer f JOIN \`order\` o ON o.id = f.orderId
          SET f.status = 'cancelled', f.activeOrderId = NULL, f.closedAt = NOW(3)
        WHERE f.activeOrderId IS NOT NULL AND o.status IN ('delivered', 'cancelled')${mine}`,
      params,
    );
    const stops = await this.db.query<RowDataPacket[]>(
      `SELECT s.id, s.runId, s.shopId, o.status
         FROM orderoffer f
         JOIN deliveryrunstop s ON s.runId = f.runId AND s.activeOrderId = f.orderId
         JOIN \`order\` o ON o.id = f.orderId AND o.status IN ('delivered', 'cancelled')
        WHERE f.status = 'accepted'${mine} LIMIT 50`,
      params,
    );
    for (const s of stops) {
      const delivered = s.status === 'delivered';
      await this.db.transaction(async (conn) => {
        const [res] = await conn.query<ResultSetHeader>(
          `UPDATE deliveryrunstop
              SET status = ?, activeOrderId = NULL, otpHash = NULL, otpSalt = NULL, updatedAt = NOW(3),
                  ${delivered ? 'deliveredAt = NOW(3)' : "failedAt = NOW(3), failureReason = 'order_cancelled'"}
            WHERE id = ? AND status = 'pending'`,
          [delivered ? 'delivered' : 'failed', s.id],
        );
        if (res.affectedRows === 0) return;
        const [draft] = await conn.query<ResultSetHeader>(
          `UPDATE deliveryrun SET status = ?, ${delivered ? 'completedAt' : 'cancelledAt'} = NOW(3), updatedAt = NOW(3)
            WHERE id = ? AND status = 'draft'`,
          [delivered ? 'completed' : 'cancelled', s.runId],
        );
        if (draft.affectedRows === 0) {
          await completeRunIfDone(
            connExec(conn),
            s.shopId as number,
            s.runId as number,
          );
        }
      });
    }
  }

  async sweep(shopId?: number): Promise<void> {
    await this.closeFinished(shopId);
    const mine = shopId === undefined ? '' : ' AND shopId = ?';
    const params = shopId === undefined ? [] : [shopId];
    const [due, over] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT id FROM orderoffer WHERE status = 'waiting' AND sendAt <= NOW(3)${mine} ORDER BY sendAt LIMIT 50`,
        params,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT id FROM orderoffer WHERE status = 'open' AND expiresAt <= NOW(3)${mine} ORDER BY expiresAt LIMIT 50`,
        params,
      ),
    ]);
    for (const [rows, act] of [
      [due, (id: number) => this.sendWaiting(id)],
      [over, (id: number) => this.nobodyTook(id)],
    ] as const) {
      for (const r of rows) {
        try {
          await act(r.id as number);
        } catch (error) {
          logger.error('offer sweep failed', {
            offerId: r.id as number,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  }
}
