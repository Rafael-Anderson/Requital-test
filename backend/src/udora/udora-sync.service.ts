import { createHash } from 'crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { SchedulerService } from '../jobs/scheduler.service';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import {
  UdoraApiClient,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import { isUdoraCancelledStatus } from './udora-order-mapper';
import { UdoraStoreService } from './udora-store.service';
import type { UdoraInboxPayload } from './udora-webhooks.service';

const logger = createLogger('UdoraSync');

export const UDORA_POLL_INTERVAL_MS = 5 * 60_000;
const REJECTED_RETRY_MS = 30 * 60_000;
const PAGE_LIMIT = 100;
const MAX_PAGES = 3;

function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// The polling fallback, so a missed webhook never loses an order. Every
// UDORA_POLL_INTERVAL_MS per connected shop it lists the orders Udora created
// yesterday, today and tomorrow (UTC; Udora's own day boundary is not documented,
// so the window is wide) and feeds every order it has not imported, and every
// imported order whose Udora status moved, through the SAME inbox and applier as
// the webhook (idempotent: one Udora order is one channelorder link, UNIQUE
// connectionId + externalOrderId). A 429 pushes the next poll back by
// Retry-After; a refused token is marked and alerted once per 24h.
@Injectable()
export class UdoraSyncService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly ingestion: ChannelIngestionService,
    private readonly api: UdoraApiClient,
    private readonly stores: UdoraStoreService,
  ) {}

  @Interval(60_000)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('udora-sync', 55, async () => {
      await this.runDue();
    });
  }

  async runDue(): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT shopId FROM udorastore
        WHERE status = 'connected' AND (nextPollAt IS NULL OR nextPollAt <= ?)
        ORDER BY nextPollAt ASC LIMIT 20`,
      [new Date()],
    );
    let n = 0;
    for (const r of rows) {
      try {
        await this.pollOne(r.shopId as number);
        n += 1;
      } catch (e) {
        logger.warn('udora poll failed', {
          shopId: r.shopId as number,
          error: e instanceof Error ? e.message.slice(0, 200) : String(e),
        });
      }
    }
    return n;
  }

  // "Sync now" calls this too (a throttled shop still waits out Retry-After).
  async pollOne(
    shopId: number,
    opts: { manual?: boolean } = {},
  ): Promise<{ queued: number; message: string }> {
    const loaded = await this.stores.load(shopId);
    if (!loaded) {
      if (opts.manual) throw new NotFoundException('Udora is not connected');
      return { queued: 0, message: 'not connected' };
    }
    const { store, conn, token } = loaded;
    if (
      opts.manual &&
      store.nextPollAt &&
      store.nextPollAt > new Date() &&
      store.lastError === 'Udora is limiting requests'
    ) {
      return {
        queued: 0,
        message: 'Udora is limiting requests. Try again in a minute.',
      };
    }
    const now = Date.now();
    const days = [
      new Date(now - 86_400_000),
      new Date(now),
      new Date(now + 86_400_000),
    ].map(dateKey);
    const known = new Map<string, number | null>();
    const links = await this.db.query<RowDataPacket[]>(
      `SELECT co.externalOrderId, ui.udoraStatus FROM channelorder co
         LEFT JOIN udoraorderinfo ui ON ui.channelOrderId = co.id
        WHERE co.connectionId = ? AND co.shopId = ? AND co.provider = 'udora'
          AND co.receivedAt > ?`,
      [conn.id, shopId, new Date(now - 4 * 86_400_000)],
    );
    for (const l of links)
      known.set(
        l.externalOrderId as string,
        (l.udoraStatus as number | null) ?? null,
      );
    let queued = 0;
    try {
      for (const day of days) {
        for (let page = 0; page < MAX_PAGES; page++) {
          const r = await this.api.listOrders(
            token,
            store.udoraShopId as number,
            { createdDate: day, page, limit: PAGE_LIMIT },
          );
          for (const it of r.items as Record<string, unknown>[]) {
            const id =
              typeof it.id === 'number' && Number.isInteger(it.id) && it.id > 0
                ? it.id
                : null;
            const status = typeof it.status === 'number' ? it.status : null;
            if (id === null || status === null) continue;
            const key = String(id);
            const seen = known.has(key);
            if (!seen && isUdoraCancelledStatus(status)) continue;
            if (seen && known.get(key) === status) continue;
            const payload: UdoraInboxPayload = { event: 'poll', orderId: id };
            const w = await this.ingestion.writeInbox(conn, {
              // One row per (order, observed status): a status we already
              // handled is not fed again.
              eventId: `poll:${id}:s${status}`,
              source: 'poll',
              signatureVerified: true,
              payload,
              payloadHash: createHash('sha256')
                .update(`poll:${id}:s${status}`)
                .digest('hex'),
              eventType: 'poll',
            });
            if (w.duplicate) continue;
            await this.ingestion.processInboxEvent(w.inboxId);
            queued += 1;
          }
          if (r.items.length < PAGE_LIMIT) break;
        }
      }
    } catch (e) {
      if (e instanceof UdoraThrottledError) {
        await this.db.execute(
          `UPDATE udorastore SET nextPollAt = ?, lastError = 'Udora is limiting requests', updatedAt = ? WHERE id = ?`,
          [new Date(Date.now() + e.retryAfterMs), new Date(), store.id],
        );
        return {
          queued,
          message: 'Udora is limiting requests. Try again in a minute.',
        };
      }
      if (e instanceof UdoraUnauthorizedError) {
        await this.stores.markRejected(shopId, { alert: true });
        await this.db.execute(
          `UPDATE udorastore SET nextPollAt = ?, lastError = 'Udora refused the saved API token', updatedAt = ? WHERE id = ?`,
          [new Date(Date.now() + REJECTED_RETRY_MS), new Date(), store.id],
        );
        return { queued, message: 'Udora refused the saved API token.' };
      }
      await this.db.execute(
        `UPDATE udorastore SET nextPollAt = ?, pollFailures = pollFailures + 1, lastError = 'Could not reach Udora', updatedAt = ? WHERE id = ?`,
        [new Date(Date.now() + UDORA_POLL_INTERVAL_MS), new Date(), store.id],
      );
      return { queued, message: 'Could not reach Udora.' };
    }
    await this.stores.markAccepted(shopId);
    await this.db.execute(
      `UPDATE udorastore SET lastSyncAt = ?, nextPollAt = ?, pollFailures = 0, lastError = NULL, updatedAt = ? WHERE id = ?`,
      [
        new Date(),
        new Date(Date.now() + UDORA_POLL_INTERVAL_MS),
        new Date(),
        store.id,
      ],
    );
    return {
      queued,
      message:
        queued > 0
          ? `Checked Udora: ${queued} order update(s).`
          : 'Checked Udora: nothing new.',
    };
  }
}
