import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError, isLockConflict } from '../database/mysql-errors';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import type { JobRow } from '../db/types';
import type { JobPayload, JobType } from './jobs.types';
import {
  isScrubbedPayload,
  isSensitivePayload,
  publicPayload,
  scrubMessagePayload,
  scrubSensitivePayload,
} from './job-payload-scrub';

const BASE_BACKOFF_SECONDS = 30;
const MAX_BACKOFF_SECONDS = 3600;

// A job still 'processing' after this long lost its worker (a restart, a crash).
const STUCK_AFTER_MINUTES = 30;
// Past this age it is not sent any more: a late message does more harm than none.
const RESUME_WITHIN_HOURS = 24;
const RESUME_SENSITIVE_WITHIN_HOURS = 1;

export type JobRecord = JobRow;

// DB-backed job queue — see the Phase 5 report for why this was chosen over
// BullMQ+Redis. Claiming (claimNextJob) uses `FOR UPDATE SKIP LOCKED` so
// multiple worker processes/instances can poll the same table without ever
// claiming the same row twice; enqueue() is idempotent on `idempotencyKey`
// via the same catch-duplicate-key-and-return-the-winner idiom as
// PaymentsService.handleWebhook / InvoicesService.generateForOrder.
@Injectable()
export class JobsService {
  constructor(private readonly db: DatabaseService) {}

