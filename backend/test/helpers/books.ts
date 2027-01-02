/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- untyped supertest JSON */
import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { BookCheckService } from '../../src/books/book-check.service';
import { BookWorkerService } from '../../src/books/book-worker.service';
import type { DatabaseService } from '../../src/database/database.service';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export const dubaiDay = (at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(at);
export const plusDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export const NOTHING = {
  bank: 0,
  tills: 0,
  safe: 0,
  card: 0,
  tax: 0,
  staff: 0,
  loans: 0,
  capital: 0,
};

// The books of a test shop: switch them on, let the job run, read the balances.
export function booksOf(
  app: INestApplication<App>,
  db: DatabaseService,
  shop: { shopId: number; adminToken: string },
) {
  const worker = app.get(BookWorkerService);

  const call = async (
    method: Method,
    path: string,
    send?: object,
    status = method === 'get' ? 200 : 201,
    token = shop.adminToken,
  ): Promise<any> => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    const res = await (send === undefined ? req : req.send(send));
    if (res.status !== status)
      throw new Error(
        `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return res.body;
  };

  const flag = (key = 'books') =>
    db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE enabled = 1`,
      [shop.shopId, key],
    );

  const start = async (startDate: string, typed: object = {}) => {
    const dto = { ...NOTHING, startDate, ...typed };
    const seen = await call('post', '/books/start/preview', dto, 200);
    await call('post', '/books/start', { ...dto, seen: seen.seen }, 200);
    return seen;
  };

  // Everything that waits, whatever the time says.
  const run = () => worker.run(shop.shopId);

  // By role (or cat:…, or the code). Debit is above zero.
  const balances = async (): Promise<Record<string, number>> => {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT a.role, a.category, a.code, SUM(l.debit) - SUM(l.credit) AS n FROM bookline l JOIN bookaccount a ON a.id = l.accountId
        WHERE l.shopId = ? GROUP BY a.id`,
      [shop.shopId],
    );
    return Object.fromEntries(
      rows
        .map((r) => [
          (r.role ??
            (r.category ? `cat:${r.category as string}` : r.code)) as string,
          Number(r.n),
        ])
        .filter(([, n]) => n !== 0),
    ) as Record<string, number>;
  };

  // What something changes in the books.
  const change = async <T>(what: () => Promise<T>) => {
    await run();
    const before = await balances();
    await what();
    await run();
    const after = await balances();
    const out: Record<string, number> = {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const n = Math.round(((after[k] ?? 0) - (before[k] ?? 0)) * 1000) / 1000;
      if (n) out[k] = n;
    }
    return out;
  };

  const problems = () =>
    db.query<RowDataPacket[]>(
      `SELECT source, sourceId, event, problem, state FROM bookevent WHERE shopId = ? AND state IN ('problem', 'waiting')`,
      [shop.shopId],
    );

  const check = () => app.get(BookCheckService).run(shop.shopId);

  return {
    call,
    flag,
    start,
    run,
    balances,
    change,
    problems,
    check,
    worker,
    key: () => randomUUID(),
  };
}
