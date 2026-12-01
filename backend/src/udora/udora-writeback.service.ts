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
import { UdoraStoreService } from './udora-store.service';

const logger = createLogger('UdoraWriteback');

export const UDORA_WRITEBACK_MAX_ATTEMPTS = 6;
const BACKOFF_S = [10, 30, 120, 600, 1800];
const LOCK_STALE_MS = 5 * 60_000;
// An earlier write-back for the same order still pending: wait this long.
const ORDERING_WAIT_MS = 15_000;

class PermanentWritebackError extends Error {}

// Runs the write-backs queued by OrdersService / the photo route after the
// Requital change committed. Per order they run in the order they were queued
// (accept before courierLeft before finish). Retries with backoff (Retry-After on
// 429); a 4xx answer other than 401/403/429 is Udora refusing the transition
// (not allowed from its current status) and is final at once. After the last
// attempt the row is `failed`: the order shows "Not synced to Udora" with a
// Retry button. Nothing here ever changes the Requital order.
@Injectable()
export class UdoraWritebackService {
  constructor(
    private readonly db: DatabaseService,
    private readonly api: UdoraApiClient,
    private readonly stores: UdoraStoreService,
    private readonly storage: StorageService,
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
    try {
      const loaded = await this.stores.load(wb.shopId);
      if (!loaded)
        throw new PermanentWritebackError(
          'Udora is not connected for this shop',
        );
      if (!loaded.store.writeBackEnabled) {
        throw new PermanentWritebackError('Write-back to Udora is turned off');
      }
      const info = await this.db.query<RowDataPacket[]>(
        `SELECT ui.udoraOrderId, ui.udoraShopId FROM udoraorderinfo ui
          WHERE ui.orderId = ? AND ui.shopId = ?`,
        [wb.orderId, wb.shopId],
      );
      if (!info[0])
        throw new PermanentWritebackError('order is not linked to Udora');
      const udoraOrderId = Number(info[0].udoraOrderId);
      const udoraShopId = Number(info[0].udoraShopId);
      const opts = (wb.options ?? {}) as Record<string, unknown>;
      try {
        switch (wb.kind) {
          case 'accept':
            await this.api.accept(loaded.token, udoraOrderId);
            break;
          case 'refuse':
            await this.api.refuse(
              loaded.token,
              udoraOrderId,
              Number(opts.reason) as UdoraRefuseReason,
              typeof opts.reasonText === 'string' ? opts.reasonText : null,
              typeof opts.commentClient === 'string'
                ? opts.commentClient
                : null,
            );
            break;
          case 'courier_left':
            await this.api.courierLeft(loaded.token, udoraOrderId);
            break;
          case 'finish':
            await this.api.finish(loaded.token, udoraOrderId);
            break;
          case 'photo_before':
          case 'photo_after': {
            const key = typeof opts.key === 'string' ? opts.key : null;
            if (!key) throw new PermanentWritebackError('no photo to send');
            const bytes = await this.storage.readProof(wb.shopId, key);
            await this.api.uploadPhoto(
              loaded.token,
              udoraShopId,
              udoraOrderId,
              wb.kind === 'photo_before' ? 0 : 1,
              {
                bytes,
                mime: 'image/jpeg',
              },
            );
            break;
          }
          default:
            throw new PermanentWritebackError('unknown write-back');
        }
      } catch (e) {
        if (e instanceof UdoraUnauthorizedError) {
          await this.stores.markRejected(wb.shopId, { alert: true });
        }
        if (e instanceof UdoraApiError && e.status >= 400 && e.status < 500) {
          throw new PermanentWritebackError(e.message);
        }
        throw e;
      }
      await this.db.execute(
        `UPDATE udorawriteback SET status = 'synced', syncedAt = ?, lastError = NULL, lockedAt = NULL, updatedAt = ? WHERE id = ?`,
        [new Date(), new Date(), id],
      );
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
