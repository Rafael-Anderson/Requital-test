import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../src/database/database.service';
import { booksOf, dubaiDay, plusDays } from './helpers/books';
import { bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

jest.setTimeout(900_000);

// How long the pages take for a shop that sold a lot. BOOKS_ORDERS=50000 is the size of the
// owner's rule (under two seconds); without it the same test runs small.
const ORDERS = Number(process.env.BOOKS_ORDERS ?? 2000);
const LIMIT_MS = 2000;

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
describe(`The books of a shop with ${ORDERS} orders (e2e)`, () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  const today = dubaiDay();
  const took: Record<string, number> = {};
  const timed = async <T>(what: string, does: () => Promise<T>) => {
    const from = performance.now();
    const out = await does();
    took[what] = Math.round(performance.now() - from);
    return out;
  };
  const sql = (q: string, params: (string | number)[] = []) =>
    db.query<RowDataPacket[]>(q, params);

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    await app.listen(0);
    f = makeFixtures(app, db);
    a = await f.setupShop('bks-a');
  });
  afterAll(async () => {
    await db.execute(`DELETE FROM bookentry WHERE shopId = ?`, [a.shopId]);
    await app.close();
  });

  // Copies rows of one order `n` times with other values for some columns.
  const copy = async (
    table: string,
    where: string,
    params: (string | number)[],
    change: Record<string, string>,
    only = 'TRUE',
  ) => {
    const cols = (await sql(`SHOW COLUMNS FROM \`${table}\``))
      .filter((c) => !String(c.Extra).includes('GENERATED') || c.Default)
      .map((c) => c.Field as string)
      .filter((c) => c !== 'id' || change.id);
    for (let from = 1; from <= ORDERS; from += 10_000)
      await db.execute(
        `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')})
         SELECT ${cols.map((c) => change[c] ?? `t.\`${c}\``).join(', ')} FROM \`${table}\` t
           JOIN (SELECT a.n + b.n * 100 + ${from} AS n FROM
             (SELECT x.n + y.n * 10 AS n FROM ${TEN} x, ${TEN2} y) a,
             (SELECT x.n + y.n * 10 AS n FROM ${TEN} x, ${TEN2} y) b) s
          WHERE ${where} AND s.n <= ${ORDERS} AND ${only}`,
        params,
      );
  };
  const ten = (name: string) =>
    `(${[...Array(10).keys()].map((n) => `SELECT ${n} AS n`).join(' UNION ALL ')}) ${name}`;
  const TEN = ten('').trim();
  const TEN2 = TEN;

  it('opens every page in time', async () => {
    const books = booksOf(app, db, a);
    await books.flag();
    await db.execute(
      `UPDATE shop SET currency = 'AED', taxInclusive = 0, timezone = 'Asia/Dubai' WHERE id = ?`,
      [a.shopId],
    );
    const rose = (await f.createProduct(a, { price: 100, costPrice: 40 })).id;
    await books.call('post', '/products/stock/adjust', {
      productId: rose,
      outletId: a.outletId,
      delta: 500,
      reason: 'received',
    });
    const first = await f.adminOrder(a, [{ productId: rose, quantity: 2 }]);
    for (const s of ['confirmed', 'preparing', 'out_for_delivery', 'delivered'])
      await f.setStatus(a, first.id, s);
    await db.execute(
      `INSERT INTO paymenttransaction (orderId, gateway, gatewayReference, providerChargeReference, amount, status, currency) VALUES (?, 'stripe', ?, ?, 200, 'paid', 'AED')`,
      [first.id, `cs_${a.slug}`, `pi_${a.slug}`],
    );
    await db.execute(
      `UPDATE \`order\` SET paymentStatus = 'paid', paidAmount = total WHERE id = ?`,
      [first.id],
    );
    const base =
      1000 + Number((await sql('SELECT MAX(id) AS n FROM `order`'))[0].n);
    // 1 of 50 was never paid.
    const back = (c: string) =>
      `DATE_SUB(t.\`${c}\`, INTERVAL (s.n % 360) DAY)`;
    await timed('make the orders', async () => {
      await copy('order', 't.id = ?', [first.id], {
        id: `${base} + s.n`,
        shopOrderNumber: 't.shopOrderNumber + s.n',
        trackingToken: 'UUID()',
        createdAt: back('createdAt'),
        paymentStatus: `IF(s.n % 50 = 0, 'unpaid', 'paid')`,
        paidAmount: 'IF(s.n % 50 = 0, NULL, t.paidAmount)',
      });
      await copy('orderitem', 't.orderId = ?', [first.id], {
        orderId: `${base} + s.n`,
      });
      await copy(
        'paymenttransaction',
        't.orderId = ?',
        [first.id],
        {
          orderId: `${base} + s.n`,
          gatewayReference: `CONCAT(t.gatewayReference, '-', s.n)`,
          providerChargeReference: `CONCAT(t.providerChargeReference, '-', s.n)`,
          createdAt: back('createdAt'),
        },
        's.n % 50 <> 0',
      );
      await copy(
        'auditlog',
        `t.entityType = 'order' AND t.entityId = ?`,
        [first.id],
        { entityId: `${base} + s.n`, createdAt: back('createdAt') },
      );
    });

    const start = plusDays(today, -5);
    await timed('suggest a start', () =>
      books.call('get', `/books/start/suggest?startDate=${start}`),
    );
    await timed('preview and start', () =>
      books.start(start, { bank: 1000, capital: 1000 }),
    );
    await timed('catch up', () => books.run());
    expect(await books.problems()).toEqual([]);
    const [{ n: done }] = await sql(
      `SELECT COUNT(DISTINCT sourceId) AS n FROM bookentry WHERE shopId = ? AND source = 'order'`,
      [a.shopId],
    );
    took[`(orders caught up: ${done as number})`] = 0;
    expect(Number(done)).toBeGreaterThan(ORDERS / 100);

    // The rest of the year, as if the books had run all the time.
    const from = plusDays(today, -365);
    await timed('make the entries', async () => {
      const entries = await sql(
        `SELECT id FROM bookentry WHERE shopId = ? AND source = 'order' AND sourceId = ? ORDER BY id`,
        [a.shopId, first.id],
      );
      const eb =
        1000 + Number((await sql('SELECT MAX(id) AS n FROM bookentry'))[0].n);
      const notYet = `NOT EXISTS (SELECT 1 FROM (SELECT DISTINCT sourceId FROM bookentry WHERE shopId = ${a.shopId} AND source = 'order') x WHERE x.sourceId = ${base} + s.n)`;
      // The paid ones, as they are.
      for (const [i, e] of entries.entries()) {
        const id = `${eb} + s.n * ${entries.length} + ${i}`;
        await copy('bookentry', 't.id = ?', [e.id as number], {
          id,
          number: `CONCAT('T', ${eb} + s.n * ${entries.length} + ${i})`,
          day: 'DATE_SUB(t.day, INTERVAL (s.n % 360) DAY)',
          sourceId: `${base} + s.n`,
          eventId: 'NULL',
          clientKey: 'NULL',
        });
        await copy('bookline', 't.entryId = ?', [e.id as number], {
          entryId: id,
          day: 'DATE_SUB(t.day, INTERVAL (s.n % 360) DAY)',
          sourceId: `${base} + s.n`,
        });
      }
      await copy(
        'bookevent',
        `t.shopId = ? AND t.source = 'order' AND t.sourceId = ?`,
        [a.shopId, first.id],
        {
          sourceId: `${base} + s.n`,
          happenedAt: back('happenedAt'),
          createdAt: back('createdAt'),
        },
        notYet,
      );
    });
    await db.execute(`ANALYZE TABLE bookline, bookentry, bookevent`);
    await db.execute(`UPDATE booksetting SET startDate = ? WHERE shopId = ?`, [
      from,
      a.shopId,
    ]);

    const [bank] = await sql(
      `SELECT id FROM bookaccount WHERE shopId = ? AND role = 'gateway'`,
      [a.shopId],
    );
    const pages = [
      'state',
      'overview',
      'owed-to-you',
      'you-owe',
      `results?from=${from}&to=${today}`,
      `results?from=${from}&to=${today}&outletId=${a.outletId}`,
      'look',
      'expenses',
      'moves',
      'labels',
      `accounts?to=${today}`,
      'entries',
      'entries?page=50',
      `entries?accountId=${bank.id as number}&from=${from}&to=${today}`,
      'entries?search=Order',
    ];
    const slow: string[] = [];
    for (const p of pages) {
      await timed(p, () => books.call('get', `/books/${p}`));
      if (took[p] > LIMIT_MS) slow.push(`${p}: ${took[p]} ms`);
    }
    await timed('the nightly check', () => books.check());
    if (process.env.BOOKS_ORDERS) console.log(JSON.stringify(took, null, 1));
    expect(slow).toEqual([]);
  });
});
