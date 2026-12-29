/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { createStaffToken } from './helpers/staff-login';
import { addProduct, newKey, signUpPosShop, type PosShop } from './helpers/pos';

describe('Opening and closing the till (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let cashier: string;
  let second: string;
  let rose: number;
  let tillId: number;
  const run = Date.now();

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    body?: object,
    token = shop.token,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const open = (cash: number, till = tillId, token = shop.token) =>
    call(
      'post',
      '/pos/shifts',
      { key: newKey('open'), tillId: till, openingCash: cash },
      token,
    );
  const shiftOf = async (till = tillId) =>
    (
      await call('get', `/pos/tills?outletId=${shop.outletId}`).expect(200)
    ).body.find((t: any) => t.id === till).shift?.id as number;
  const bill = async (quantity: number) => {
    const key = newKey('bill');
    await call('post', `/pos/tabs/${key}/steps`, {
      outletId: shop.outletId,
      steps: [
        {
          key: newKey('step'),
          type: 'add',
          line: newKey('line'),
          productId: rose,
          quantity,
        },
      ],
    }).expect(200);
    return key;
  };
  const pay = (
    key: string,
    shiftId: number,
    amount: number,
    due = amount,
    method = 'cash',
    token = shop.token,
  ) =>
    call(
      'post',
      `/pos/tabs/${key}/payments`,
      { key: newKey('pay'), method, amount, expectedDue: due, shiftId },
      token,
    );
  const move = (shiftId: number, direction: string, amount: number) =>
    call('post', `/pos/shifts/${shiftId}/moves`, {
      key: newKey('move'),
      direction,
      amount,
      reason: 'Change for the drawer',
    });
  const close = (shiftId: number, cash: number, token = shop.token) =>
    call(
      'post',
      `/pos/shifts/${shiftId}/close`,
      { counts: [{ method: 'cash', counted: cash }] },
      token,
    );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    // One listening server: without it each request opens and closes its own, which
    // cuts off others that run at the same moment.
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, `shift-${run}`);
    other = await signUpPosShop(app, db, `shiftb-${run}`);
    await db.query(`UPDATE shop SET currency = 'AED' WHERE id = ?`, [
      shop.shopId,
    ]);
    rose = await addProduct(app, shop.token, 'Rose', 10);
    cashier = await createStaffToken(
      app,
      shop.token,
      `shiftc${run}`,
      'cashier',
      shop.outletId,
    );
    second = await createStaffToken(
      app,
      shop.token,
      `shiftd${run}`,
      'cashier',
      shop.outletId,
    );
    const tills = await call(
      'get',
      `/pos/tills?outletId=${shop.outletId}`,
    ).expect(200);
    expect(tills.body).toHaveLength(1);
    tillId = tills.body[0].id;
  });
  afterAll(() => app.close());

  it('opens a till once, whoever is first', async () => {
    const all = await Promise.all([
      open(200),
      open(200, tillId, cashier),
      open(200, tillId, second),
    ]);
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const key = newKey('open');
    const till = (
      await call('post', '/pos/tills', {
        outletId: shop.outletId,
        name: 'Garden counter',
      }).expect(201)
    ).body.at(-1).id as number;
    const body = { key, tillId: till, openingCash: 50 };
    const twice = await Promise.all([
      call('post', '/pos/shifts', body),
      call('post', '/pos/shifts', body),
    ]);
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    await close(await shiftOf(till), 50).expect(200);
  });

  it('adds up cash, cards, money back, cash in and out, and tells the difference', async () => {
    const shiftId = await shiftOf();
    const first = await bill(5);
    await pay(first, shiftId, 20, 50).expect(200);
    // Partly paid: the till cannot be closed.
    const early = await close(shiftId, 1).expect(409);
    expect(early.body.code).toBe('pos_part_paid_bills');
    await pay(first, shiftId, 30, 30, 'card_terminal').expect(200);
    const back = await bill(3);
    await pay(back, shiftId, 30).expect(200);
    const sale = (await call('get', `/pos/sales/${back}`)).body;
    await call('post', `/pos/sales/${back}/refund`, {
      key: newKey('refund'),
      items: [{ orderItemId: sale.lines[0].id, quantity: 1 }],
      reason: 'damaged',
      method: 'cash',
      shiftId,
    }).expect(200);
    await move(shiftId, 'in', 100).expect(200);
    const sent = {
      key: newKey('move'),
      direction: 'out',
      amount: 25.5,
      reason: 'Paid for water',
    };
    const twice = await Promise.all([
      call('post', `/pos/shifts/${shiftId}/moves`, sent),
      call('post', `/pos/shifts/${shiftId}/moves`, sent),
    ]);
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    // 200 + 20 + 30 - 10 + 100 - 25.5
    const check = await call('post', `/pos/shifts/${shiftId}/check`, {
      counts: [
        { method: 'cash', counted: 310 },
        { method: 'card_terminal', counted: 30 },
      ],
    }).expect(200);
    expect(check.body.methods).toEqual([
      {
        method: 'cash',
        taken: '50',
        refunded: '10',
        expected: '314.5',
        counted: '310',
        difference: '-4.5',
      },
      {
        method: 'card_terminal',
        taken: '30',
        refunded: '0',
        expected: '30',
        counted: '30',
        difference: '0',
      },
    ]);
    const report = (await call('get', `/pos/shifts/${shiftId}`)).body;
    expect(report).toMatchObject({
      sales: { count: 2, total: '80' },
      refunds: { count: 1, total: '10' },
      openingCash: '200',
      staff: [{ taken: '80' }],
    });
    expect(report.moves).toHaveLength(2);
  });

  it('lets no payment slip past a closing till', async () => {
    const shiftId = await shiftOf();
    const keys = await Promise.all(Array.from({ length: 5 }, () => bill(1)));
    const all = await Promise.all([
      ...keys.slice(0, 3).map((k) => pay(k, shiftId, 10)),
      close(shiftId, 310),
      ...keys.slice(3).map((k) => pay(k, shiftId, 10)),
    ]);
    const paid = all.filter((r, i) => i !== 3 && r.status === 200).length;
    // Either it closed after some of them, or it was asked to wait for one.
    if (all[3].status !== 200) await close(shiftId, 310).expect(200);
    const report = (await call('get', `/pos/shifts/${shiftId}`)).body;
    expect(report.closedAt).toBeTruthy();
    const cash = report.methods.find((m: any) => m.method === 'cash');
    expect(Number(cash.expected)).toBe(314.5 + 10 * paid);
    expect(cash.counted).toBe('310');
    const late = await pay(keys[0], shiftId, 10);
    expect([409]).toContain(late.status);
    // Closing twice changes nothing.
    await close(shiftId, 999).expect(200);
    const again = (await call('get', `/pos/shifts/${shiftId}`)).body;
    expect(again.methods).toEqual(report.methods);
    const [{ n }] = await db.query<any[]>(
      `SELECT COUNT(*) AS n FROM auditlog WHERE shopId = ? AND action = 'pos.till_closed' AND entityId = ?`,
      [shop.shopId, shiftId],
    );
    expect(Number(n)).toBe(1);
    const tills = (await call('get', `/pos/tills?outletId=${shop.outletId}`))
      .body;
    expect(tills[0]).toMatchObject({ shift: null, lastCash: '310' });
  });

  it('does not tell a cashier what should be in the drawer before it is counted', async () => {
    await open(75, tillId, cashier).expect(200);
    const shiftId = await shiftOf();
    const key = await bill(2);
    await pay(key, shiftId, 20, 20, 'cash', cashier).expect(200);
    const before = (
      await call('get', `/pos/shifts/${shiftId}`, undefined, cashier).expect(
        200,
      )
    ).body;
    expect(before).toMatchObject({
      hidden: true,
      methods: [],
      sales: { count: 0 },
      staff: [],
    });
    const after = (await close(shiftId, 95, cashier).expect(200)).body;
    expect(after.methods[0]).toMatchObject({ expected: '95', difference: '0' });
    // Another cashier's closed day, and the day report, are not theirs.
    await call('get', `/pos/shifts/${shiftId}`, undefined, second).expect(404);
    await call(
      'get',
      `/pos/day?outletId=${shop.outletId}`,
      undefined,
      cashier,
    ).expect(403);
  });

  it('puts the day together by the clock of the shop', async () => {
    const day = (
      await call('get', `/pos/day?outletId=${shop.outletId}`).expect(200)
    ).body;
    expect(day.shifts).toHaveLength(3);
    const [sum] = day.sums;
    expect(sum.currency).toBe('AED');
    expect(sum.sales.count).toBeGreaterThanOrEqual(3);
    expect(sum.openingCash).toBe('325');
    expect(sum.cashIn).toBe('100');
    expect(sum.methods[0].counted).toBe('455');
    const empty = (
      await call(
        'get',
        `/pos/day?outletId=${shop.outletId}&date=2020-01-01`,
      ).expect(200)
    ).body;
    expect(empty.shifts).toEqual([]);
    expect(empty.sums[0].sales.count).toBe(0);
  });

  it('keeps shops and branches apart, and a used till cannot be switched off while open', async () => {
    await open(10).expect(200);
    const shiftId = await shiftOf();
    await call('put', `/pos/tills/${tillId}`, { active: false }).expect(409);
    for (const [method, path, body] of [
      ['get', `/pos/shifts/${shiftId}`, undefined],
      ['post', `/pos/shifts/${shiftId}/close`, { counts: [] }],
      ['put', `/pos/tills/${tillId}`, { name: 'x' }],
      ['post', '/pos/shifts', { key: newKey('open'), tillId, openingCash: 1 }],
      ['get', `/pos/day?outletId=${shop.outletId}`, undefined],
    ] as const)
      await call(method, path, body, other.token).expect(404);
    // A payment cannot go into a till of another branch.
    const res = await db.execute(
      `INSERT INTO outlet (shopId, name) VALUES (?, 'Second')`,
      [shop.shopId],
    );
    const there = (await call('get', `/pos/tills?outletId=${res.insertId}`))
      .body[0].id as number;
    await open(5, there).expect(200);
    const [elsewhere] = await db.query<any[]>(
      `SELECT id FROM posshift WHERE openTillId = ?`,
      [there],
    );
    await pay(await bill(1), elsewhere.id as number, 10).expect(404);
    await call(
      'get',
      `/pos/shifts/${elsewhere.id as number}`,
      undefined,
      cashier,
    ).expect(404);
  });

  it('counts Kuwaiti dinars to the fils', async () => {
    await db.query(`UPDATE shop SET currency = 'KWD' WHERE id = ?`, [
      other.shopId,
    ]);
    const till = (
      await call(
        'get',
        `/pos/tills?outletId=${other.outletId}`,
        undefined,
        other.token,
      )
    ).body[0].id as number;
    const shift = (await open(1.255, till, other.token).expect(200)).body[0]
      .shift.id as number;
    const check = await call(
      'post',
      `/pos/shifts/${shift}/check`,
      { counts: [{ method: 'cash', counted: 1.25 }] },
      other.token,
    ).expect(200);
    expect(check.body.methods[0].difference).toBe('-0.005');
  });

  it('rounds cash to the smallest coin and nothing else', async () => {
    const mine = (
      method: 'get' | 'post' | 'put',
      path: string,
      body?: object,
    ) => call(method, path, body, other.token);
    const settings = (cashRounding: number | null) =>
      mine('put', '/pos/settings', { cashRounding });
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1 WHERE id = ?`,
      [other.shopId],
    );
    const till = (
      await mine('post', '/pos/tills', {
        outletId: other.outletId,
        name: 'Coins',
      }).expect(201)
    ).body.at(-1).id as number;
    const opened = await open(100, till, other.token).expect(200);
    const shiftId = opened.body.find((t: any) => t.id === till).shift
      .id as number;
    const tulip = await addProduct(app, other.token, 'Tulip', 4.95);
    const sell = async (quantity: number) => {
      const key = newKey('bill');
      await mine('post', `/pos/tabs/${key}/steps`, {
        outletId: other.outletId,
        steps: [
          {
            key: newKey('step'),
            type: 'add',
            line: newKey('line'),
            productId: tulip,
            quantity,
          },
        ],
      }).expect(200);
      return key;
    };
    const take = (
      key: string,
      amount: number,
      due: number,
      more: object = {},
    ) =>
      mine('post', `/pos/tabs/${key}/payments`, {
        key: newKey('pay'),
        method: 'cash',
        amount,
        expectedDue: due,
        shiftId,
        ...more,
      });

    // Off until the owner chooses a coin.
    const exact = await sell(1);
    const plain = await take(exact, 4.95, 4.95).expect(200);
    expect(plain.body.payments[0]).toMatchObject({
      amount: '4.95',
      tendered: '4.95',
      rounding: null,
    });
    await settings(0.3).expect(400);
    await settings(0.25).expect(200);
    expect((await mine('get', '/pos/start')).body.cashRounding).toBe(0.25);

    const cash = await sell(1);
    await take(cash, 4.95, 4.95, { tendered: 4.95 }).expect(400);
    const done = await take(cash, 4.95, 4.95, { tendered: 20 }).expect(200);
    expect(done.body).toMatchObject({ status: 'paid', total: '4.95' });
    expect(done.body.payments[0]).toMatchObject({
      amount: '4.95',
      rounding: '0.05',
      tendered: '20',
      change: '15',
    });
    // A card, and the cash part of a split bill.
    const split = await sell(3);
    await take(split, 4.95, 14.85, { method: 'card_terminal' }).expect(200);
    const rest = await take(split, 9.9, 9.9).expect(200);
    expect(rest.body.payments).toMatchObject([
      { amount: '4.95', rounding: null },
      { amount: '9.9', rounding: '0.1', tendered: '10', change: '0' },
    ]);
    // The order, its tax and what was paid never move.
    const [order] = await db.query<any[]>(
      `SELECT total, taxAmount, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ?`,
      [done.body.order.id, other.shopId],
    );
    const [before] = await db.query<any[]>(
      `SELECT total, taxAmount, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ?`,
      [plain.body.order.id, other.shopId],
    );
    expect(order).toEqual(before);

    // Money back is rounded the same way.
    const sale = (await mine('get', `/pos/sales/${cash}`)).body;
    const back = await mine('post', `/pos/sales/${cash}/refund`, {
      key: newKey('refund'),
      items: [{ orderItemId: sale.lines[0].id, quantity: 1 }],
      reason: 'damaged',
      method: 'cash',
      shiftId,
    }).expect(200);
    expect(back.body.amount).toBe('5');
    const report = (await mine('get', `/pos/shifts/${shiftId}`)).body;
    expect(report.rounding).toBe('0.1');
    // 4.95 + 5 + 10 in, 5 out.
    expect(report.methods[0]).toMatchObject({
      method: 'cash',
      taken: '19.95',
      refunded: '5',
      expected: '114.95',
    });
    expect(report.sales.total).toBe('24.75');
    await settings(null).expect(200);
    expect((await mine('get', '/pos/start')).body.cashRounding).toBeNull();
  });
});
