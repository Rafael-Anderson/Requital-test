import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { createLogger } from '../common/logging/logger';
import { SliderSettingsService } from './slider-settings.service';
import { SliderDeliveryProvider } from './slider/slider-delivery.provider';
import { SliderTrackingService } from './slider-tracking.service';
import { SLIDER_OPEN_STATUSES } from './slider/slider-status-map';

const logger = createLogger('SliderPoll');

// Polling fallback for a missed webhook. Slider documents GET
// /deliveries/{order_number} for exactly this ("Track delivery status"); its
// answer goes through the same SliderTrackingService.apply as a webhook.
//   - only OPEN Slider deliveries (not delivered / cancelled / returning),
//     dispatched in the last 48 hours;
//   - each one at most every 3 minutes for its first 2 hours, then every 10;
//   - a failed call backs off (6, 12, 24, 48, then 60 minutes);
//   - at most 20 calls a run, one at a time: about 7 a minute at most.
// GET only: polling never creates, cancels or changes a delivery.
export const SLIDER_POLL_BATCH = 20;
export const SLIDER_POLL_WINDOW_HOURS = 48;
// The admin's tracking popup may ask for a fresh read at most this often.
export const SLIDER_REFRESH_COOLDOWN_SECONDS = 60;
// Stored statuses that still need polling: the documented open ones, plus
// 'pending', which the old status mapping wrote for at_dropoff and for
// anything it did not know.
const POLLABLE = [...SLIDER_OPEN_STATUSES, 'pending'];

