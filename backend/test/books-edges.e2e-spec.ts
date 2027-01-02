import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import sharp from 'sharp';
import { DatabaseService } from '../src/database/database.service';
import { StoreCreditService } from '../src/store-credit/store-credit.service';
import { booksOf, dubaiDay, plusDays } from './helpers/books';
import { newKey } from './helpers/pos';
import { createStaffToken } from './helpers/staff-login';
import { bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

jest.setTimeout(240000);

// Where the books can go wrong: two people at once, other shops, practice mode, days that
// are locked, and papers that cannot be booked yet.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
describe('The books, hard cases (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  let b: W5Shop;
  let books: ReturnType<typeof booksOf>;
  let other: ReturnType<typeof booksOf>;
  let rose: number;
  let shift: number;
  const today = dubaiDay();
  const MISSING = 999999999;
  const call: ReturnType<typeof booksOf>['call'] = (...x) => books.call(...x);
  const sql = (q: string, params: (string | number)[] = []) =>
    db.query<RowDataPacket[]>(q, params);
  const raw = (
    method: 'get' | 'post',
    path: string,
    token: string | null,
    send?: object,
    practice = false,
  ) => {
    let r = request(app.getHttpServer())[method](path);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    if (practice) r = r.set('X-Practice', '1');
    return send ? r.send(send) : r;
  };
  const expense = (extra: object = {}) => ({
    clientKey: books.key(),
    category: 'fuel',
    description: 'Van',
    total: 105,
    taxKind: 'standard',
    taxRate: 5,
    paidWith: 'bank',
    spentOn: today,
    ...extra,
  });
  const bill = async (steps: object[] = []) => {
    const key = newKey('bill');
    await call(
      'post',
      `/pos/tabs/${key}/steps`,
      {
        outletId: a.outletId,
        steps: [
          {
            key: newKey('step'),
            type: 'add',
            line: newKey('line'),
            productId: rose,
            quantity: 1,
          },
          ...steps,
        ],
      },
      200,
    );
    return key;
  };

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    await app.listen(0);
    f = makeFixtures(app, db);
    a = await f.setupShop('be-a');
    b = await f.setupShop('be-b');
    books = booksOf(app, db, a);
    other = booksOf(app, db, b);
    await db.execute(
      `UPDATE taxclass SET rate = 5 WHERE shopId IN (?, ?) AND isDefault = 1`,
      [a.shopId, b.shopId],
    );
    await db.execute(
      `UPDATE shop SET currency = 'AED', taxInclusive = 0, timezone = 'Asia/Dubai' WHERE id IN (?, ?)`,
      [a.shopId, b.shopId],
    );
    for (const k of ['books', 'buying_plus', 'company_sales', 'point_of_sale'])
      for (const s of [books, other]) await s.flag(k);
    rose = (await f.createProduct(a, { price: 100, costPrice: 40 })).id;
    await call('post', '/products/stock/adjust', {
      productId: rose,
      outletId: a.outletId,
      delta: 100,
      reason: 'received',
    });
    await books.start(plusDays(today, -3), { bank: 1000, tills: 0 });
    await other.start(plusDays(today, -3), { bank: 1000 });
    const [t] = await call('get', `/pos/tills?outletId=${a.outletId}`);
    const res = await call(
      'post',
      '/pos/shifts',
      { key: newKey('open'), tillId: t.id, openingCash: 0 },
      200,
    );
    shift = res[0].shift.id;
  });
  afterAll(() => app.close());

  it('lets two tills spend one store credit once, and the books say the same', async () => {
    const { insertId: who } = await db.execute(
      `INSERT INTO customer (shopId, name, phone) VALUES (?, 'Mona', '+971501112234')`,
      [a.shopId],
    );
    await call('post', `/customers/${who}/store-credit/adjustments`, {
      direction: 'grant',
      amount: '105',
      currency: 'AED',
      reason: 'Sorry',
    });
    const keys = await Promise.all(
      [1, 2].map(() =>
        bill([{ key: newKey('step'), type: 'customer', customerId: who }]),
      ),
    );
    const got = await books.change(async () => {
      const res = await Promise.all(
        keys.map((k) =>
          raw('post', `/pos/tabs/${k}/payments`, a.adminToken, {
            key: newKey('pay'),
            shiftId: shift,
            expectedDue: 105,
            method: 'store_credit',
            amount: 105,
          }),
        ),
      );
      expect(res.filter((r) => r.status === 200)).toHaveLength(1);
      expect(res.filter((r) => r.status >= 400 && r.status < 500)).toHaveLength(
        1,
      );
    });
    expect(got).toEqual({
      store_credit: 105,
      sales: -100,
      tax_out: -5,
      cogs: 40,
      stock: -40,
    });
    expect((await books.balances()).store_credit).toBeUndefined();
  });

  it('counts the credit bought with points as a discount', async () => {
    const [who] = await sql(`SELECT id FROM customer WHERE shopId = ?`, [
      a.shopId,
    ]);
    expect(
      await books.change(() =>
        db.transaction((conn) =>
          app
            .get(StoreCreditService)
            .grantForLoyaltyRedemption(
              conn,
              a.shopId,
              who.id as number,
              'AED',
              500,
              900000 + a.shopId,
            ),
        ),
      ),
    ).toEqual({ discounts: 5, store_credit: -5 });
  });

  it('keeps practice mode out of the books, whatever it sells', async () => {
    await raw('post', '/pos/practice', a.adminToken, {
      kind: 'counter',
      outletId: a.outletId,
    }).expect(200);
    const [p] = await sql(`SELECT id FROM shop WHERE practiceOfShopId = ?`, [
      a.shopId,
    ]);
    // Even when somebody had switched them on there.
    await db.execute(
      `INSERT INTO booksetting (shopId, active, currency, startDate, updatedAt) VALUES (?, 1, 'AED', ?, NOW(3)) ON DUPLICATE KEY UPDATE active = 1`,
      [p.id as number, plusDays(today, -3)],
    );
    const got = await books.change(async () => {
      const at = (await raw('get', '/pos/start', a.adminToken, undefined, true))
        .body.outlets[0].id as number;
      const tills = (
        await raw(
          'get',
          `/pos/tills?outletId=${at}`,
          a.adminToken,
          undefined,
          true,
        )
      ).body;
      const opened = await raw(
        'post',
        '/pos/shifts',
        a.adminToken,
        { key: newKey('open'), tillId: tills[0].id, openingCash: 0 },
        true,
      ).expect(200);
      const [item] = await sql(
        `SELECT id FROM product WHERE shopId = ? AND price > 0 AND id NOT IN (SELECT productId FROM productvariant) LIMIT 1`,
        [p.id as number],
      );
      const key = newKey('bill');
      const made = await raw(
        'post',
        `/pos/tabs/${key}/steps`,
        a.adminToken,
        {
          outletId: at,
          steps: [
            {
              key: newKey('step'),
              type: 'add',
              line: newKey('line'),
              productId: item.id,
              quantity: 1,
            },
          ],
        },
        true,
      ).expect(200);
      const due = Number(made.body.tab.due ?? made.body.tab.total);
      await raw(
        'post',
        `/pos/tabs/${key}/payments`,
        a.adminToken,
        {
          key: newKey('pay'),
          shiftId: opened.body.find((t: any) => t.shift).shift.id,
          expectedDue: due,
          method: 'cash',
          amount: due,
        },
        true,
      ).expect(200);
      await books.worker.run(p.id as number);
      await books.worker.night(p.id as number);
    });
    expect(got).toEqual({});
    expect(
      await sql(
        `SELECT 'order' AS what FROM \`order\` WHERE shopId = ? UNION ALL SELECT 'entry' FROM bookentry WHERE shopId = ?`,
        [p.id as number, p.id as number],
      ),
    ).toEqual([{ what: 'order' }]);
    // The pages of the books know no practice mode: they always show the real shop.
    expect(
      (await raw('get', '/books/overview', a.adminToken, undefined, true)).body,
    ).toEqual(await call('get', '/books/overview'));
    await request(app.getHttpServer())
      .delete('/pos/practice')
      .set('Authorization', `Bearer ${a.adminToken}`)
      .expect(200);
    for (const t of ['booksetting', 'bookevent', 'bookentry', 'bookaccount'])
      expect(
        await sql(`SELECT 1 FROM ${t} WHERE shopId = ?`, [p.id as number]),
      ).toHaveLength(0);
  });

  it("refuses another shop's ids inside a body like ids that do not exist", async () => {
    await createStaffToken(app, b.adminToken, 'beb', 'manager');
    const theirProduct = (await f.createProduct(b, { price: 10, costPrice: 4 }))
      .id;
    const theirs = {
      outlet: b.outletId,
      staff: (
        await sql(
          `SELECT id FROM user WHERE shopId = ? AND role = 'manager' LIMIT 1`,
          [b.shopId],
        )
      )[0].id as number,
      label: (await other.call('post', '/books/labels', { name: 'Wedding' }))
        .id as number,
      account: (
        await sql(
          `SELECT id FROM bookaccount WHERE shopId = ? AND category = 'other'`,
          [b.shopId],
        )
      )[0].id as number,
      item: (await f.shadowIngredientId(theirProduct))!,
      order: (await f.adminOrder(b, [{ productId: theirProduct, quantity: 1 }]))
        .id,
    };
    const mine = (
      await sql(
        `SELECT id FROM bookaccount WHERE shopId = ? AND role = 'bank'`,
        [a.shopId],
      )
    )[0].id as number;
    const before = [await books.balances(), await other.balances()];
    const key = () => books.key();
    const tries: [string, (id: number) => object, number][] = [
      ['/books/expenses', (id) => expense({ outletId: id }), theirs.outlet],
      ['/books/expenses', (id) => expense({ labelId: id }), theirs.label],
      [
        '/books/expenses',
        (id) => expense({ paidWith: 'staff', staffUserId: id }),
        theirs.staff,
      ],
      [
        '/books/repeating',
        (id) => ({
          ...expense({ outletId: id }),
          spentOn: undefined,
          everyMonths: 1,
          firstOn: today,
        }),
        theirs.outlet,
      ],
      [
        '/books/spread',
        (id) => ({
          ...expense({ outletId: id }),
          spentOn: undefined,
          paidOn: today,
          firstMonth: today.slice(0, 7),
          months: 3,
        }),
        theirs.outlet,
      ],
      [
        '/books/assets',
        (id) => ({
          clientKey: key(),
          name: 'Van',
          boughtOn: today,
          total: 10,
          taxKind: 'none',
          paidWith: 'bank',
          months: 3,
          outletId: id,
        }),
        theirs.outlet,
      ],
      [
        '/books/moves',
        (id) => ({
          clientKey: key(),
          kind: 'owner_in',
          movedOn: today,
          amount: 1,
          to: 'bank',
          outletId: id,
        }),
        theirs.outlet,
      ],
      [
        '/books/look/cost',
        (id) => ({ clientKey: key(), ingredientId: id, cost: 1 }),
        theirs.item,
      ],
      [
        '/books/labels/link',
        (id) => ({ source: 'order', sourceId: id, labelId: null }),
        theirs.order,
      ],
      [
        '/books/look/answer',
        (id) => ({ source: 'order', sourceId: id, accountId: mine }),
        theirs.order,
      ],
      ...(
        [
          [{ accountId: theirs.account }, 'accountId'],
          [{ outletId: theirs.outlet }, 'outletId'],
          [{ labelId: theirs.label }, 'labelId'],
        ] as [Record<string, number>, string][]
      ).map(([has, field]): [string, (id: number) => object, number] => [
        '/books/entries',
        (id) => ({
          clientKey: key(),
          day: today,
          text: 'x',
          lines: [
            { accountId: mine, debit: 1, [field]: id },
            { accountId: mine, credit: 1 },
          ],
        }),
        has[field],
      ]),
    ];
    for (const [path, dto, id] of tries) {
      const [x, y] = [
        await raw('post', path, a.adminToken, dto(id)),
        await raw('post', path, a.adminToken, dto(MISSING)),
      ];
      expect([path, x.status, x.body.message]).toEqual([
        path,
        404,
        y.body.message,
      ]);
      expect(y.status).toBe(404);
    }
    await books.run();
    await other.run();
    expect([await books.balances(), await other.balances()]).toEqual(before);
    for (const id of [theirs.order, MISSING]) {
      const r = await raw(
        'get',
        `/books/labels/link?source=order&sourceId=${id}`,
        a.adminToken,
      );
      expect(r.status).toBe(404);
    }
    for (const path of ['results', 'accounts', 'entries', 'expenses', 'moves'])
      for (const field of ['outletId', 'labelId']) {
        const [x, y] = [
          await raw(
            'get',
            `/books/${path}?${field}=${field === 'outletId' ? theirs.outlet : theirs.label}`,
            a.adminToken,
          ),
          await raw('get', `/books/${path}?${field}=${MISSING}`, a.adminToken),
        ];
        expect([path, field, x.status, x.body]).toEqual([
          path,
          field,
          y.status,
          y.body,
        ]);
      }
  });

  it('keeps the photo of a receipt private', async () => {
    const { id } = await call('post', '/books/expenses', expense());
    const photo = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#aabbcc' },
    })
      .jpeg()
      .toBuffer();
    const put = (token: string, file: Buffer, name: string, at = id) =>
      request(app.getHttpServer())
        .post(`/books/expenses/${at}/file`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', file, name);
    await put(a.adminToken, Buffer.from('<svg/>'), 'x.svg').expect(400);
    await put(b.adminToken, photo, 'x.jpg').expect(404);
    await put(a.adminToken, photo, 'x.jpg').expect(200);
    const seen = await raw(
      'get',
      `/books/expenses/${id}/file`,
      a.adminToken,
    ).expect(200);
    expect(seen.headers['cache-control']).toBe('no-store');
    expect(seen.headers['x-content-type-options']).toBe('nosniff');
    await raw('get', `/books/expenses/${id}/file`, null).expect(401);
    await raw('get', `/books/expenses/${id}/file`, b.adminToken).expect(404);
    const branch = await createStaffToken(
      app,
      a.adminToken,
      'bea',
      'branch',
      a.outletId,
    );
    await raw('get', `/books/expenses/${id}/file`, branch).expect(403);
    const [row] = await sql(`SELECT * FROM expense WHERE id = ?`, [id]);
    const key = Object.values(row).find(
      (v) => typeof v === 'string' && v.includes('expenses/'),
    ) as string;
    expect(key).toBeTruthy();
    await raw('get', `/uploads/${key}`, null).expect(401);
    // What the shop sees never holds the place of the file.
    expect(
      JSON.stringify(await call('get', `/books/expenses/${id}`)),
    ).not.toContain('expenses/');
  });

  it('waits for a rate, says so, and goes on when it is there', async () => {
    const s = await call('post', '/suppliers', {
      name: `Abroad ${f.uniq()}`,
      currency: 'KWD',
    });
    const d = await call('post', '/buying/bills', {
      supplierId: s.id,
      kind: 'bill',
      billDate: today,
      currency: 'KWD',
      supplierNumber: f.uniq(),
      lines: [
        {
          description: 'Ads',
          category: 'marketing',
          quantity: 1,
          unitPrice: 50,
          taxKind: 'none',
          taxRate: 0,
        },
      ],
    });
    // A currency the platform has no rate for either.
    await db.execute(`UPDATE supplierbill SET currency = 'XTS' WHERE id = ?`, [
      d.id,
    ]);
    expect(
      await books.change(() =>
        call('post', `/buying/bills/${d.id}/confirm`, {}, 200),
      ),
    ).toEqual({});
    const look = await call('get', '/books/look');
    expect(look.problems).toHaveLength(1);
    expect(look.problems[0].text).toContain('XTS');
    const again = `/books/look/${look.problems[0].id}/again`;
    await call('post', again, {}, 200);
    expect((await call('get', '/books/look')).problems).toHaveLength(1);
    expect(
      await books.change(() =>
        call('post', '/books/rates', { currency: 'XTS', day: today, rate: 12 }),
      ),
    ).toEqual({ 'cat:marketing': 600, payable: -600 });
    expect((await call('get', '/books/look')).problems).toEqual([]);
  });

  it('shows who owes the shop, and the reason staff gave', async () => {
    const o = await f.adminOrder(a, [{ productId: rose, quantity: 1 }]);
    await db.execute(
      `UPDATE \`order\` SET paymentMethod = 'card_online' WHERE id = ?`,
      [o.id],
    );
    await f.setStatus(a, o.id, 'confirmed');
    await call('post', '/orders/unpaid-ok', {
      orderIds: [o.id],
      reason: 'Pays on Friday',
    });
    for (const s of ['preparing', 'out_for_delivery', 'delivered'])
      await f.setStatus(a, o.id, s);
    await books.run();
    expect((await call('get', '/books/owed-to-you')).orders).toEqual([
      expect.objectContaining({
        id: o.id,
        amount: '105',
        reason: 'Pays on Friday',
      }),
    ]);
  });

  it('lets a manager lock nothing, an admin lock, and only the owner open again', async () => {
    const yesterday = plusDays(today, -1);
    const manager = await createStaffToken(app, a.adminToken, 'bem', 'manager');
    await raw('post', '/books/lock', manager, {
      what: 'all',
      until: yesterday,
    }).expect(403);
    const email = `second-${f.uniq()}@test.com`;
    await raw('post', '/auth/branch-users', a.adminToken, {
      name: 'Second',
      email,
      password: 'password123',
      role: 'admin',
    });
    const second = (
      await raw('post', '/auth/login', null, { email, password: 'password123' })
    ).body.accessToken as string;
    expect(second).toBeTruthy();
    const lock = (token: string, until: string | null, what = 'all') =>
      raw('post', '/books/lock', token, { what, until });
    await lock(second, today).expect(400);
    await lock(second, yesterday).expect(200);
    await lock(second, null).expect(403);
    await lock(second, plusDays(yesterday, -1)).expect(403);
    const day = async (over: object) => {
      const { id } = await call('post', '/books/expenses', {
        ...expense({ spentOn: yesterday }),
        ...over,
      });
      await books.run();
      const [e] = await sql(
        `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day FROM bookentry WHERE shopId = ? AND source = 'expense' AND sourceId = ?`,
        [a.shopId, id],
      );
      return e.day as string;
    };
    expect(await day({})).toBe(today);
    await lock(a.adminToken, null).expect(200);
    // The tax lock holds back only what is in a tax return.
    await lock(second, yesterday, 'tax').expect(200);
    expect(await day({})).toBe(today);
    expect(await day({ taxKind: 'none', taxRate: 0 })).toBe(yesterday);
    await lock(second, null, 'tax').expect(403);
    await lock(a.adminToken, null, 'tax').expect(200);
    const log = await sql(
      `SELECT actorUserId FROM auditlog WHERE shopId = ? AND action LIKE '%unlocked'`,
      [a.shopId],
    );
    expect(log).toHaveLength(2);
  });

  it('starts once when two people press at the same time', async () => {
    const c = await f.setupShop('be-c');
    const two = booksOf(app, db, c);
    await two.flag();
    const dto = {
      bank: 10,
      tills: 0,
      safe: 0,
      card: 0,
      tax: 0,
      staff: 0,
      loans: 0,
      capital: 0,
      startDate: plusDays(today, -1),
    };
    const { seen } = await two.call('post', '/books/start/preview', dto, 200);
    const res = await Promise.all(
      [1, 2, 3].map(() =>
        raw('post', '/books/start', c.adminToken, { ...dto, seen }),
      ),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(2);
    await two.run();
    expect(await two.balances()).toEqual({ bank: 10, opening: -10 });
  });

  it('pays staff back once, and reverses once, when two press at the same time', async () => {
    const [u] = await sql(
      `SELECT id FROM user WHERE shopId = ? AND role = 'manager' LIMIT 1`,
      [a.shopId],
    );
    const { id } = await call(
      'post',
      '/books/expenses',
      expense({ paidWith: 'staff', staffUserId: u.id }),
    );
    expect(
      await books.change(() =>
        Promise.all(
          ['bank', 'cash', 'bank'].map((paidWith) =>
            raw('post', `/books/expenses/${id}/paid-back`, a.adminToken, {
              paidOn: today,
              paidWith,
            }),
          ),
        ).then((res) =>
          expect(res.filter((r) => r.status === 200)).toHaveLength(1),
        ),
      ),
    ).toMatchObject({ staff: 105 });
    const list = (await call('get', '/books/accounts')).items;
    const of = (role: string) => list.find((x: any) => x.role === role).id;
    const made = await call('post', '/books/entries', {
      clientKey: books.key(),
      day: today,
      text: 'Correction',
      lines: [
        { accountId: of('bank'), debit: 7 },
        { accountId: of('capital'), credit: 7 },
      ],
    });
    expect(
      await books.change(() =>
        Promise.all(
          [1, 2, 3].map(() =>
            raw('post', `/books/entries/${made.id}/reverse`, a.adminToken, {
              clientKey: books.key(),
              day: today,
              reason: 'Wrong',
            }),
          ),
        ),
      ),
    ).toEqual({ bank: -7, capital: 7 });
  });

  it('has no entry that does not add up, and nothing left for tonight', async () => {
    await books.run();
    for (const s of [a, b])
      expect(
        await sql(
          `SELECT entryId FROM bookline WHERE shopId = ? GROUP BY entryId HAVING SUM(debit) <> SUM(credit)`,
          [s.shopId],
        ),
      ).toEqual([]);
    expect(await books.worker.night(a.shopId)).toEqual([]);
    const [r] = await sql(
      `SELECT differences, resultJson FROM bookcheck WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
      [a.shopId],
    );
    expect({
      n: r.differences,
      what: r.differences ? r.resultJson : null,
    }).toEqual({
      n: 0,
      what: null,
    });
  });
});