  // shopId is validated here, not left to the caller or the DB's FK
  // constraint — a missing/invalid shopId is rejected before a row is ever
  // written, per the Phase 5 spec's adversarial requirement. A duplicate
  // idempotencyKey is NOT an error: the caller gets back whichever job "won"
  // the insert, so enqueuing the same logical operation twice (a retried
  // request, a duplicate webhook, ...) still runs the underlying work
  // exactly once.
  //
  // `tx`: pass the surrounding transaction connection when enqueuing from
  // inside an existing transaction (e.g. GiftCardsService.issueForOrder,
  // called mid order-creation transaction) — this is what makes the job row
  // commit-or-rollback atomically with the work it describes, rather than
  // being written on a separate connection outside that transaction and
  // potentially outliving a later rollback.
  async enqueue(
    shopId: number,
    type: JobType,
    payload: JobPayload,
    idempotencyKey: string,
    options: {
      maxAttempts?: number;
      tx?: PoolConnection;
      // The payload holds a live secret (link, one-time code): it is scrubbed
      // on completion and on dead-letter, never retried after a scrub.
      sensitive?: boolean;
      // Not due before this instant (MKT-1: a throttled chain of batches).
      runAfter?: Date;
    } = {},
  ): Promise<JobRecord> {
    const { maxAttempts = 5, tx, sensitive, runAfter } = options;
    const due = runAfter ?? new Date();
    if (sensitive) payload = { ...payload, sensitive: true };
    if (!Number.isInteger(shopId) || shopId <= 0) {
      throw new Error(
        `job enqueue rejected: invalid shopId (${JSON.stringify(shopId)})`,
      );
    }

    try {
      if (tx) {
        // updatedAt has no DB-level default (an @updatedAt field, same as
        // every other one in this schema — see docs/reference/
        // backend-modules.md) so it's always set explicitly, on every insert.
        const [result] = await tx.query<ResultSetHeader>(
          `INSERT INTO job (shopId, type, payload, idempotencyKey, maxAttempts, nextAttemptAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [shopId, type, JSON.stringify(payload), idempotencyKey, maxAttempts, due, new Date()],
        );
        const [rows] = await tx.query<RowDataPacket[]>(
          `SELECT * FROM job WHERE id = ?`,
          [result.insertId],
        );
        return this.parseJobRow(rows[0] as unknown as JobRow);
      }
      const result = await this.db.execute(
        `INSERT INTO job (shopId, type, payload, idempotencyKey, maxAttempts, nextAttemptAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [shopId, type, JSON.stringify(payload), idempotencyKey, maxAttempts, due, new Date()],
      );
      const created = await this.findById(result.insertId);
      return created as JobRecord;
    } catch (error) {
      if (isDuplicateKeyError(error) || isLockConflict(error)) {
        const existing = await this.findByIdempotencyKey(idempotencyKey, tx);
        if (existing) return existing;
      }
      throw error;
    }
  }

  // Atomically claims (at most) one due job so concurrent pollers — whether
  // multiple @Interval ticks in one process or multiple app instances — can
  // never both pick up the same row. `FOR UPDATE SKIP LOCKED` (MySQL 8+) is
  // what makes this safe: a row already locked by another claimer is simply
  // skipped rather than blocked on, so pollers never queue up behind each
  // other.
  //
  // Binds a JS `Date` rather than using SQL `NOW()` — found for real, not by
  // inspection: this session's local dev MySQL server's own clock runs ~4h
  // ahead of the Node process (its `time_zone` session var is set to UAE
  // time, matching DashboardService's own documented UTC+4 workaround
  // elsewhere in this codebase), so a query mixing MySQL's `NOW()` against a
  // `nextAttemptAt` column written from `Date.now()` compares two different
  // clocks — every retry's backoff delay was computed correctly but then
  // immediately reclaimable anyway, since the DB's own `NOW()` was already
  // hours past it. Binding the same JS clock both places (this file always
  // writes `nextAttemptAt` via `new Date(...)`) keeps the comparison
  // internally consistent regardless of the DB server's own clock/timezone.
  async claimNextJob(): Promise<JobRecord | null> {
    const now = new Date();
    return this.db.transaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM job
         WHERE status = 'pending' AND nextAttemptAt <= ?
         ORDER BY nextAttemptAt ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (rows.length === 0) return null;
      const id = rows[0].id as number;
      await conn.query(
        `UPDATE job SET status = 'processing', attempts = attempts + 1, updatedAt = ? WHERE id = ?`,
        [new Date(), id],
      );
      const [jobRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM job WHERE id = ?`,
        [id],
      );
      return this.parseJobRow(jobRows[0] as unknown as JobRow);
    });
  }

  // Claims one specific job by id (rather than claimNextJob's "whatever's
  // next due" ordering) via the same pending+due CAS check, just without the
  // SKIP LOCKED contention-avoidance claimNextJob needs when many pollers
  // compete for an unknown next row — here the caller already knows exactly
  // which row it wants. Used by jobs.e2e-spec.ts to drive a single job's
  // retry sequence deterministically without racing whatever else is
  // enqueued in the shared test database at the same time; a future
  // "process this job now" admin action would reuse it too.
  async claimJobById(id: number): Promise<JobRecord | null> {
    const result = await this.db.execute(
      `UPDATE job SET status = 'processing', attempts = attempts + 1, updatedAt = ?
       WHERE id = ? AND status = 'pending' AND nextAttemptAt <= ?`,
      [new Date(), id, new Date()],
    );
    if (result.affectedRows === 0) return null;
    return this.findById(id);
  }

  // `payload` (when the caller has it) lets a message's text go in the same
  // statement that completes it.
  async completeJob(id: number, payload?: unknown): Promise<void> {
    const scrubbed = payload ? scrubMessagePayload(payload) : payload;
    if (scrubbed && scrubbed !== payload) {
      await this.db.execute(
        `UPDATE job SET status = 'completed', payload = ?, completedAt = ?, updatedAt = ? WHERE id = ?`,
        [JSON.stringify(scrubbed), new Date(), new Date(), id],
      );
      return;
    }
    await this.db.execute(
      `UPDATE job SET status = 'completed', completedAt = ?, updatedAt = ? WHERE id = ?`,
      [new Date(), new Date(), id],
    );
  }

  // Retries with exponential backoff (30s, 60s, 120s, ... capped at 1h)
  // until attempts reaches maxAttempts, then the job is parked as
  // 'dead_letter' — terminal, never auto-retried again, visible in the
  // admin failed-jobs view (see listDeadLetter/retry/dismiss below).
  async failJob(id: number, errorMessage: string): Promise<void> {
    const job = await this.findById(id);
    if (!job) {
      throw new NotFoundException(`Job ${id} not found`);
    }
    if (job.attempts >= job.maxAttempts) {
      const scrubbed = scrubSensitivePayload(job.payload);
      if (scrubbed !== job.payload) {
        await this.db.execute(
          `UPDATE job SET status = 'dead_letter', payload = ?, lastError = ?, updatedAt = ? WHERE id = ?`,
          [JSON.stringify(scrubbed), errorMessage, new Date(), id],
        );
        return;
      }
      await this.db.execute(
        `UPDATE job SET status = 'dead_letter', lastError = ?, updatedAt = ? WHERE id = ?`,
        [errorMessage, new Date(), id],
      );
      return;
    }
    await this.db.execute(
      `UPDATE job SET status = 'pending', lastError = ?, nextAttemptAt = ?, updatedAt = ? WHERE id = ?`,
      [
        errorMessage,
        new Date(Date.now() + backoffSeconds(job.attempts) * 1000),
        new Date(),
        id,
      ],
    );
  }

  // Jobs whose worker went away while they were running. A recent one is queued
  // again; an old one, or one that has used its attempts, is parked with the
  // failed jobs. Each move is a compare-and-swap on the status and the time the
  // sweep saw, so a job that finishes meanwhile is left alone.
  async recoverStuck(now = new Date()): Promise<{ resumed: number; parked: number }> {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
    const rows = await this.db.query<(JobRow & RowDataPacket)[]>(
      `SELECT * FROM job WHERE status = 'processing' AND updatedAt < ? ORDER BY updatedAt LIMIT 200`,
      [new Date(now.getTime() - STUCK_AFTER_MINUTES * 60_000)],
    );
    let resumed = 0;
    let parked = 0;
    for (const row of rows) {
      const job = this.parseJobRow(row);
      const limit = isSensitivePayload(job.payload)
        ? RESUME_SENSITIVE_WITHIN_HOURS
        : RESUME_WITHIN_HOURS;
      const resume =
        job.attempts < job.maxAttempts && job.updatedAt > hoursAgo(limit);
      const res = await this.db.execute(
        `UPDATE job SET status = ?, payload = ?, lastError = ?, nextAttemptAt = ?, updatedAt = ?
          WHERE id = ? AND status = 'processing' AND updatedAt = ?`,
        [
          resume ? 'pending' : 'dead_letter',
          JSON.stringify(
            resume ? job.payload : scrubSensitivePayload(job.payload),
          ),
          'Interrupted while running (the server restarted)',
          now,
          new Date(),
          job.id,
          job.updatedAt,
        ],
      );
      if (res.affectedRows === 0) continue;
      if (resume) resumed += 1;
      else parked += 1;
    }
    return { resumed, parked };
  }

  async listDeadLetter(shopId: number) {
    const rows = await this.db.query<(JobRow & RowDataPacket)[]>(
      `SELECT * FROM job WHERE shopId = ? AND status = 'dead_letter' ORDER BY updatedAt DESC`,
      [shopId],
    );
    // An explicit allowlist: never the text of a message, a key or a raw row.
    return rows.map((row) => {
      const job = this.parseJobRow(row);
      return {
        id: job.id,
        shopId: job.shopId,
        type: job.type,
        payload: publicPayload(job.payload),
        // Its text is gone, so it cannot be sent again from here.
        retryable: !isScrubbedPayload(job.payload),
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        lastError: job.lastError,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      };
    });
  }

  // Both scoped by (id, shopId) via an UPDATE checking affectedRows rather
  // than a plain find-then-update — a shop admin can only ever retry/dismiss
  // their own shop's failed jobs; a mismatched id/shopId pair (or an id
  // belonging to another shop) matches zero rows and 404s, never leaks or
  // mutates another tenant's job.
  async retry(shopId: number, id: number): Promise<void> {
    const result = await this.db.execute(
      `UPDATE job SET status = 'pending', attempts = 0, nextAttemptAt = ?, lastError = NULL, updatedAt = ?
       WHERE id = ? AND shopId = ? AND status = 'dead_letter'
         AND JSON_EXTRACT(payload, '$.scrubbed') IS NULL`,
      [new Date(), new Date(), id, shopId],
    );
    if (result.affectedRows === 0) {
      // A scrubbed message has nothing left to send: say so instead of 404.
      const found = await this.db.query<(JobRow & RowDataPacket)[]>(
        `SELECT * FROM job WHERE id = ? AND shopId = ? AND status = 'dead_letter'`,
        [id, shopId],
      );
      if (found[0] && isScrubbedPayload(this.parseJobRow(found[0]).payload)) {
        throw new ConflictException(
          'This message held a one-time secret that was removed when it failed. Send a new link or code instead.',
        );
      }
      throw new NotFoundException(`Failed job ${id} not found`);
    }
  }

  async dismiss(shopId: number, id: number): Promise<void> {
    const job = await this.findById(id);
    if (!job || job.shopId !== shopId) {
      throw new NotFoundException(`Failed job ${id} not found`);
    }
    const result = await this.db.execute(
      `UPDATE job SET status = 'dismissed', payload = ?, updatedAt = ? WHERE id = ? AND shopId = ? AND status = 'dead_letter'`,
      [JSON.stringify(scrubMessagePayload(job.payload)), new Date(), id, shopId],
    );
    if (result.affectedRows === 0) {
      throw new NotFoundException(`Failed job ${id} not found`);
    }
  }

  private async findById(id: number): Promise<JobRecord | null> {
    const rows = await this.db.query<(JobRow & RowDataPacket)[]>(
      `SELECT * FROM job WHERE id = ?`,
      [id],
    );
    return rows[0] ? this.parseJobRow(rows[0]) : null;
  }

  // Inside a caller's transaction the lookup uses that connection, never a
  // second pool connection (nested-pool rule).
  private async findByIdempotencyKey(
    key: string,
    tx?: PoolConnection,
  ): Promise<JobRecord | null> {
    const rows = tx
      ? (
          await tx.query<(JobRow & RowDataPacket)[]>(
            `SELECT * FROM job WHERE idempotencyKey = ?`,
            [key],
          )
        )[0]
      : await this.db.query<(JobRow & RowDataPacket)[]>(
          `SELECT * FROM job WHERE idempotencyKey = ?`,
          [key],
        );
    return rows[0] ? this.parseJobRow(rows[0]) : null;
  }

  // job.payload is a LONGTEXT column with only a `CHECK (json_valid(payload))`
  // constraint, not a real MySQL JSON column — so DatabaseService's
  // pool-level JSON auto-parsing (see .claude/rules/backend.md,
  // TINYINT(1)/JSON columns "come back already parsed") never applies to
  // it, and every read site got back the raw stored string. Every caller
  // downstream (JobsWorkerService, the per-type handlers) expects an
  // already-parsed object — every read site in this file routes through
  // here rather than each re-implementing the same typeof check.
  private parseJobRow(row: JobRow): JobRecord {
    return {
      ...row,
      payload:
        typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
    };
  }
}

function backoffSeconds(attempts: number): number {
  return Math.min(
    BASE_BACKOFF_SECONDS * 2 ** Math.max(attempts - 1, 0),
    MAX_BACKOFF_SECONDS,
  );
}
