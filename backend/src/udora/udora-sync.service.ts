import { createHash } from 'crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { SchedulerService } from '../jobs/scheduler.service';
import { ChannelIngestionService } from '../channels/channel-ingestion.service';
import type { UdorashoplinkRow } from '../db/types';
import {
  UdoraApiClient,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';
import { isUdoraCancelledStatus } from './udora-order-mapper';
import {
  diagnoseUdoraError,
  type UdoraPollDiagnosis,
} from './udora-diagnostics';
import {
  UdoraConnectionsService,
  UdoraPausedError,
  type UdoraLinkContext,
} from './udora-connections.service';
import {
  UdoraWebhooksService,
  type UdoraInboxPayload,
} from './udora-webhooks.service';

const logger = createLogger('UdoraSync');

export const UDORA_POLL_INTERVAL_MS = 5 * 60_000;
const PAUSED_RETRY_MS = 30 * 60_000;
const PAGE_LIMIT = 100;
const MAX_PAGES = 3;
// Open orders re-read with /orders/view per poll of one linked shop (A1, A2).
export const UDORA_SWEEP_PER_POLL = 8;
// An order re-read less than this ago is not re-read again by the sweep.
const SWEEP_MIN_AGE_MS = 4 * 60_000;
const LINKS_PER_TICK = 20;

function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const isGateError = (e: unknown) =>
  e instanceof UdoraThrottledError ||
  e instanceof UdoraPausedError ||
  e instanceof UdoraUnauthorizedError;

// The polling side, per LINKED Udora shop, every UDORA_POLL_INTERVAL_MS:
//  1. /orders/list for the orders Udora created yesterday, today and tomorrow
//     (UTC; Udora's own day boundary is not documented, so the window is wide):
//     every order not imported yet, and every imported order whose Udora status
//     moved, goes through the SAME inbox and applier as a webhook (idempotent:
//     one Udora order is one link; one inbox row per order and observed status).
//  2. The open-order sweep: up to UDORA_SWEEP_PER_POLL imported orders that are
//     not finished yet, least recently checked first, are re-read with
//     /orders/view. Udora sends webhooks only for paid / cancelled / finished,
//     so this is how Requital learns that the merchant accepted or handed over
//     an order in Udora itself (the order follows: A1), and how the phones Udora
//     withholds while an order is New arrive once it is accepted (A2).
// Every call goes through the connection's gate (rejected token = nothing is
// sent; 429 = wait Retry-After; half of Udora's per-method budget). Per linked
// shop and 5 minutes that is at most 9 list calls (3 days x 3 pages, normally
// 3) and the views of new / changed orders plus 8 sweep views.
@Injectable()
export class UdoraSyncService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly ingestion: ChannelIngestionService,
    private readonly api: UdoraApiClient,
    private readonly connections: UdoraConnectionsService,
    private readonly webhooks: UdoraWebhooksService,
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
      `SELECT l.id, l.shopId FROM udorashoplink l JOIN udoraconnection c ON c.id = l.udoraConnectionId AND c.status = 'active'
        WHERE l.status = 'linked' AND (l.nextPollAt IS NULL OR l.nextPollAt <= ?)
        ORDER BY l.nextPollAt ASC LIMIT ${LINKS_PER_TICK}`,
      [new Date()],
    );
    let n = 0;
    for (const r of rows) {
      try {
        await this.pollLink(r.shopId as number, r.id as number);
        n += 1;
      } catch (e) {
        logger.warn('udora poll failed', {
          linkId: r.id as number,
          error: e instanceof Error ? e.message.slice(0, 200) : String(e),
        });
      }
    }
    return n;
  }

  private async contextOf(
    shopId: number,
    linkId: number,
  ): Promise<UdoraLinkContext | null> {
    const rows = await this.db.query<(UdorashoplinkRow & RowDataPacket)[]>(
      `SELECT * FROM udorashoplink WHERE id = ? AND shopId = ? AND status = 'linked'`,
      [linkId, shopId],
    );
    if (!rows[0]) return null;
    return this.connections.linkContext(shopId, rows[0].udoraShopId);
  }

  // Records one poll: lastAttemptAt always; on success lastSyncAt and the
  // outcome (ok, or ok_not_found when Udora answered 404 for a day with no
  // orders); on failure the diagnosis (outcome, HTTP status, call, Udora's
  // text) and the card line. Never a token or customer data.
  private async setLink(
    linkId: number,
    nextPollInMs: number,
    result:
      | { ok: true; notFound: { path: string; detail: string | null } | null }
      | { ok: false; diagnosis: UdoraPollDiagnosis },
  ) {
    const now = new Date();
    const next = new Date(Date.now() + nextPollInMs);
    if (result.ok) {
      const nf = result.notFound;
      // A parked-order message ("Udora order N is in ...") stays until that
      // order imports; any other last problem is cleared by a good poll.
      await this.db.execute(
        `UPDATE udorashoplink SET lastSyncAt = ?, lastAttemptAt = ?, nextPollAt = ?, pollFailures = 0,
                lastError = IF(lastError LIKE 'Udora order %', lastError, NULL),
                lastOutcome = ?, lastHttpStatus = ?, lastCallPath = ?, lastErrorDetail = ?, updatedAt = ? WHERE id = ?`,
        [
          now,
          now,
          next,
          nf ? 'ok_not_found' : 'ok',
          nf ? 404 : null,
          nf ? nf.path : null,
          nf ? nf.detail : null,
          now,
          linkId,
        ],
      );
      // A good poll on any shop under the connection proves the token and the
      // network work: the connection-level problem line is stale from then on
      // (it was "Could not reach Udora", copied from the legacy row, for days
      // after every shop was syncing). Only cleared, never set, here.
      await this.db.execute(
        `UPDATE udoraconnection c JOIN udorashoplink l ON l.udoraConnectionId = c.id
            SET c.lastError = NULL, c.updatedAt = ?
          WHERE l.id = ? AND c.lastError IS NOT NULL`,
        [now, linkId],
      );
      return;
    }
    const d = result.diagnosis;
    await this.db.execute(
      `UPDATE udorashoplink SET lastAttemptAt = ?, nextPollAt = ?, pollFailures = pollFailures + 1, lastError = ?,
              lastOutcome = ?, lastHttpStatus = ?, lastCallPath = ?, lastErrorDetail = ?, updatedAt = ? WHERE id = ?`,
      [
        now,
        next,
        d.message.slice(0, 255),
        d.outcome,
        d.httpStatus,
        d.callPath,
        d.detail,
        now,
        linkId,
      ],
    );
  }

  // "Sync now" calls this too (a throttled or paused connection still waits).
  async pollLink(
    shopId: number,
    linkId: number,
    opts: { manual?: boolean } = {},
  ): Promise<{ queued: number; refreshed: number; message: string }> {
    const lctx = await this.contextOf(shopId, linkId);
    if (!lctx) {
      if (opts.manual)
        throw new NotFoundException('This Udora shop is not linked');
      return { queued: 0, refreshed: 0, message: 'not linked' };
    }
    const { connection, link, anchor } = lctx;
    let queued = 0;
    let refreshed = 0;
    let notFound: { path: string; detail: string | null } | null = null;
    try {
      const now = Date.now();
      const days = [
        new Date(now - 86_400_000),
        new Date(now),
        new Date(now + 86_400_000),
      ].map(dateKey);
      const known = new Map<string, number | null>();
      const links = await this.db.query<RowDataPacket[]>(
        `SELECT co.externalOrderId, ui.udoraStatus FROM channelorder co
           JOIN udoraorderinfo ui ON ui.channelOrderId = co.id AND ui.udoraShopId = ?
          WHERE co.connectionId = ? AND co.shopId = ? AND co.provider = 'udora'
            AND co.receivedAt > ?`,
        [link.udoraShopId, anchor.id, shopId, new Date(now - 4 * 86_400_000)],
      );
      for (const l of links)
        known.set(
          l.externalOrderId as string,
          (l.udoraStatus as number | null) ?? null,
        );
      for (const day of days) {
        for (let page = 0; page < MAX_PAGES; page++) {
          const r = await this.connections.call(
            connection.id,
            'orders/list',
            (t) =>
              this.api.listOrders(t, link.udoraShopId, {
                createdDate: day,
                page,
                limit: PAGE_LIMIT,
              }),
          );
          if (r.notFound !== undefined && !notFound)
            notFound = { path: 'orders/list', detail: r.notFound ?? null };
          for (const it of r.items as Record<string, unknown>[]) {
            const id =
              typeof it.id === 'number' && Number.isInteger(it.id) && it.id > 0
                ? it.id
                : null;
            const status = typeof it.status === 'number' ? it.status : null;
            if (id === null || status === null) continue;
            // An order of another shop of the holding is not this link's.
            if (typeof it.shopId === 'number' && it.shopId !== link.udoraShopId)
              continue;
            const key = String(id);
            const seen = known.has(key);
            if (!seen && isUdoraCancelledStatus(status)) continue;
            if (seen && known.get(key) === status) continue;
            const payload: UdoraInboxPayload = {
              event: 'poll',
              orderId: id,
              udoraShopId: link.udoraShopId,
            };
            const w = await this.ingestion.writeInbox(anchor, {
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
      refreshed = await this.sweepOpen(lctx);
    } catch (e) {
      const diagnosis = diagnoseUdoraError(e);
      if (diagnosis.outcome === 'internal_error') {
        // Ours, not Udora's: the log line is the only place the stack goes.
        logger.warn('udora poll internal error', {
          shopId,
          linkId: link.id,
          error: diagnosis.detail ?? '',
        });
      }
      if (e instanceof UdoraThrottledError) {
        await this.setLink(link.id, Math.max(e.retryAfterMs, 60_000), {
          ok: false,
          diagnosis,
        });
        return {
          queued,
          refreshed,
          message: `${diagnosis.message}.`,
        };
      }
      if (
        e instanceof UdoraPausedError ||
        e instanceof UdoraUnauthorizedError
      ) {
        await this.setLink(link.id, PAUSED_RETRY_MS, { ok: false, diagnosis });
        return {
          queued,
          refreshed,
          message:
            'Udora refused the saved API token. Requital stopped calling Udora until it is replaced or Test connection succeeds.',
        };
      }
      await this.setLink(link.id, UDORA_POLL_INTERVAL_MS, {
        ok: false,
        diagnosis,
      });
      return { queued, refreshed, message: `${diagnosis.message}.` };
    }
    await this.setLink(link.id, UDORA_POLL_INTERVAL_MS, { ok: true, notFound });
    return {
      queued,
      refreshed,
      message:
        queued + refreshed > 0
          ? `Checked Udora: ${queued + refreshed} order update(s).`
          : 'Checked Udora: nothing new.',
    };
  }

  // Re-reads the least recently checked open orders of this linked shop. A
  // throttled or refused call ends the sweep (and the poll) at once.
  async sweepOpen(lctx: UdoraLinkContext): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ui.udoraOrderId FROM udoraorderinfo ui
         JOIN \`order\` o ON o.id = ui.orderId AND o.shopId = ui.shopId
        WHERE ui.shopId = ? AND ui.udoraShopId = ?
          AND o.status NOT IN ('cancelled', 'delivered')
          AND (ui.udoraStatus IS NULL OR ui.udoraStatus NOT IN (3, 6, 9))
          AND (ui.lastCheckedAt IS NULL OR ui.lastCheckedAt < ?)
        ORDER BY ui.lastCheckedAt IS NULL DESC, ui.lastCheckedAt ASC, ui.channelOrderId ASC
        LIMIT ${UDORA_SWEEP_PER_POLL}`,
      [
        lctx.anchor.shopId,
        lctx.link.udoraShopId,
        new Date(Date.now() - SWEEP_MIN_AGE_MS),
      ],
    );
    let n = 0;
    for (const r of rows) {
      const id = Number(r.udoraOrderId);
      try {
        await this.webhooks.refreshFromUdora(lctx, id);
        n += 1;
      } catch (e) {
        if (isGateError(e)) throw e;
        // One unreadable order must not block the others: mark it checked.
        await this.db.execute(
          `UPDATE udoraorderinfo SET lastCheckedAt = ? WHERE shopId = ? AND udoraShopId = ? AND udoraOrderId = ?`,
          [new Date(), lctx.anchor.shopId, lctx.link.udoraShopId, id],
        );
        logger.warn('udora open-order refresh failed', {
          shopId: lctx.anchor.shopId,
          udoraOrderId: id,
          error: e instanceof Error ? e.message.slice(0, 160) : 'error',
        });
      }
    }
    return n;
  }
}
