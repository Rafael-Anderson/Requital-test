/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { createStaffToken } from './helpers/staff-login';
import {
  addProduct,
  newKey,
  openTill,
  signUpPosShop,
  type PosShop,
} from './helpers/pos';

describe('Gift cards and store credit at the till (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let cashier: string;
  let rose: number;
  let customer: number;
  let shiftId: number;
  const run = Date.now();

  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
    token = shop.token,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const steps = (key: string, list: object[], token = shop.token) =>
    call(
      'post',
      `/pos/tabs/${key}/steps`,
      { outletId: shop.outletId, steps: list },
      token,
    );
  const add = (productId: number, quantity = 1, extra = {}) => ({
    key: newKey('step'),
    type: 'add',
    line: newKey('line'),
    productId,
    quantity,
    ...extra,
  });
  const pay = (key: string, body: object, token = shop.token) =>
    call('post', `/pos/tabs/${key}/payments`, { shiftId, ...body }, token);
  const ordersOf = (key: string) =>
    db.query<any[]>(
      `SELECT o.* FROM \`order\` o JOIN postab t ON t.id = o.posTabId WHERE t.clientKey = ? AND t.shopId = ?`,
      [key, shop.shopId],
    );
  const newBill = async (list: object[], token = shop.token) => {
    const key = newKey('bill');
    const res = await steps(key, list, token).expect(200);
    expect(res.body.refused).toEqual([]);
    return { key, tab: res.body.tab };
  };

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
    shop = await signUpPosShop(app, db, `tcr-${run}`);
    other = await signUpPosShop(app, db, `tcrb-${run}`);
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1 WHERE id = ?`,
      [shop.shopId],
    );
    await db.query(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    rose = await addProduct(app, shop.token, 'Rose', 10);
    const [c] = await Promise.all([
      db.query<any>(
        `INSERT INTO customer (shopId, name, phone) VALUES (?, 'Mona', '+971501112233')`,
        [shop.shopId],
      ),
    ]);
    customer = c.insertId;
    shiftId = await openTill(app, shop);
    cashier = await createStaffToken(
      app,
      shop.token,
      `tcr${run}`,
      'cashier',
      shop.outletId,
    );
  });
  afterAll(() => app.close());

  const giftCard = async (value: number, extra: object = {}) =>
    (
      await call('post', '/gift-cards', {
        initialValue: value,
        ...extra,
      }).expect(201)
    ).body as { id: number; code: string };
  const left = async (id: number) =>
    Number(
      (
        await db.query<any[]>(
          `SELECT remainingBalance AS b FROM giftcard WHERE id = ?`,
          [id],
        )
      )[0].b,
    );
  const credit = async () =>
    Number(
      (
        await db.query<any[]>(
          `SELECT COALESCE(SUM(amount), 0) AS b FROM storecreditentry WHERE customerId = ? AND shopId = ?`,
          [customer, shop.shopId],
        )
      )[0].b,
    );
  const grant = (amount: number) =>
    call('post', `/customers/${customer}/store-credit/adjustments`, {
      direction: 'grant',
      amount: String(amount),
      currency: 'AED',
      reason: 'Test credit',
    }).expect(201);
  const onCustomer = () => ({
    key: newKey('step'),
    type: 'customer',
    customerId: customer,
  });
  const byCard = (code: string, amount: number, due: number, extra = {}) => ({
    key: newKey('pay'),
    method: 'gift_card',
    giftCode: code,
    amount,
    expectedDue: due,
    ...extra,
  });

  it('offers a gift card and store credit only when there is some', async () => {
    const { key } = await newBill([add(rose)]);
    const before = await call('get', `/pos/tabs/${key}/ways`).expect(200);
    expect(before.body).toEqual({
      giftCard: false,
      example: null,
      storeCredit: null,
    });
    await giftCard(5);
    await grant(12.5);
    await steps(key, [onCustomer()]).expect(200);
    const after = await call('get', `/pos/tabs/${key}/ways`).expect(200);
    expect(after.body).toEqual({
      giftCard: true,
      example: null,
      storeCredit: '12.5',
    });
  });

  it('pays a part by gift card and the rest in cash, as one normal order', async () => {
    const card = await giftCard(25);
    const { key } = await newBill([add(rose, 4)]);
    const seen = await call('post', '/pos/gift-card', {
      code: card.code.toLowerCase(),
    }).expect(200);
    expect(seen.body).toMatchObject({ balance: '25', currency: 'AED' });
    expect(JSON.stringify(seen.body)).not.toContain(card.code);
    const first = byCard(card.code, 25, 40);
    const one = await pay(key, first).expect(200);
    expect(one.body.due).toBe('15');
    expect(one.body.payments[0].reference).toBe(
      `ends in ${card.code.slice(-4)}`,
    );
    expect(await left(card.id)).toBe(0);
    // The answer was lost and the till asks again.
    await pay(key, first).expect(200);
    expect(await left(card.id)).toBe(0);
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 15,
      tendered: 20,
      expectedDue: 15,
    }).expect(200);
    const [order] = await ordersOf(key);
    expect(order).toMatchObject({
      giftCardId: card.id,
      giftCardCode: card.code,
      manualPaymentMethod: 'cash',
      paymentStatus: 'paid',
    });
    expect(Number(order.giftCardAmount)).toBe(25);
    const used = await db.query<any[]>(
      `SELECT amountUsed FROM giftcardredemption WHERE orderId = ?`,
      [order.id],
    );
    expect(used.map((u) => Number(u.amountUsed))).toEqual([25]);
    const audit = await db.query<any[]>(
      `SELECT * FROM auditlog WHERE shopId = ? AND action LIKE 'pos.%'`,
      [shop.shopId],
    );
    expect(JSON.stringify(audit)).not.toContain(card.code);
  });

  it('two tills with the same card at the same moment never take more than is on it', async () => {
    const card = await giftCard(30);
    const bills = await Promise.all(
      [1, 2, 3, 4].map(() => newBill([add(rose, 2)])),
    );
    const results = await Promise.all(
      bills.map((b) => pay(b.key, byCard(card.code, 20, 20))),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(
      results.filter((r) => r.status !== 200).map((r) => r.body.code ?? r.body),
    ).toEqual(['pos_card_low', 'pos_card_low', 'pos_card_low']);
    expect(await left(card.id)).toBe(10);
  });

  it('refuses a card of another shop, a closed one, and one in another currency', async () => {
    const mine = await giftCard(50);
    const { key } = await newBill([add(rose)]);
    await db.query(`UPDATE giftcard SET shopId = ? WHERE id = ?`, [
      other.shopId,
      mine.id,
    ]);
    const foreign = await pay(key, byCard(mine.code, 10, 10));
    const none = await pay(key, byCard('NOTHING-LIKE-IT', 10, 10));
    expect(foreign.body).toEqual(none.body);
    expect(foreign.body.code).toBe('pos_card_wrong');
    await db.query(
      `UPDATE giftcard SET shopId = ?, status = 'disabled' WHERE id = ?`,
      [shop.shopId, mine.id],
    );
    expect((await pay(key, byCard(mine.code, 10, 10))).body.code).toBe(
      'pos_card_wrong',
    );
    await db.query(
      `UPDATE giftcard SET status = 'active', currency = 'KWD' WHERE id = ?`,
      [mine.id],
    );
    await pay(key, byCard(mine.code, 10, 10)).expect(400);
    await pay(key, {
      ...byCard('', 10, 10),
      giftCode: undefined,
    }).expect(400);
    expect(await left(mine.id)).toBe(50);
  });

  it('puts the balance back when the payment is taken off, once', async () => {
    const card = await giftCard(6);
    const had = await credit();
    const { key } = await newBill([onCustomer(), add(rose)]);
    const gift = byCard(card.code, 6, 10);
    const own = {
      key: newKey('pay'),
      method: 'store_credit',
      amount: 3,
      expectedDue: 4,
    };
    await pay(key, gift).expect(200);
    await pay(key, own).expect(200);
    expect(await left(card.id)).toBe(0);
    expect(await credit()).toBe(had - 3);
    // One of each for a bill: the order has room for one.
    const second = await giftCard(5);
    await pay(key, byCard(second.code, 1, 1)).expect(400);
    expect(await left(second.id)).toBe(5);
    await pay(key, {
      ...own,
      key: newKey('pay'),
      amount: 1,
      expectedDue: 1,
    }).expect(400);
    const off = (k: string) =>
      call('post', `/pos/tabs/${key}/payments/${k}/remove`, {
        reason: 'Wrong person',
      });
    await Promise.all([
      off(gift.key),
      off(own.key),
      off(gift.key),
      off(own.key),
    ]);
    expect(await left(card.id)).toBe(6);
    expect(await credit()).toBe(had);
  });

  it('uses store credit of the customer on the bill, never more than there is', async () => {
    const had = await credit();
    const { key } = await newBill([add(rose, 3)]);
    const own = (amount: number, due: number) => ({
      key: newKey('pay'),
      method: 'store_credit',
      amount,
      expectedDue: due,
    });
    await pay(key, own(5, 30)).expect(400);
    await steps(key, [onCustomer()]).expect(200);
    const low = await pay(key, own(had + 1, 30)).expect(409);
    expect(low.body.code).toBe('pos_credit_low');
    expect(await credit()).toBe(had);
    await pay(key, own(5, 30)).expect(200);
    await pay(key, {
      key: newKey('pay'),
      method: 'card_terminal',
      amount: 25,
      expectedDue: 25,
    }).expect(200);
    const [order] = await ordersOf(key);
    expect(Number(order.storeCreditAmount)).toBe(5);
    expect(order.manualPaymentMethod).toBe('card_terminal');
    const rows = await db.query<any[]>(
      `SELECT amount, entryType FROM storecreditentry WHERE orderId = ?`,
      [order.id],
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(-5);

    const sale = await call('get', `/pos/sales/${key}`).expect(200);
    expect(sale.body.canCredit).toBe(true);
    // Half comes back: the store credit part by itself, the rest by hand.
    const back = {
      key: newKey('refund'),
      shiftId,
      items: [{ orderItemId: sale.body.lines[0].id, quantity: 3 }],
      reason: 'changed_mind',
      method: 'cash',
    };
    const given = await call('post', `/pos/sales/${key}/refund`, back).expect(
      200,
    );
    expect(given.body).toEqual({
      amount: '25',
      currency: 'AED',
      also: [{ method: 'store_credit', amount: '5' }],
    });
    const again = await call('post', `/pos/sales/${key}/refund`, back);
    expect(again.body).toEqual(given.body);
    expect(await credit()).toBe(had);
  });

  it('gives money back as store credit, but only a manager can', async () => {
    const had = await credit();
    const { key } = await newBill([onCustomer(), add(rose, 2)]);
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 20,
      expectedDue: 20,
    }).expect(200);
    const sale = await call('get', `/pos/sales/${key}`).expect(200);
    await call('put', '/pos/settings', { cashierRefunds: true }).expect(200);
    const back = {
      key: newKey('refund'),
      shiftId,
      items: [{ orderItemId: sale.body.lines[0].id, quantity: 1 }],
      reason: 'other',
      method: 'store_credit',
    };
    await call('post', `/pos/sales/${key}/refund`, back, cashier).expect(403);
    expect(await credit()).toBe(had);
    const ok = await call('post', `/pos/sales/${key}/refund`, back).expect(200);
    expect(ok.body).toMatchObject({ amount: '10', also: [] });
    expect(await credit()).toBe(had + 10);
  });

  it('shows both on the report of the till, and never in the count', async () => {
    const report = await call('get', `/pos/shifts/${shiftId}`).expect(200);
    const by = Object.fromEntries(
      report.body.methods.map((m: any) => [m.method, m]),
    );
    // Taken: 25 + 20 by gift card, 5 of credit. Back to credit: 5 and 10.
    expect(by.gift_card).toMatchObject({ taken: '45', refunded: '0' });
    expect(by.store_credit).toMatchObject({ taken: '5', refunded: '15' });
    // 15 + 20 in, 25 out.
    expect(by.cash).toMatchObject({
      taken: '35',
      refunded: '25',
      expected: '10',
    });
    expect(report.body.refunds).toEqual({ count: 2, total: '40' });
    const closed = await call('post', `/pos/shifts/${shiftId}/close`, {
      counts: [
        { method: 'cash', counted: 10 },
        { method: 'card_terminal', counted: 25 },
      ],
    });
    expect(closed.status).toBeLessThan(300);
    const line = closed.body.methods.find((m: any) => m.method === 'gift_card');
    expect(line).toMatchObject({
      taken: '45',
      counted: null,
      difference: null,
    });
  });
});
