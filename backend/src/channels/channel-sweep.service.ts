import { OWN_SCREEN_PROVIDERS_SQL } from './marketplace-channels';
import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { SchedulerService } from '../jobs/scheduler.service';
import { JobsService } from '../jobs/jobs.service';
import { createLogger } from '../common/logging/logger';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { ChannelconnectionRow, ChannelorderRow } from '../db/types';
import { ChannelConnectionsService } from './channel-connections.service';
import {
  ChannelIngestionService,
  INBOX_LOCK_STALE_SECONDS,
} from './channel-ingestion.service';
import { ChannelProviderRegistry } from './channel-provider.registry';

const logger = createLogger('ChannelSweep');

// The "still waiting" alert. Udora publishes no acceptance deadline, so its
// orders are alerted after DEFAULT_ACCEPT_WINDOW_MINUTES without claiming a
// deadline passed (docs: seller-docs.flowwow.com, Udora Seller API).
export function staleAlertText(co: {
  provider: string;
  displayId: string | null;
  externalOrderId: string;
  acceptBy: Date | null;
}): string {
  const ref = co.displayId ?? co.externalOrderId;
  if (co.provider === 'udora') {
    return `Udora order ${ref} has been waiting more than ${DEFAULT_ACCEPT_WINDOW_MINUTES} minutes. Open Requital to accept or cancel it.`;
  }
  return `${co.provider} order ${ref} passed its acceptance deadline and is still waiting. Open Requital to accept or reject it.`;
}

export const POLL_INTERVAL_SECONDS = 120;
// Used only when the marketplace gave no deadline of its own.
export const DEFAULT_ACCEPT_WINDOW_MINUTES = 15;
// An accepted marketplace order whose Requital order is still `pending` after
// this long means the confirm step failed after the marketplace accepted.
export const CONFIRM_REPAIR_AFTER_MINUTES = 5;
export const PAYLOAD_RETENTION_DAYS = 30;
const BATCH = 50;
// E2: this many failed polls in a row (about 10 minutes at the 2-minute cadence)
// means the webhook-outage fallback is itself down: tell the merchant once.
export const POLL_FAILURE_ALERT_AFTER = 5;
// F/E5 scheduled-order confirm. ALL THREE NUMBERS ARE UNVERIFIED (Deliveroo does
// not publish the lead time, nor what happens to an accepted scheduled order that
// is never confirmed):
//   alert / auto-confirm this long before the order's confirmBy deadline
export const CONFIRM_LEAD_MINUTES = 30;
//   an order whose deadline passed longer ago than this is left alone
export const CONFIRM_GIVE_UP_HOURS = 24;
//   a claim taken before the provider call is reclaimable after this (also the
//   back-off between failed attempts for the same order)
export const CONFIRM_CLAIM_STALE_SECONDS = 120;
// Provider calls hold the 55 s sweep lock (each may retry with sleeps), so few
// per tick and a wall-clock budget.
const CONFIRM_BATCH = 3;
// Automatic confirm gives up after this many attempts for one order; the single
// alert (job key channelorder:<id>:confirm-alert) then tells the merchant to do it.
export const CONFIRM_MAX_ATTEMPTS = 5;
// Candidate window scanned for alerts, so orders that cannot be alerted never
// starve later ones out of the BATCH.
const ALERT_SCAN = 200;
const CONFIRM_BUDGET_MS = 30_000;

// Everything that makes "accepted orders are never lost" true when a webhook did
// not arrive, arrived and failed, or was processed half-way:
//   replayDue      re-runs inbox rows that are received/failed and due (or whose
//                  processor died holding the lock)
//   pollConnections the polling fallback, for providers that can list open orders
//   staleOrders    asks the marketplace about orders past their deadline, alerts
//                  the merchant once, and repairs accepted-but-unconfirmed orders
//   purgePayloads  drops stored delivery bodies (personal data) after retention
@Injectable()
export class ChannelSweepService {
  constructor(
    private readonly db: DatabaseService,
    private readonly scheduler: SchedulerService,
    private readonly jobs: JobsService,
    private readonly registry: ChannelProviderRegistry,
    private readonly connections: ChannelConnectionsService,
    private readonly ingestion: ChannelIngestionService,
    private readonly notifications: OrderNotificationsService,
    private readonly audit: AuditLogService,
  ) {}

