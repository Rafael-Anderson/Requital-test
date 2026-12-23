import { HttpException, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { createLogger } from '../../../common/logging/logger';
import { DatabaseService } from '../../../database/database.service';
import type { DeliveroowebhookcallRow } from '../../../db/types';
import { ChannelWebhookRejectedException } from '../../channel-ingestion.service';
import { isDeliverooEnv } from './deliveroo-environment';

const logger = createLogger('DeliverooWebhookLog');

// Why a call was refused or failed. Fixed words only: nothing the sender wrote
// is stored except a checked x-deliveroo-payload-type.
export const DELIVEROO_CALL_REASONS = [
  'missing_signature',
  'missing_sequence',
  'bad_signature_format',
  'signature_mismatch',
  'no_secret',
  'empty_body',
  'bad_json',
  'too_big',
  'rate_limited',
  'unknown_environment',
  'no_location',
  'unknown_location',
  'wrong_environment',
  'too_old',
  'server_error',
  'other',
] as const;
export type DeliverooCallReason = (typeof DELIVEROO_CALL_REASONS)[number];

// These routes are public. The same call (address, outcome, reason) is stored
// this many times a minute; the rest is only counted. Every part of that key is
// one of a few fixed words, so a flood cannot make more rows by varying itself.
export const REFUSED_ROWS_PER_MINUTE = 5;
export const ACCEPTED_ROWS_PER_MINUTE = 60;
export const KEPT_ROWS = 1000;
const KEEP_MS = 14 * 24 * 60 * 60_000;
const PRUNE_EVERY = 50;
const WINDOW_MS = 60_000;

const ADDRESS =
  /^\/channels\/deliveroo\/(?:([^/]+)\/(orders|picking|riders|menu|catalogue)|webhook)\/?$/i;

export interface DeliverooCall {
  accepted: boolean;
  environment: string;
  address: string;
  statusCode: number;
  reason: DeliverooCallReason | null;
  payloadType: string | null;
  bodyBytes: number | null;
  secretLabel: string | null;
}

interface Slot {
  since: number;
  rows: number;
  lastId: number | null;
  extra: number;
}

function addressOf(
  req: Request,
): { environment: string; address: string } | null {
  if (req.method !== 'POST') return null;
  const m = ADDRESS.exec((req.originalUrl ?? '').split('?')[0]);
  if (!m) return null;
  // The first address, from before the environment split: /sandbox/orders.
  if (!m[2]) return { environment: 'sandbox', address: 'webhook' };
  const env = m[1];
  return {
    environment: isDeliverooEnv(env) ? env : 'unknown',
    address: m[2].toLowerCase(),
  };
}

function callOf(
  req: Request,
): Pick<
  DeliverooCall,
  'environment' | 'address' | 'payloadType' | 'bodyBytes'
> | null {
  const at = addressOf(req);
  if (!at) return null;
  const type = req.headers['x-deliveroo-payload-type'];
  const raw = (req as RawBodyRequest<Request>).rawBody;
  // A body that was too big was never read: what the sender said it was.
  const said = Number(req.headers['content-length']);
  return {
    ...at,
    payloadType:
      typeof type !== 'string' || !type
        ? null
        : /^[A-Za-z][A-Za-z0-9._/-]{0,63}$/.test(type)
          ? type
          : '(not readable)',
    bodyBytes: Buffer.isBuffer(raw)
      ? raw.length
      : Number.isSafeInteger(said) && said >= 0 && said <= 2_000_000_000
        ? said
        : null,
  };
}

function statusOf(e: unknown): number {
  if (e instanceof HttpException) return e.getStatus();
  // The body parser's own errors (http-errors).
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 500 ? s : 500;
}

function reasonOf(e: unknown, status: number): DeliverooCallReason {
  if (e instanceof ChannelWebhookRejectedException) {
    const r = e.reason as DeliverooCallReason;
    return DELIVEROO_CALL_REASONS.includes(r) ? r : 'other';
  }
  if (status >= 500) return 'server_error';
  if (status === 413) return 'too_big';
  if (status === 429) return 'rate_limited';
  return status === 400 ? 'bad_json' : 'other';
}

// The record of calls to the Deliveroo webhook addresses. Writing one never
// delays or changes the answer to the sender.
@Injectable()
export class DeliverooWebhookLogService implements OnModuleDestroy {
  constructor(private readonly db: DatabaseService) {}

  // Seam for tests.
  now: () => number = () => Date.now();
  private readonly slots = new Map<string, Slot>();
  private timer: NodeJS.Timeout | null = null;
  private written = 0;
  private readonly open = new Set<Promise<void>>();

  accepted(req: Request, secretLabel: string | null): void {
    const call = callOf(req);
    if (call)
      this.record({
        ...call,
        accepted: true,
        statusCode: 200,
        reason: null,
        secretLabel,
      });
  }

  // Called by the global exception filter for every error: it also sees what
  // happens before a handler runs (a body that is too big or not JSON, the rate
  // limit). True = this was a refused webhook, answered with the one plain 401.
  refused(exception: unknown, req: Request): boolean {
    const call = callOf(req);
    if (!call) return false;
    const status = statusOf(exception);
    const failed = status >= 500;
    this.record({
      ...call,
      accepted: false,
      statusCode: failed ? status : 401,
      reason: reasonOf(exception, status),
      secretLabel: null,
    });
    return !failed;
  }

  private record(call: DeliverooCall): void {
    const p = this.write(call).catch((e: unknown) =>
      logger.error('a deliveroo webhook call was not recorded', {
        error: e instanceof Error ? e.name : 'unknown',
      }),
    );
    this.open.add(p);
    void p.finally(() => this.open.delete(p));
  }

  // For tests: every record so far is written.
  async settled(): Promise<void> {
    await Promise.all(this.open);
  }

  private async write(call: DeliverooCall): Promise<void> {
    const now = this.now();
    const key = [
      call.environment,
      call.address,
      call.statusCode,
      call.reason,
      call.secretLabel,
    ].join('|');
    let slot = this.slots.get(key);
    if (!slot || now - slot.since >= WINDOW_MS) {
      // The new slot is in place before the first await, so calls arriving
      // together share it.
      const old = slot;
      slot = { since: now, rows: 0, lastId: null, extra: 0 };
      this.slots.set(key, slot);
      if (old) await this.flush(old);
    }
    const max = call.accepted
      ? ACCEPTED_ROWS_PER_MINUTE
      : REFUSED_ROWS_PER_MINUTE;
    if (slot.rows >= max) {
      slot.extra++;
      // Written once a minute, so the count shows even if no call follows.
      this.timer ??= setTimeout(() => {
        this.timer = null;
        void this.flushAll().catch(() => undefined);
      }, WINDOW_MS).unref();
      return;
    }
    slot.rows++;
    const res = await this.db.execute(
      `INSERT INTO deliveroowebhookcall
         (accepted, environment, address, statusCode, reason, payloadType, bodyBytes, secretLabel, receivedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        call.accepted ? 1 : 0,
        call.environment,
        call.address,
        call.statusCode,
        call.reason,
        call.payloadType,
        call.bodyBytes,
        call.secretLabel,
        new Date(now),
      ],
    );
    slot.lastId = Math.max(slot.lastId ?? 0, res.insertId);
    if (++this.written % PRUNE_EVERY === 0) await this.prune();
  }

  private async flush(slot: Slot): Promise<void> {
    const n = slot.extra;
    if (n === 0 || slot.lastId === null) return;
    slot.extra = 0;
    await this.db.execute(
      `UPDATE deliveroowebhookcall SET repeats = repeats + ? WHERE id = ?`,
      [n, slot.lastId],
    );
  }

  async flushAll(): Promise<void> {
    for (const slot of this.slots.values()) await this.flush(slot);
  }

  // Also run by the Deliveroo sweep, for the age limit.
  async prune(): Promise<void> {
    await this.db.execute(
      `DELETE FROM deliveroowebhookcall WHERE receivedAt < ?`,
      [new Date(this.now() - KEEP_MS)],
    );
    for (const accepted of [0, 1]) {
      const edge = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM deliveroowebhookcall WHERE accepted = ? ORDER BY id DESC LIMIT 1 OFFSET ${KEPT_ROWS}`,
        [accepted],
      );
      if (edge[0])
        await this.db.execute(
          `DELETE FROM deliveroowebhookcall WHERE accepted = ? AND id <= ?`,
          [accepted, edge[0].id],
        );
    }
  }

  async latest(): Promise<DeliveroowebhookcallRow[]> {
    await this.flushAll();
    return this.db.query<(DeliveroowebhookcallRow & RowDataPacket)[]>(
      `SELECT id, accepted, environment, address, statusCode, reason, payloadType, bodyBytes, secretLabel, repeats, receivedAt
         FROM deliveroowebhookcall ORDER BY id DESC LIMIT 50`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}
