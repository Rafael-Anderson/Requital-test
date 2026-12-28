/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- untyped supertest JSON */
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

describe('Special price lists at the till (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let cashier: string;
  let waiter: string;
  let rose: number;
  let vase: number;
  let foreign: number;
  let mona: number;
  let shiftId: number;
  let vip: number;
  let staff: number;
  const run = Date.now();

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
    token = shop.token,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const list = (over: object = {}) => ({
    name: 'VIP',
    percentOff: 10,
    cashierMayChoose: false,
    prices: [],
    customerIds: [],
    ...over,
  });
  const step = (type: string, extra: object = {}) => ({
    key: newKey('step'),
    type,
    ...extra,
  });
  const add = (productId: number, quantity = 1) =>
    step('add', { line: newKey('line'), productId, quantity });
  const send = async (key: string, steps: object[], token = shop.token) =>
    (
      await call(
        'post',
        `/pos/tabs/${key}/steps`,
        { outletId: shop.outletId, steps },
        token,
      ).expect(200)
    ).body;
  const prices = (tab: any) =>
    tab.lines.map((l: any) => [
      l.name,
      Number(l.unitPrice),
      l.wasPrice === null ? null : Number(l.wasPrice),
    ]);
  const pay = (key: string, amount: number, due: number) =>
    call('post', `/pos/tabs/${key}/payments`, {
      key: newKey('pay'),
      shiftId,
      method: 'cash',
      amount,
      expectedDue: due,
    });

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
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, `list-${run}`);
    other = await signUpPosShop(app, db, `listb-${run}`);
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1 WHERE id = ?`,
      [shop.shopId],
    );
    rose = await addProduct(app, shop.token, 'Rose', 10);
    vase = await addProduct(app, shop.token, 'Vase', 200);
    foreign = await addProduct(app, other.token, 'Lily', 30);
    shiftId = await openTill(app, shop);
    const staffOf = (role: 'cashier' | 'waiter') =>
      createStaffToken(app, shop.token, `l${run}`, role, shop.outletId);
    cashier = await staffOf('cashier');
    await call('put', '/pos/settings', { mode: 'restaurant' }).expect(200);
    waiter = await staffOf('waiter');
    const { tab } = await send(newKey('tab'), [
      add(rose),
      step('customer', { customerName: 'Mona', customerPhone: '0501112233' }),
    ]);
    mona = tab.customer.id;
    const made = await call(
      'post',
      '/pos/price-lists',
      list({ prices: [{ productId: vase, price: 150 }], customerIds: [mona] }),
    ).expect(201);
    vip = made.body[0].id;
    const second = await call(
      'post',
      '/pos/price-lists',
      list({ name: 'Staff', percentOff: 50, cashierMayChoose: true }),
    ).expect(201);
    staff = second.body.find((l: any) => l.name === 'Staff').id;
  });
  afterAll(() => app.close());

  it('refuses a list that does nothing, a second one with the same name, and what belongs to another shop', async () => {
    const bad = (over: object, status: number) =>
      call('post', '/pos/price-lists', list({ name: 'X', ...over })).expect(
        status,
      );
    await bad({ percentOff: 0 }, 400);
    await bad({ percentOff: 101 }, 400);
    await bad({ name: 'vip' }, 409);
    await bad({ prices: [{ productId: foreign, price: 1 }] }, 404);
    await bad({ customerIds: [2_000_000_000] }, 404);
    await bad(
      {
        prices: [
          { productId: rose, price: 1 },
          { productId: rose, price: 2 },
        ],
      },
      400,
    );
    await call('put', `/pos/price-lists/${vip}`, list(), other.token).expect(
      404,
    );
    await call(
      'delete',
      `/pos/price-lists/${vip}`,
      undefined,
      other.token,
    ).expect(404);
    await call('get', '/pos/price-lists', undefined, cashier).expect(403);
    expect(
      (await call('get', '/pos/price-lists', undefined, other.token)).body,
    ).toEqual([]);
  });

  it('gives a customer their prices, and takes them back with the customer', async () => {
    const key = newKey('tab');
    const { tab } = await send(
      key,
      [add(rose, 2), add(vase), step('customer', { customerId: mona })],
      cashier,
    );
    expect(tab.priceList).toEqual({ id: vip, name: 'VIP', saved: '52' });
    expect(prices(tab)).toEqual([
      ['Rose', 9, 10],
      ['Vase', 150, 200],
    ]);
    expect(Number(tab.total)).toBe(168);
    const gone = await send(key, [step('customer')], cashier);
    expect(gone.tab.priceList).toBeNull();
    expect(Number(gone.tab.total)).toBe(220);
  });

  it('keeps prices chosen by hand when the customer changes', async () => {
    const key = newKey('tab');
    await send(key, [add(rose), step('prices', { priceListId: staff })]);
    const { tab } = await send(key, [step('customer', { customerId: mona })]);
    expect(tab.priceList.name).toBe('Staff');
    expect(Number(tab.total)).toBe(5);
    const normal = await send(key, [step('prices', { priceListId: null })]);
    expect(Number(normal.tab.total)).toBe(10);
  });

  it('lets a cashier choose only what the owner allows, and a waiter nothing', async () => {
    const key = newKey('tab');
    const no = await send(
      key,
      [add(rose), step('prices', { priceListId: vip })],
      cashier,
    );
    expect(no.refused[0].message).toContain('Ask a manager');
    const yes = await send(
      key,
      [step('prices', { priceListId: staff })],
      cashier,
    );
    expect(Number(yes.tab.total)).toBe(5);
    const w = await send(key, [step('prices', { priceListId: null })], waiter);
    expect(w.refused).toHaveLength(1);
    // A list of nobody, or of another shop.
    const none = await send(key, [
      step('prices', { priceListId: 2_000_000_000 }),
    ]);
    expect(none.refused[0].message).toBe('Price list not found');
    const lists = async (token: string) =>
      (
        await call(
          'get',
          `/pos/catalogue?outletId=${shop.outletId}`,
          undefined,
          token,
        ).expect(200)
      ).body.priceLists.map((l: any) => [l.name, l.mayChoose]);
    expect(await lists(shop.token)).toEqual([
      ['VIP', true],
      ['Staff', true],
    ]);
    expect(await lists(cashier)).toEqual([
      ['VIP', false],
      ['Staff', true],
    ]);
    expect(await lists(waiter)).toEqual([
      ['VIP', false],
      ['Staff', false],
    ]);
  });

  it('sells at the price of the list, with a discount after it, and holds it from the first payment', async () => {
    const key = newKey('tab');
    const { tab } = await send(key, [
      add(vase, 2),
      step('customer', { customerId: mona }),
      step('discount', {
        discountKind: 'percent',
        discountValue: 10,
        text: 'Regular',
      }),
    ]);
    expect(Number(tab.total)).toBe(270);
    await pay(key, 100, 270).expect(200);
    // The owner changes the list while the bill is half paid.
    await call(
      'put',
      `/pos/price-lists/${vip}`,
      list({ prices: [{ productId: vase, price: 20 }], customerIds: [mona] }),
    ).expect(200);
    await pay(key, 170, 170).expect(200);
    const sale = (await call('get', `/pos/sales/${key}`).expect(200)).body;
    expect(sale).toMatchObject({
      total: '270',
      priceList: { name: 'VIP', saved: '100' },
    });
    const [order] = await db.query<any[]>(
      `SELECT total, discountAmount FROM \`order\` WHERE id = ? AND shopId = ?`,
      [sale.orderId, shop.shopId],
    );
    expect([Number(order.total), Number(order.discountAmount)]).toEqual([
      270, 30,
    ]);
    const [item] = await db.query<any[]>(
      `SELECT priceAtPurchase FROM orderitem WHERE orderId = ?`,
      [sale.orderId],
    );
    expect(Number(item.priceAtPurchase)).toBe(150);
    const [logged] = await db.query<any[]>(
      `SELECT COUNT(*) AS n FROM auditlog WHERE shopId = ? AND action = 'pos.prices_chosen'`,
      [shop.shopId],
    );
    expect(Number(logged.n)).toBeGreaterThan(0);
  });

  it('keeps the prices on both halves of a split bill, and joins only equal prices', async () => {
    const a = newKey('tab');
    const { tab } = await send(a, [
      add(rose, 4),
      step('prices', { priceListId: staff }),
    ]);
    const halves = (
      await call('post', `/pos/tabs/${a}/split`, {
        key: newKey('tab'),
        lines: [{ line: tab.lines[0].key, quantity: 1 }],
      }).expect(200)
    ).body;
    expect(halves.map((t: any) => Number(t.total))).toEqual([15, 5]);
    const b = newKey('tab');
    await send(b, [add(rose)]);
    const no = await call('post', `/pos/tabs/${a}/join`, { from: b }).expect(
      409,
    );
    expect(no.body.code).toBe('pos_two_prices');
    await send(b, [step('prices', { priceListId: staff })]);
    const joined = await call('post', `/pos/tabs/${a}/join`, {
      from: b,
    }).expect(200);
    expect(Number(joined.body.total)).toBe(20);
  });

  it('removes a list: open bills go back to the normal prices', async () => {
    const made = await call(
      'post',
      '/pos/price-lists',
      list({ name: 'Short', percentOff: 20 }),
    ).expect(201);
    const { id } = made.body.find((l: any) => l.name === 'Short');
    const key = newKey('tab');
    await send(key, [add(rose), step('prices', { priceListId: id })]);
    await call('delete', `/pos/price-lists/${id}`).expect(200);
    const tab = (await call('get', `/pos/tabs/${key}`).expect(200)).body;
    expect([tab.priceList, Number(tab.total)]).toEqual([null, 10]);
  });
});
