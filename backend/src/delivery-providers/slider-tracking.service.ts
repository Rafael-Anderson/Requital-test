import { ConflictException, Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { createLogger } from '../common/logging/logger';
import type { TenantContext } from '../common/tenant-context';
import type { OrderStatus } from '../orders/constants';
import {
  SLIDER_FAILED,
  SLIDER_LEFT_SHOP,
  cleanReportedStatus,
  isSliderOpen,
  mapSliderStatus,
  sliderFailureReason,
  sliderTransition,
  type SliderStatus,
} from './slider/slider-status-map';

const logger = createLogger('SliderTracking');

// One report about a Slider delivery, from a webhook or a poll. Free of order
// content: the rider's own name/phone/position are what Slider sends about its
// rider, stored on the delivery row for staff.
export interface SliderReport {
  deliveryId: number;
  status: unknown;
  driver?: {
    name?: unknown;
    phoneNumber?: unknown;
    latitude?: unknown;
    longitude?: unknown;
    vehicle?: unknown;
  } | null;
  trackingUrl?: unknown;
  etaMinutes?: unknown;
}

export type SliderReportOutcome =
  | { outcome: 'accepted'; reason: 'changed' | 'same' }
  | {
      outcome: 'ignored';
      reason: 'stale' | 'terminal' | 'after_return_trip' | 'unknown_delivery';
    }
  | { outcome: 'parked'; reason: 'unknown_status' };

interface DeliveryRow extends RowDataPacket {
  id: number;
  orderId: number;
  shopId: number;
  status: string;
  sliderOrderNumber: number | null;
  driverName: string | null;
  failureAlertedAt: Date | null;
  deliveredAppliedAt: Date | null;
  deliveredOutcome: string | null;
  codCollectedAt: Date | null;
}

// The delivered side effects ran fully (deliveredOutcome final) or are being
// run (claimed). A claim older than this is taken over (a crash mid-way).
const APPLY_LEASE_MINUTES = 5;
const STAGE_COLUMN: Partial<Record<SliderStatus, string>> = {
  rider_assigned: 'riderAssignedAt',
  heading_to_pickup: 'riderAssignedAt',
  at_pickup: 'riderAssignedAt',
  picked_up: 'pickedUpAt',
  in_transit: 'inTransitAt',
  at_dropoff: 'atDropoffAt',
  delivered: 'completedAt',
  return_trip_started: 'failedAt',
  cancelled: 'failedAt',
};
// Reaching a later stage also stamps the earlier ones that were skipped (a
// webhook can be missed), so the progress steps never show a gap before a
// stage that is known to have happened. Times are the moment we learned it.
const IMPLIED: Partial<Record<SliderStatus, string[]>> = {
  picked_up: ['riderAssignedAt'],
  in_transit: ['riderAssignedAt', 'pickedUpAt'],
  at_dropoff: ['riderAssignedAt', 'pickedUpAt', 'inTransitAt'],
  delivered: ['riderAssignedAt', 'pickedUpAt', 'inTransitAt'],
};

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}
function coord(v: unknown, limit: number): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' &&
    Number.isFinite(n) &&
    Math.abs(n) <= limit &&
    n !== 0
    ? n
    : null;
}
function httpsUrl(v: unknown): string | null {
  const s = str(v, 255);
  if (!s) return null;
  try {
    return new URL(s).protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}
function minutes(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 24 * 60) {
    return Math.round(v);
  }
  if (typeof v === 'string' && v.trim()) {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return minutes(Number(v));
    const t = new Date(v).getTime();
    if (!Number.isNaN(t)) {
      const diff = Math.round((t - Date.now()) / 60_000);
      return diff >= 0 && diff < 24 * 60 ? diff : null;
    }
  }
  return null;
}