  private readonly polledHandlers = new Map<
    string,
    (conn: ChannelconnectionRow, payload: unknown) => Promise<void>
  >();

  // A provider's own follow-up for a polled order: what its webhook controller
  // does besides receive(). Called for every open order of every poll, also one
  // already ingested, so it must be idempotent.
  registerPolledHandler(
    provider: string,
    handler: (conn: ChannelconnectionRow, payload: unknown) => Promise<void>,
  ): void {
    this.polledHandlers.set(provider, handler);
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.scheduler.runLocked('channel-sweep', 55, async () => {
      await this.runOnce();
    });
  }

  // Split out so a test drives it directly. Each step is isolated: one failing
  // never starves the others.
  async runOnce() {
    const out = {
      replayed: 0,
      polled: 0,
      stale: 0,
      repaired: 0,
      purged: 0,
      scrubbed: 0,
      confirmed: 0,
      confirmAlerted: 0,
    };
    const step = async (name: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (e) {
        logger.error(`channel sweep step ${name} failed`, {
          error: e instanceof Error ? e.message : String(e),
        });
      }
    };
    await step(
      'replay',
      async () => void (out.replayed = await this.replayDue()),
    );
    await step(
      'poll',
      async () => void (out.polled = await this.pollConnections()),
    );
    await step('stale', async () => {
      const r = await this.staleOrders();
      out.stale = r.alerted;
      out.repaired = r.repaired;
    });
    await step('confirmScheduled', async () => {
      const r = await this.confirmScheduled();
      out.confirmed = r.confirmed;
      out.confirmAlerted = r.alerted;
    });
    await step(
      'purge',
      async () => void (out.purged = await this.purgePayloads()),
    );
    await step(
      'scrub',
      async () => void (out.scrubbed = await this.scrubClosedOrders()),
    );
    return out;
  }

