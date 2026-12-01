import { Injectable, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { createLogger } from '../common/logging/logger';
import { StorageService } from '../storage/storage.service';
import type { UdorawritebackRow } from '../db/types';
import {
  UdoraApiClient,
  UdoraApiError,
  UdoraThrottledError,
  UdoraUnauthorizedError,
  type UdoraRefuseReason,
} from './udora-api.client';
import {
  UdoraConnectionsService,
  UdoraPausedError,
} from './udora-connections.service';
import {
  statusAfter,
  writebackGate,
  type UdoraWritebackKind,
} from './udora-writeback-gate';
import { UdoraWebhooksService } from './udora-webhooks.service';

const logger = createLogger('UdoraWriteback');

export const UDORA_WRITEBACK_MAX_ATTEMPTS = 6;
const BACKOFF_S = [10, 30, 120, 600, 1800];
const LOCK_STALE_MS = 5 * 60_000;
// An earlier write-back for the same order still pending: wait this long.
const ORDERING_WAIT_MS = 15_000;

class PermanentWritebackError extends Error {}

// Runs the write-backs queued by OrdersService / the photo route after the
// Requital change committed. Per order they run in the order they were queued
// (accept before courierLeft before finish). Before sending, the order's last
// known Udora status must allow the step (writebackGate, A6): a step Udora
// already has is marked synced without a call; a step it cannot take is failed
// without a call. Every call goes through the connection's gate (a refused token
// stops everything; 429 waits Retry-After). A 4xx answer other than 401/403/429
// is Udora refusing the transition and is final at once. After the last attempt
// the row is `failed`: the order shows "Not synced to Udora" with a Retry
// button. Nothing here ever changes the Requital order.
@Injectable()
export class UdoraWritebackService {
  constructor(
    private readonly db: DatabaseService,
    private readonly api: UdoraApiClient,
    private readonly connections: UdoraConnectionsService,
    private readonly storage: StorageService,
    private readonly webhooks: UdoraWebhooksService,
  ) {}

  @Interval(10_000)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.runDue();
  }

  async runDue(): Promise<number> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM udorawriteback
        WHERE status = 'pending' AND nextAttemptAt <= ? AND (lockedAt IS NULL OR lockedAt < ?)
        ORDER BY id ASC LIMIT 20`,
      [new Date(), new Date(Date.now() - LOCK_STALE_MS)],
    );
    let n = 0;
    for (const r of rows) {
      if ((await this.process(r.id as number)) !== 'skipped') n += 1;
    }
    return n;
  }

  async process(
    id: number,
  ): Promise<'synced' | 'retry' | 'failed' | 'skipped'> {
    const now = new Date();
    const claim = await this.db.execute(
      `UPDATE udorawriteback SET lockedAt = ?, attempts = attempts + 1, updatedAt = ?
        WHERE id = ? AND status = 'pending' AND (lockedAt IS NULL OR lockedAt < ?)`,
      [now, now, id, new Date(now.getTime() - LOCK_STALE_MS)],
    );
    if (claim.affectedRows === 0) return 'skipped';
    const rows = await this.db.query<(UdorawritebackRow & RowDataPacket)[]>(
      `SELECT * FROM udorawriteback WHERE id = ?`,
      [id],
    );
    const wb = rows[0];
    // An earlier step for this order has not reached Udora yet: wait for it
    // (this attempt does not count).
    const earlier = await this.db.query<RowDataPacket[]>(
      `SELECT 1 FROM udorawriteback WHERE orderId = ? AND shopId = ? AND id < ? AND status = 'pending' LIMIT 1`,
      [wb.orderId, wb.shopId, wb.id],
    );
    if (earlier.length > 0) {
      await this.db.execute(
        `UPDATE udorawriteback SET lockedAt = NULL, attempts = attempts - 1, nextAttemptAt = ?, updatedAt = ? WHERE id = ?`,
        [new Date(Date.now() + ORDERING_WAIT_MS), new Date(), id],
      );
      return 'skipped';
    }
    let syncedNote: string | null = null;
    let afterAccept: (() => Promise<unknown>) | null = null;
    try {
      const lctx = await this.connections.linkContextForOrder(
        wb.shopId,
        wb.orderId,
      );
      if (!lctx)
        throw new PermanentWritebackError(
          'This Udora shop is not linked any more',
        );
      if (!lctx.link.writeBackEnabled) {
        throw new PermanentWritebackError('Write-back to Udora is turned off');
      }
      const info = await this.db.query<RowDataPacket[]>(
        `SELECT udoraStatus FROM udoraorderinfo WHERE orderId = ? AND shopId = ?`,
        [wb.orderId, wb.shopId],
      );
      const kind = wb.kind as UdoraWritebackKind;
      const gate = writebackGate(
        kind,
        (info[0]?.udoraStatus as number | null) ?? null,
      );
      if (gate.action === 'fail')
        throw new PermanentWritebackError(gate.reason);
      const udoraOrderId = lctx.udoraOrderId;
      const udoraShopId = lctx.link.udoraShopId;
      const opts = (wb.options ?? {}) as Record<string, unknown>;
      if (gate.action === 'done') {
        syncedNote = gate.reason;
      } else {
        try {
          await this.connections.call(
            lctx.connection.id,
            `orders/${kind}`,
            async (token) => {
              switch (kind) {
                case 'accept':
                  return this.api.accept(token, udoraOrderId);
                case 'refuse':
                  return this.api.refuse(
                    token,
                    udoraOrderId,
                    Number(opts.reason) as UdoraRefuseReason,
                    typeof opts.reasonText === 'string'
                      ? opts.reasonText
                      : null,
                    typeof opts.commentClient === 'string'
                      ? opts.commentClient
                      : null,
                  );
                case 'courier_left':
                  return this.api.courierLeft(token, udoraOrderId);
                case 'pack':
                  return this.api.pack(token, udoraOrderId);
                case 'finish':
                  return this.api.finish(token, udoraOrderId);
                case 'photo_before':
                case 'photo_after': {
                  const key = typeof opts.key === 'string' ? opts.key : null;
                  if (!key)
                    throw new PermanentWritebackError('no photo to send');
                  const bytes = await this.storage.readProof(wb.shopId, key);
                  return this.api.uploadPhoto(
                    token,
                    udoraShopId,
                    udoraOrderId,
                    kind === 'photo_before' ? 0 : 1,
                    { bytes, mime: 'image/jpeg' },
                  );
                }
                default:
                  throw new PermanentWritebackError('unknown write-back');
              }
            },
          );
        } catch (e) {
          if (e instanceof UdoraApiError && e.status >= 400 && e.status < 500) {
            throw new PermanentWritebackError(e.message);
          }
          throw e;
        }
        const next = statusAfter(kind);
        if (next !== null) {
          await this.db.execute(
            `UPDATE udoraorderinfo SET udoraStatus = ? WHERE orderId = ? AND shopId = ?`,
            [next, wb.orderId, wb.shopId],
          );
        }
        // A2: once accepted, Udora sends the phones: read the order again.
        if (kind === 'accept') {
          afterAccept = () =>
            this.webhooks.refreshFromUdora(lctx, udoraOrderId);
        }
      }
      await this.db.execute(
        `UPDATE udorawriteback SET status = 'synced', syncedAt = ?, lastError = ?, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
        [new Date(), syncedNote, new Date(), id],
      );
      if (afterAccept) {
        await afterAccept().catch((e: unknown) =>
          logger.warn('udora refresh after accept failed', {
            orderId: wb.orderId,
            error: e instanceof Error ? e.message.slice(0, 160) : 'error',
          }),
        );
      }
      // A photo staff uploaded only to send to Udora is not kept once Udora has it.
      if (opts.deleteAfterSync === true && typeof opts.key === 'string') {
        await this.storage
          .deleteProof(wb.shopId, opts.key)
          .catch(() => undefined);
      }
      return 'synced';
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(
        0,
        500,
      );
      const permanent =
        e instanceof PermanentWritebackError ||
        wb.attempts >= UDORA_WRITEBACK_MAX_ATTEMPTS;
      // A refused token does not burn attempts: the step waits (half an hour)
      // until the token is replaced or Test connection succeeds.
      if (
        e instanceof UdoraPausedError ||
        e instanceof UdoraUnauthorizedError
      ) {
        await this.db.execute(
          `UPDATE udorawriteback SET attempts = GREATEST(attempts - 1, 0), lastError = ?, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
          [
            'Udora refused the saved API token',
            new Date(Date.now() + 30 * 60_000),
            new Date(),
            id,
          ],
        );
        return 'retry';
      }
      if (e instanceof UdoraThrottledError) {
        // Udora (or our own share of its budget) asked to wait: not an attempt.
        await this.db.execute(
          `UPDATE udorawriteback SET attempts = GREATEST(attempts - 1, 0), lastError = ?, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
          [
            'Udora is limiting requests',
            new Date(Date.now() + Math.max(e.retryAfterMs, 1000)),
            new Date(),
            id,
          ],
        );
        return 'retry';
      }
      const wait =
        e instanceof UdoraThrottledError
          ? e.retryAfterMs
          : (BACKOFF_S[Math.min(wb.attempts - 1, BACKOFF_S.length - 1)] ??
              1800) * 1000;
      await this.db.execute(
        `UPDATE udorawriteback SET status = ?, lastError = ?, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
        [
          permanent ? 'failed' : 'pending',
          message,
          new Date(Date.now() + wait),
          new Date(),
          id,
        ],
      );
      if (permanent)
        logger.warn('udora write-back failed', {
          shopId: wb.shopId,
          orderId: wb.orderId,
          kind: wb.kind,
        });
      return permanent ? 'failed' : 'retry';
    }
  }

  // Staff "Retry" on a failed write-back.
  async retry(
    shopId: number,
    orderId: number,
    kind: string,
  ): Promise<{ status: string }> {
    const res = await this.db.execute(
      `UPDATE udorawriteback SET status = 'pending', attempts = 0, nextAttemptAt = ?, lockedAt = NULL, updatedAt = ?
        WHERE shopId = ? AND orderId = ? AND kind = ? AND status = 'failed'`,
      [new Date(), new Date(), shopId, orderId, kind],
    );
    if (res.affectedRows === 0) throw new NotFoundException('Nothing to retry');
    const row = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM udorawriteback WHERE shopId = ? AND orderId = ? AND kind = ?`,
      [shopId, orderId, kind],
    );
    const outcome = await this.process(row[0].id as number);
    return {
      status:
        outcome === 'synced'
          ? 'synced'
          : outcome === 'failed'
            ? 'failed'
            : 'pending',
    };
  }
}