// The single place a Slider status report changes anything in Requital. Both
// the webhook (via its queued job) and the polling fallback call apply(); the
// order-side consequences (out for delivery, delivered, back to preparing,
// the merchant alert) are then derived from the STORED delivery state by
// reconcile(), so a report that arrives twice, or a side effect that failed
// once, is put right by the next webhook or poll and never applied twice.
@Injectable()
export class SliderTrackingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly notifications: OrderNotificationsService,
  ) {}

  // The Slider delivery a webhook is about: it must name BOTH our order id (we
  // send String(order.id) as order_id) and Slider's order_number of the same
  // delivery row. A call naming only one, or two that do not belong together,
  // matches nothing.
  async findDelivery(
    orderId: number | null,
    sliderOrderNumber: number,
  ): Promise<{ id: number; orderId: number; shopId: number } | null> {
    if (!orderId) return null;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ed.id, ed.orderId, o.shopId FROM externaldelivery ed
         JOIN \`order\` o ON o.id = ed.orderId
        WHERE ed.provider = 'slider' AND ed.orderId = ? AND ed.sliderOrderNumber = ?`,
      [orderId, sliderOrderNumber],
    );
    const r = rows[0];
    return r
      ? {
          id: r.id as number,
          orderId: r.orderId as number,
          shopId: r.shopId as number,
        }
      : null;
  }

  async apply(
    report: SliderReport,
    source: 'webhook' | 'poll',
  ): Promise<SliderReportOutcome> {
    const reported = cleanReportedStatus(report.status);
    const known = mapSliderStatus(report.status);
    const outcome = await this.db.transaction(async (conn) => {
      const [rows] = await conn.query<DeliveryRow[]>(
        `SELECT ed.id, ed.orderId, o.shopId, ed.status, ed.sliderOrderNumber, ed.driverName
           FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId
          WHERE ed.id = ? AND ed.provider = 'slider' FOR UPDATE`,
        [report.deliveryId],
      );
      const row = rows[0];
      if (!row) {
        return { outcome: 'ignored', reason: 'unknown_delivery' } as const;
      }
      const sets: string[] = ['lastReportAt = NOW(3)', 'reportedStatus = ?'];
      const params: (string | number | null)[] = [reported];
      if (source === 'poll') sets.push('lastPolledAt = NOW(3)');

      if (!known) {
        // Parked: shown on the order as "Slider reported an unknown status",
        // never mapped onto a known one, and the stored status is left alone.
        sets.push('unknownStatus = ?');
        params.push(reported);
        await conn.query(
          `UPDATE externaldelivery SET ${sets.join(', ')} WHERE id = ?`,
          [...params, row.id],
        );
        return { outcome: 'parked', reason: 'unknown_status' } as const;
      }
      sets.push('unknownStatus = NULL');

      const move = sliderTransition(row.status, known);
      if (!move.apply && move.reason !== 'same') {
        await conn.query(
          `UPDATE externaldelivery SET ${sets.join(', ')} WHERE id = ?`,
          [...params, row.id],
        );
        return { outcome: 'ignored', reason: move.reason } as const;
      }

      // Rider details: written when reported, never blanked by a report that
      // simply leaves them out; cleared only when the delivery goes back to
      // searching for a rider (the rider dropped the job).
      const d = report.driver;
      if (known === 'searching_rider' && move.apply) {
        sets.push(
          'driverName = NULL',
          'driverPhone = NULL',
          'driverLat = NULL',
          'driverLng = NULL',
          'driverVehicle = NULL',
        );
      } else if (d) {
        const name = str(d.name, 255);
        const phone = str(d.phoneNumber, 32);
        const lat = coord(d.latitude, 90);
        const lng = coord(d.longitude, 180);
        const vehicle = str(d.vehicle, 32);
        if (name) {
          sets.push('driverName = ?');
          params.push(name);
        }
        if (phone) {
          sets.push('driverPhone = ?');
          params.push(phone);
        }
        if (lat !== null && lng !== null) {
          sets.push('driverLat = ?', 'driverLng = ?');
          params.push(lat, lng);
        }
        if (vehicle) {
          sets.push('driverVehicle = ?');
          params.push(vehicle);
        }
      }
      const url = httpsUrl(report.trackingUrl);
      if (url) {
        sets.push('trackingUrl = ?');
        params.push(url);
      }
      const eta = minutes(report.etaMinutes);
      if (eta !== null) {
        sets.push('estimatedDeliveryMinutes = ?');
        params.push(eta);
      }

      if (move.apply) {
        sets.push('status = ?', 'statusChangedAt = NOW(3)');
        params.push(known);
        const stamp = [
          ...(IMPLIED[known] ?? []),
          ...(STAGE_COLUMN[known] ? [STAGE_COLUMN[known]] : []),
        ];
        for (const col of new Set(stamp)) {
          sets.push(`${col} = COALESCE(${col}, NOW(3))`);
        }
        const why = sliderFailureReason(known);
        if (why) {
          sets.push('failureReason = COALESCE(failureReason, ?)');
          params.push(why);
        }
        // An open delivery keeps being polled; a finished one stops.
        sets.push(
          isSliderOpen(known)
            ? 'nextPollAt = COALESCE(nextPollAt, NOW(3))'
            : 'nextPollAt = NULL',
        );
      }
      await conn.query(
        `UPDATE externaldelivery SET ${sets.join(', ')} WHERE id = ?`,
        [...params, row.id],
      );
      return {
        outcome: 'accepted',
        reason: move.apply ? 'changed' : 'same',
      } as const;
    });

    if (outcome.outcome === 'accepted') {
      await this.reconcile(report.deliveryId);
    }
    return outcome;
  }

  // Brings the Requital order in line with what Slider has reported. Safe to
  // call any number of times: every step is a compare-and-swap or a claim.
  async reconcile(deliveryId: number): Promise<void> {
    const rows = await this.db.query<
      (DeliveryRow & { orderStatus: string; paymentMethod: string })[]
    >(
      `SELECT ed.id, ed.orderId, o.shopId, ed.status, ed.sliderOrderNumber, ed.failureAlertedAt,
              ed.deliveredAppliedAt, ed.deliveredOutcome, ed.codCollectedAt, ed.failureReason,
              o.status AS orderStatus, o.paymentMethod
         FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId
        WHERE ed.id = ? AND ed.provider = 'slider'`,
      [deliveryId],
    );
    const row = rows[0];
    if (!row) return;
    const status = mapSliderStatus(row.status);
    if (!status) return;
    try {
      if (status === 'delivered') {
        await this.applyDelivered(row);
      } else if ((SLIDER_LEFT_SHOP as readonly string[]).includes(status)) {
        await this.moveOutForDelivery(row);
      } else if ((SLIDER_FAILED as readonly string[]).includes(status)) {
        await this.applyFailed(row, status);
      }
    } catch (error) {
      // Logged, never thrown: the next webhook or poll reconciles again.
      logger.warn('Slider reconcile failed', {
        shopId: row.shopId,
        orderId: row.orderId,
        deliveryId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // The parcel left the shop with the rider: the order goes to out for
  // delivery through the same path staff use (customer email, Udora write-back
  // when on).
  private async moveOutForDelivery(row: DeliveryRow & { orderStatus: string }) {
    const ctx = await this.systemCtx(row.shopId);
    if (!ctx) return;
    await this.stepOrderTo(ctx, row.orderId, 'out_for_delivery');
  }

  private async applyDelivered(
    row: DeliveryRow & { orderStatus: string; paymentMethod: string },
  ): Promise<void> {
    if (row.deliveredOutcome && row.deliveredOutcome !== 'applying') return;
    // Claim: one runner at a time; a stale claim (crash) is taken over.
    const claim = await this.db.execute(
      `UPDATE externaldelivery SET deliveredOutcome = 'applying', deliveredAppliedAt = NOW(3)
        WHERE id = ? AND (deliveredOutcome IS NULL
              OR (deliveredOutcome = 'applying' AND deliveredAppliedAt < NOW(3) - INTERVAL ${APPLY_LEASE_MINUTES} MINUTE))`,
      [row.id],
    );
    if (claim.affectedRows !== 1) return;
    let result = 'failed';
    try {
      const ctx = await this.systemCtx(row.shopId);
      if (!ctx) {
        result = 'no_admin';
      } else {
        result = await this.deliverOrder(ctx, row);
      }
    } finally {
      await this.db.execute(
        `UPDATE externaldelivery SET deliveredOutcome = ?, deliveredAppliedAt = NOW(3)
          WHERE id = ? AND deliveredOutcome = 'applying'`,
        [result.slice(0, 32), row.id],
      );
    }
  }

  private async deliverOrder(
    ctx: TenantContext,
    row: DeliveryRow & { paymentMethod: string },
  ): Promise<string> {
    const current = await this.orderStatus(row.shopId, row.orderId);
    if (current === 'delivered') return 'already_delivered';
    if (current === 'cancelled') return 'order_cancelled';
    if (current === null) return 'order_missing';
    // Cash on delivery: Slider's API reports no cash-collected figure; a
    // delivered COD order means the rider took the amount Slider was asked to
    // collect (it is settled to the merchant's Slider wallet). It is recorded
    // the way staff and the in-house driver flow record it (cashCollectedAt,
    // which the delivered step requires), with no staff user and the Slider
    // rider named on the order. The payment status is NOT changed.
    if (row.paymentMethod === 'cash_on_delivery') {
      await this.ordersService.collectCash(ctx, row.orderId);
      await this.db.execute(
        `UPDATE externaldelivery SET codCollectedAt = COALESCE(codCollectedAt, NOW(3)) WHERE id = ?`,
        [row.id],
      );
    }
    const reached = await this.stepOrderTo(ctx, row.orderId, 'delivered');
    return reached === 'delivered'
      ? 'marked_delivered'
      : `stuck_${reached ?? 'unknown'}`;
  }

  private async applyFailed(
    row: DeliveryRow & { failureReason?: string | null },
    status: SliderStatus,
  ): Promise<void> {
    // One claim per Slider delivery: the alert and the move happen once.
    const claim = await this.db.execute(
      `UPDATE externaldelivery SET failureAlertedAt = NOW(3) WHERE id = ? AND failureAlertedAt IS NULL`,
      [row.id],
    );
    if (claim.affectedRows !== 1) return;
    const reason =
      (row.failureReason as string | null) ??
      sliderFailureReason(status) ??
      'Slider delivery failed';
    const ctx = await this.systemCtx(row.shopId);
    if (ctx) {
      await this.ordersService.returnToReadyAfterFailedDelivery(
        ctx,
        row.orderId,
        reason,
      );
    }
    await this.notifications.alertCourierDeliveryFailed(
      row.shopId,
      row.orderId,
      `slider:delivery:${row.id}:${row.sliderOrderNumber ?? 0}:failed`,
      reason,
    );
  }

  // Steps the order forward one status at a time, through updateStatus (the
  // staff path: CAS, write-backs, notifications, audit), until it reaches
  // `target` or cannot move. Returns where it ended.
  private async stepOrderTo(
    ctx: TenantContext,
    orderId: number,
    target: 'out_for_delivery' | 'delivered',
  ): Promise<string | null> {
    // From 'pending' too: sending an order to Slider is itself a staff action,
    // so a courier report carries it forward like the staff buttons would.
    // updateStatus keeps its own guards (a marketplace order is accepted only on
    // its desk, a read-only Udora order only in Udora): such an order stops
    // where it is and the outcome says so.
    const flow: OrderStatus[] = [
      'pending',
      'confirmed',
      'preparing',
      'out_for_delivery',
      'delivered',
    ];
    for (let i = 0; i < 4; i += 1) {
      const current = await this.orderStatus(ctx.shopId, orderId);
      if (!current || current === target) return current;
      const at = flow.indexOf(current as OrderStatus);
      if (at < 0 || at >= flow.indexOf(target)) return current;
      try {
        await this.ordersService.updateStatus(ctx, orderId, {
          status: flow[at + 1],
        });
      } catch (error) {
        // A concurrent change won the CAS (read again and carry on), or a
        // guard refused the step (the next read shows no progress: stop).
        if (!(error instanceof ConflictException)) throw error;
        if ((await this.orderStatus(ctx.shopId, orderId)) === current) {
          return current;
        }
      }
    }
    return this.orderStatus(ctx.shopId, orderId);
  }

  private async orderStatus(
    shopId: number,
    orderId: number,
  ): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shopId],
    );
    return (rows[0]?.status as string | undefined) ?? null;
  }

  // The context a courier update runs under: the shop's first admin as the
  // permission holder (every shop has one), recorded as "Slider delivery", never
  // as that admin (AuditLogService.logCtx and collectCash honour the label).
  private async systemCtx(shopId: number): Promise<TenantContext | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM user WHERE shopId = ? AND role = 'admin' ORDER BY isOwner DESC, id ASC LIMIT 1`,
      [shopId],
    );
    if (!rows[0]) {
      logger.warn('Slider update: shop has no admin user', { shopId });
      return null;
    }
    return {
      userId: rows[0].id as number,
      shopId,
      role: 'admin',
      outletId: null,
      systemActorLabel: 'Slider delivery',
    };
  }
}