  async replayDue(): Promise<number> {
    const now = new Date();
    const staleLock = new Date(now.getTime() - INBOX_LOCK_STALE_SECONDS * 1000);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM channelinboundevent
        WHERE (status IN ('received', 'failed') AND nextAttemptAt <= ?)
           OR (status = 'processing' AND lockedAt < ?)
        ORDER BY nextAttemptAt ASC LIMIT ?`,
      [now, staleLock, BATCH],
    );
    let n = 0;
    for (const r of rows) {
      const outcome = await this.ingestion.processInboxEvent(r.id as number);
      if (outcome !== 'skipped') n += 1;
    }
    return n;
  }

  async pollConnections(): Promise<number> {
    const due = new Date(Date.now() - POLL_INTERVAL_SECONDS * 1000);
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      // Own-screen anchors (Shopify, Udora, noon) are never polled here; left
      // in, their never-set lastSyncAt sorts first and starves the batch.
      `SELECT * FROM channelconnection
        WHERE enabled = 1 AND provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL}
          AND (lastSyncAt IS NULL OR lastSyncAt < ?)
        ORDER BY lastSyncAt ASC LIMIT ?`,
      [due, BATCH],
    );
    let polled = 0;
    for (const conn of rows) {
      const provider = this.registry.find(conn.provider);
      if (!provider?.capabilities.pollOrders || !provider.listOpenOrders)
        continue;
      try {
        const events = await provider.listOpenOrders(
          this.connections.bind(conn),
        );
        for (const e of events) {
          const raw = JSON.stringify(e.payload);
          const written = await this.ingestion.writeInbox(conn, {
            eventId: e.eventId,
            source: 'poll',
            // Not a webhook: authenticated by the credentials of the call itself.
            signatureVerified: false,
            payload: e.payload,
            payloadHash: createHash('sha256').update(raw).digest('hex'),
          });
          if (!written.duplicate)
            await this.ingestion.processInboxEvent(written.inboxId);
          await this.afterPolled(conn, e.payload);
        }
        await this.db.execute(
          `UPDATE channelconnection SET lastSyncAt = ?, lastSyncStatus = 'ok', lastError = NULL, pollFailures = 0 WHERE id = ?`,
          [new Date(), conn.id],
        );
        polled += 1;
      } catch (err) {
        await this.db.execute(
          `UPDATE channelconnection SET lastSyncAt = ?, lastSyncStatus = 'failed', lastError = ?, pollFailures = pollFailures + 1 WHERE id = ?`,
          [
            new Date(),
            this.connections.safeMessage(
              conn,
              err instanceof Error ? err.message : String(err),
            ),
            conn.id,
          ],
        );
        try {
          await this.escalatePollFailure(conn.id);
        } catch (e) {
          // The alert is best effort: it must never abort the polling loop.
          logger.error('poll-failure escalation failed', {
            connectionId: conn.id,
            error: e instanceof Error ? e.message.slice(0, 200) : String(e),
          });
        }
      }
    }
    return polled;
  }

  // One order's follow-up failing never stops the other orders or marks the
  // poll itself as failed (same as the webhook path); the next poll tries again.
  private async afterPolled(
    conn: ChannelconnectionRow,
    payload: unknown,
  ): Promise<void> {
    try {
      await this.polledHandlers.get(conn.provider)?.(conn, payload);
    } catch (err) {
      logger.error('polled order follow-up failed', {
        connectionId: conn.id,
        error: err instanceof Error ? err.name : 'unknown',
      });
    }
  }

  // Alerts exactly once per streak: the failing poll that reaches the threshold
  // sends it (the counter only grows until a good poll resets it). The alert text
  // carries no credential or provider message. Staff see the structured error log.
  private async escalatePollFailure(connectionId: number): Promise<void> {
    const rows = await this.db.query<(ChannelconnectionRow & RowDataPacket)[]>(
      `SELECT * FROM channelconnection WHERE id = ?`,
      [connectionId],
    );
    const conn = rows[0];
    if (!conn || conn.pollFailures !== POLL_FAILURE_ALERT_AFTER) return;
    logger.error('marketplace polling keeps failing', {
      connectionId: conn.id,
      shopId: conn.shopId,
      provider: conn.provider,
      failures: conn.pollFailures,
    });
    const to = await this.notifications.resolveMerchantAlertRecipient(
      conn.shopId,
      conn.outletId,
    );
    // No outlet number: the alert still goes, by email to the owner.
    await this.jobs.enqueue(
      conn.shopId,
      'send_merchant_whatsapp_alert',
      {
        to,
        body: `Requital cannot check ${conn.provider} for missed orders right now. Orders that reach Requital normally are not affected; check the marketplace tablet as well.`,
      },
      `channelconn:${conn.id}:poll-down:${conn.lastSyncAt?.getTime() ?? 0}`,
    );
  }

  // Scheduled orders that were accepted but not yet confirmed.
  //   DEFAULT (autoConfirmScheduled = 0): ONE WhatsApp alert to the merchant as
  //     the confirm deadline approaches (job idempotency key
  //     channelorder:<id>:confirm-alert, so it is sent once however often this
  //     runs); the merchant presses "Confirm scheduled order" on the desk.
  //   OPT-IN (autoConfirmScheduled = 1): this sweep confirms it, because
  //     confirming commits the merchant to prepare the order. If that keeps
  //     failing, the deadline passes and the same single alert goes out.
  // Everything is keyed on confirmedAt IS NULL, never on externalStatus (a late
  // 'accepted' event overwrites externalStatus).
  async confirmScheduled(): Promise<{ confirmed: number; alerted: number }> {
    const now = new Date();
    const horizon = new Date(now.getTime() + CONFIRM_LEAD_MINUTES * 60_000);
    const giveUp = new Date(now.getTime() - CONFIRM_GIVE_UP_HOURS * 3_600_000);
    let alerted = 0;
    let confirmed = 0;

    // Only orders whose shop is not suspended and which are not already alerted.
    // An outlet with no number is alerted too: the alert goes by email to the
    // owner (send-merchant-whatsapp-alert.handler.ts). The scan is wider than
    // the batch.
    const toAlert = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT co.* FROM channelorder co
         JOIN channelconnection c ON c.id = co.connectionId AND c.shopId = co.shopId
         JOIN shop s ON s.id = co.shopId AND s.suspendedAt IS NULL
         JOIN outlet ou ON ou.id = co.outletId AND ou.shopId = co.shopId
        WHERE co.state = 'accepted' AND co.confirmedAt IS NULL AND co.confirmBy IS NOT NULL
          AND co.confirmBy <= ? AND co.confirmBy > ?
          AND (c.autoConfirmScheduled = 0 OR co.confirmBy < ? OR co.confirmAttempts >= ?)
          AND NOT EXISTS (SELECT 1 FROM job j WHERE j.idempotencyKey = CONCAT('channelorder:', co.id, ':confirm-alert'))
        ORDER BY co.confirmBy ASC LIMIT ?`,
      [horizon, giveUp, now, CONFIRM_MAX_ATTEMPTS, ALERT_SCAN],
    );
    for (const co of toAlert) {
      if (alerted >= BATCH) break;
      const to = await this.notifications.resolveMerchantAlertRecipient(
        co.shopId,
        co.outletId,
      );
      // No outlet number: the alert still goes, by email to the owner.
      await this.jobs.enqueue(
        co.shopId,
        'send_merchant_whatsapp_alert',
        {
          to,
          body: `${co.provider} scheduled order ${co.displayId ?? co.externalOrderId} must be confirmed soon. Open Requital and press "Confirm scheduled order", or confirm it on the marketplace tablet.`,
        },
        `channelorder:${co.id}:confirm-alert`,
      );
      alerted += 1;
    }

    // Automatic confirm. Only providers that can confirm (so an order of a
    // provider without the step cannot hold a batch slot forever), not a
    // suspended shop, and at most CONFIRM_MAX_ATTEMPTS tries per order.
    // NOTE: the marketplace_channels flag does NOT stop this (an accepted order
    // is never abandoned because the flag was switched off), same as polling.
    const capable = this.registry.names().filter((n) => {
      const p = this.registry.find(n);
      return !!p?.capabilities.scheduledConfirm && 'confirmScheduledOrder' in p;
    });
    const started = Date.now();
    const due =
      capable.length === 0
        ? []
        : await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
            `SELECT co.* FROM channelorder co
               JOIN channelconnection c ON c.id = co.connectionId AND c.shopId = co.shopId
               JOIN shop s ON s.id = co.shopId AND s.suspendedAt IS NULL
              WHERE co.state = 'accepted' AND co.confirmedAt IS NULL AND co.confirmBy IS NOT NULL
                AND co.confirmBy <= ? AND co.confirmBy > ?
                AND NOT (co.provider = 'deliveroo' AND c.apiSuite <=> 'retail')
                AND co.provider IN (${capable.map(() => '?').join(', ')})
                AND co.confirmAttempts < ?
                AND c.autoConfirmScheduled = 1 AND c.enabled = 1
                AND (co.confirmClaimedAt IS NULL OR co.confirmClaimedAt < ?)
              ORDER BY co.confirmBy ASC LIMIT ?`,
            [
              horizon,
              giveUp,
              ...capable,
              CONFIRM_MAX_ATTEMPTS,
              new Date(now.getTime() - CONFIRM_CLAIM_STALE_SECONDS * 1000),
              CONFIRM_BATCH,
            ],
          );
    for (const co of due) {
      if (Date.now() - started > CONFIRM_BUDGET_MS) break;
      const provider = this.registry.find(co.provider);
      if (!provider?.confirmScheduledOrder) continue;
      // Claim BEFORE the provider call, counting the attempt. A lost claim sends
      // nothing; a claim that is never released (crash, failure) is retried after
      // the stale window, up to CONFIRM_MAX_ATTEMPTS.
      const claim = await this.db.execute(
        `UPDATE channelorder SET confirmClaimedAt = ?, confirmAttempts = confirmAttempts + 1, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state = 'accepted' AND confirmedAt IS NULL
            AND confirmAttempts < ?
            AND (confirmClaimedAt IS NULL OR confirmClaimedAt < ?)`,
        [
          new Date(),
          new Date(),
          co.id,
          co.shopId,
          CONFIRM_MAX_ATTEMPTS,
          new Date(Date.now() - CONFIRM_CLAIM_STALE_SECONDS * 1000),
        ],
      );
      if (claim.affectedRows === 0) continue;
      try {
        const connRow = await this.connections.findById(co.connectionId);
        if (!connRow || connRow.shopId !== co.shopId)
          throw new Error('connection is gone');
        const r = await provider.confirmScheduledOrder(
          this.connections.bind(connRow),
          co.externalOrderId,
        );
        if (!r.ok) throw new Error(r.message ?? 'confirm was refused');
      } catch (e) {
        logger.warn('automatic scheduled confirm failed', {
          channelOrderId: co.id,
          shopId: co.shopId,
          provider: co.provider,
          attempt: co.confirmAttempts + 1,
          error: e instanceof Error ? e.message.slice(0, 200) : String(e),
        });
        // The last attempt: stop retrying, and the alert query above (which now
        // matches confirmAttempts >= max) sends the single escalation next tick.
        continue;
      }
      const done = await this.db.execute(
        `UPDATE channelorder SET confirmedAt = ?, confirmClaimedAt = NULL, updatedAt = ?
          WHERE id = ? AND shopId = ? AND state = 'accepted' AND confirmedAt IS NULL`,
        [new Date(), new Date(), co.id, co.shopId],
      );
      if (done.affectedRows > 0) {
        confirmed += 1;
        await this.audit.log(
          {
            shopId: co.shopId,
            actorUserId: null,
            actorLabel: 'system (automatic confirm)',
          },
          {
            action: 'channel_order.scheduled_confirmed',
            entityType: 'channelorder',
            entityId: co.id,
            after: {
              provider: co.provider,
              externalOrderId: co.externalOrderId,
              automatic: true,
            },
          },
        );
      }
    }
    return { confirmed, alerted };
  }

  async staleOrders(): Promise<{ alerted: number; repaired: number }> {
    const now = new Date();
    const fallback = new Date(
      now.getTime() - DEFAULT_ACCEPT_WINDOW_MINUTES * 60_000,
    );
    const overdue = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT * FROM channelorder
        WHERE state IN ('needs_mapping', 'pending_acceptance') AND staleAlertedAt IS NULL
          AND ((acceptBy IS NOT NULL AND acceptBy < ?) OR (acceptBy IS NULL AND receivedAt < ?))
        ORDER BY receivedAt ASC LIMIT ?`,
      [now, fallback, BATCH],
    );
    let alerted = 0;
    for (const co of overdue) {
      if (await this.reconcileOne(co)) continue;
      // Claim and enqueue in ONE transaction: a failed enqueue rolls the claim
      // back (the next tick tries again), and a lost claim sends nothing.
      const to = await this.notifications.resolveMerchantAlertRecipient(
        co.shopId,
        co.outletId,
      );
      const sent = await this.db.transaction(async (tx) => {
        const [claim] = await tx.query(
          `UPDATE channelorder SET staleAlertedAt = ?, updatedAt = ?
            WHERE id = ? AND shopId = ? AND staleAlertedAt IS NULL AND state IN ('needs_mapping', 'pending_acceptance')`,
          [now, now, co.id, co.shopId],
        );
        if ((claim as { affectedRows: number }).affectedRows === 0)
          return false;
        // No outlet number: the alert still goes, by email to the owner.
        {
          await this.jobs.enqueue(
            co.shopId,
            'send_merchant_whatsapp_alert',
            {
              to,
              body: staleAlertText(co),
            },
            `channelorder:${co.id}:stale-alert`,
            { tx },
          );
        }
        return true;
      });
      if (sent) alerted += 1;
    }

    const stuck = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT co.* FROM channelorder co JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId
        WHERE co.state = 'accepted' AND o.status = 'pending' AND co.updatedAt < ?
        LIMIT ?`,
      [new Date(now.getTime() - CONFIRM_REPAIR_AFTER_MINUTES * 60_000), BATCH],
    );
    let repaired = 0;
    for (const co of stuck) {
      await this.ingestion.confirmOrder(co);
      repaired += 1;
    }

    // Mirror of the confirm repair: a link the marketplace closed whose order is
    // still live (the cancel failed after the state moved) is finished here.
    const live = await this.db.query<(ChannelorderRow & RowDataPacket)[]>(
      `SELECT co.* FROM channelorder co JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId
        WHERE co.state IN ('rejected', 'cancelled_upstream', 'cleared_late')
          AND o.status IN ('pending', 'confirmed', 'preparing', 'out_for_delivery')
          AND co.updatedAt < ?
        LIMIT ?`,
      [new Date(now.getTime() - 60_000), BATCH],
    );
    for (const co of live) {
      try {
        await this.ingestion.cancelOrderOfClosedLink(co.id, co.shopId);
        repaired += 1;
      } catch (e) {
        logger.warn('cancel repair failed', {
          channelOrderId: co.id,
          error: e instanceof Error ? e.message.slice(0, 200) : String(e),
        });
      }
    }
    return { alerted, repaired };
  }

  // True = the marketplace's answer settled the order (no alert needed). One still
  // waiting for item mappings is NOT settled by the marketplace having accepted
  // it: the merchant still has to map it.
  async reconcileOne(co: ChannelorderRow): Promise<boolean> {
    const answer = await this.askMarketplace(co);
    return (
      answer === 'closed' ||
      (answer === 'accepted' && co.state !== 'needs_mapping')
    );
  }

  // Asks the marketplace what became of an overdue order and records an answer
  // that settles it. `waiting` = it has no decision (or no longer knows the order),
  // `unknown` = it could not be asked.
  async askMarketplace(
    co: ChannelorderRow,
  ): Promise<'accepted' | 'closed' | 'waiting' | 'unknown'> {
    const provider = this.registry.find(co.provider);
    if (!provider?.capabilities.fetchOrderStatus || !provider.fetchOrderStatus)
      return 'unknown';
    const connRow = await this.connections.findById(co.connectionId);
    if (!connRow || connRow.shopId !== co.shopId) return 'unknown';
    try {
      const s = await provider.fetchOrderStatus(
        this.connections.bind(connRow),
        co.externalOrderId,
      );
      if (!s) return 'waiting';
      if (s.status === 'rejected' || s.status === 'cancelled') {
        await this.ingestion.closeUpstream(
          co,
          s.status === 'rejected' ? 'rejected' : 'cancelled_upstream',
          s.externalStatus,
        );
        return 'closed';
      }
      if (s.status === 'placed' || s.status === 'other') return 'waiting';
      // Accepted, or already past it (ready, dispatched, delivered).
      await this.ingestion.markAcceptedExternally(co, s.externalStatus);
      return 'accepted';
    } catch (e) {
      logger.warn('fetchOrderStatus failed', {
        channelOrderId: co.id,
        error: e instanceof Error ? e.message.slice(0, 200) : String(e),
      });
    }
    return 'unknown';
  }

  // Stored delivery bodies hold customer details. Processed ones go after the
  // retention period; failed and dead ones too (they are replayable only inside
  // the same window), measured from when they arrived.
  async purgePayloads(): Promise<number> {
    const cutoff = new Date(Date.now() - PAYLOAD_RETENTION_DAYS * 86_400_000);
    const res = await this.db.execute(
      `UPDATE channelinboundevent SET payload = NULL, payloadPurgedAt = ?
        WHERE payloadPurgedAt IS NULL AND payload IS NOT NULL
          AND ((status = 'processed' AND processedAt < ?)
               OR (status IN ('failed', 'dead') AND receivedAt < ?))`,
      [new Date(), cutoff, cutoff],
    );
    return res.affectedRows;
  }

  // Retention for the order itself: once a marketplace order has been delivered
  // or cancelled for PAYLOAD_RETENTION_DAYS, the customer's name, phone,
  // address and notes are blanked. The order, its lines and totals stay (they
  // are the merchant's sales record). Idempotent: an already blanked order does
  // not match. "Closed at" is the last status change in the audit log (an order
  // cannot move after delivered/cancelled), falling back to its creation.
  async scrubClosedOrders(): Promise<number> {
    const cutoff = new Date(Date.now() - PAYLOAD_RETENTION_DAYS * 86_400_000);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT o.id, o.shopId FROM \`order\` o
        WHERE EXISTS (SELECT 1 FROM channelorder co WHERE co.orderId = o.id AND co.shopId = o.shopId AND co.provider NOT IN ${OWN_SCREEN_PROVIDERS_SQL})
          AND o.status IN ('delivered', 'cancelled')
          AND (o.customerName <> '' OR o.customerPhone <> '' OR o.customerAddress <> ''
               OR o.deliveryNotes IS NOT NULL OR o.receiverMessage IS NOT NULL)
          AND COALESCE((SELECT MAX(a.createdAt) FROM auditlog a
                         WHERE a.shopId = o.shopId AND a.entityType = 'order'
                           AND a.entityId = o.id AND a.action = 'order.status_changed'),
                       o.createdAt) < ?
        LIMIT ?`,
      [cutoff, BATCH],
    );
    for (const r of rows) {
      await this.db.transaction(async (c) => {
        await c.query(
          `UPDATE \`order\` SET customerName = '', customerPhone = '', customerAddress = '',
                  deliveryNotes = NULL, receiverMessage = NULL
            WHERE id = ? AND shopId = ?`,
          [r.id, r.shopId],
        );
        await c.query(`UPDATE orderitem SET note = NULL WHERE orderId = ?`, [
          r.id,
        ]);
      });
    }
    return rows.length;
  }
}