@Injectable()
export class SliderPollService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly settings: SliderSettingsService,
    private readonly provider: SliderDeliveryProvider,
    private readonly tracking: SliderTrackingService,
  ) {}

  @Cron('*/3 * * * *')
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('slider-poll', 170, async () => {
      await this.runOnce();
    });
  }

  // Split out so a test drives it directly.
  async runOnce(): Promise<{
    polled: number;
    failed: number;
    reconciled: number;
    purged: number;
  }> {
    const out = { polled: 0, failed: 0, reconciled: 0, purged: 0 };
    const marks = POLLABLE.map(() => '?').join(', ');
    const due = await this.db.query<RowDataPacket[]>(
      `SELECT ed.id, o.shopId FROM externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId
        WHERE ed.provider = 'slider' AND ed.sliderOrderNumber IS NOT NULL
          AND ed.status IN (${marks})
          AND COALESCE(ed.dispatchedAt, ed.createdAt) >= NOW(3) - INTERVAL ${SLIDER_POLL_WINDOW_HOURS} HOUR
          AND (ed.nextPollAt IS NULL OR ed.nextPollAt <= NOW(3))
        ORDER BY ed.nextPollAt IS NOT NULL, ed.nextPollAt, ed.id
        LIMIT ${SLIDER_POLL_BATCH}`,
      POLLABLE,
    );
    for (const r of due) {
      const ok = await this.pollOne(r.id as number, r.shopId as number);
      if (ok) out.polled += 1;
      else out.failed += 1;
    }
    out.reconciled = await this.reconcileFinished();
    out.purged = await this.purgeCalls();
    if (out.polled || out.failed || out.reconciled) {
      logger.info('Slider poll run', out);
    }
    return out;
  }

  // A fresh read for one delivery (the tracking popup), at most once a minute
  // per delivery whoever asks; never for a finished delivery. True if Slider
  // was asked.
  async refreshNow(deliveryId: number, shopId: number): Promise<boolean> {
    const marks = POLLABLE.map(() => '?').join(', ');
    const claim = await this.db.execute(
      `UPDATE externaldelivery ed JOIN \`order\` o ON o.id = ed.orderId
          SET ed.lastPolledAt = NOW(3)
        WHERE ed.id = ? AND o.shopId = ? AND ed.provider = 'slider' AND ed.sliderOrderNumber IS NOT NULL
          AND ed.status IN (${marks})
          AND (ed.lastPolledAt IS NULL OR ed.lastPolledAt < NOW(3) - INTERVAL ${SLIDER_REFRESH_COOLDOWN_SECONDS} SECOND)`,
      [deliveryId, shopId, ...POLLABLE],
    );
    if (claim.affectedRows !== 1) return false;
    await this.pollOne(deliveryId, shopId);
    return true;
  }

  private async pollOne(deliveryId: number, shopId: number): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT sliderOrderNumber, pollFailures, COALESCE(dispatchedAt, createdAt) AS sentAt
         FROM externaldelivery WHERE id = ?`,
      [deliveryId],
    );
    const row = rows[0];
    if (!row) return false;
    const credentials = await this.settings.resolveCredentials(shopId);
    if (!credentials) {
      // Slider switched off or not configured for this shop: look again later.
      await this.db.execute(
        `UPDATE externaldelivery SET nextPollAt = NOW(3) + INTERVAL 30 MINUTE WHERE id = ?`,
        [deliveryId],
      );
      return false;
    }
    try {
      const s = await this.provider.getStatus(
        Number(row.sliderOrderNumber),
        credentials,
      );
      await this.tracking.apply(
        {
          deliveryId,
          status: s.status,
          driver: s.driver
            ? {
                name: s.driver.name,
                phoneNumber: s.driver.phoneNumber,
                latitude: s.driver.latitude,
                longitude: s.driver.longitude,
                vehicle: s.driver.vehicle,
              }
            : null,
          trackingUrl: s.trackingUrl,
        },
        'poll',
      );
      const young =
        Date.now() - new Date(row.sentAt as Date).getTime() < 2 * 3600_000;
      const marks = POLLABLE.map(() => '?').join(', ');
      // Still open: next look in 3 (young) or 10 minutes. Finished: apply()
      // already cleared nextPollAt, and this leaves it so.
      await this.db.execute(
        `UPDATE externaldelivery
            SET pollFailures = 0, lastPolledAt = NOW(3),
                nextPollAt = IF(status IN (${marks}), NOW(3) + INTERVAL ? MINUTE, NULL)
          WHERE id = ?`,
        [...POLLABLE, young ? 3 : 10, deliveryId],
      );
      return true;
    } catch (error) {
      const failures = Number(row.pollFailures ?? 0) + 1;
      const wait = Math.min(60, 3 * 2 ** failures);
      await this.db.execute(
        `UPDATE externaldelivery SET pollFailures = ?, lastPolledAt = NOW(3),
                nextPollAt = NOW(3) + INTERVAL ? MINUTE WHERE id = ?`,
        [failures, wait, deliveryId],
      );
      logger.warn('Slider poll failed', {
        shopId,
        deliveryId,
        failures,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  // Finished deliveries whose order-side consequence has not run yet (a
  // crash, or the webhook job failing after the status was stored).
  // Database only: no Slider call.
  private async reconcileFinished(): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM externaldelivery
        WHERE provider = 'slider'
          -- Only a status this code stored (statusChangedAt is new): a delivery
          -- finished before the fix shipped is never acted on after the fact.
          AND statusChangedAt IS NOT NULL
          AND COALESCE(dispatchedAt, createdAt) >= NOW(3) - INTERVAL ${SLIDER_POLL_WINDOW_HOURS} HOUR
          AND ((status = 'delivered' AND (deliveredOutcome IS NULL
                 OR (deliveredOutcome = 'applying' AND deliveredAppliedAt < NOW(3) - INTERVAL 5 MINUTE)))
            OR (status IN ('return_trip_started', 'cancelled') AND failureAlertedAt IS NULL))
        LIMIT ${SLIDER_POLL_BATCH}`,
    );
    for (const r of rows) await this.tracking.reconcile(r.id as number);
    return rows.length;
  }

  private async purgeCalls(): Promise<number> {
    try {
      const res = await this.db.execute(
        `DELETE FROM sliderwebhookcall WHERE receivedAt < NOW(3) - INTERVAL 90 DAY LIMIT 5000`,
      );
      return res.affectedRows;
    } catch {
      return 0;
    }
  }
}
