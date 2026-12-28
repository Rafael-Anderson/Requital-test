/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { createStaffToken } from './helpers/staff-login';
import { getShadowStockQuantity } from './helpers/stock';
import {
  addProduct,
  newKey,
  openTill,
  signUpPosShop,
  type PosShop,
} from './helpers/pos';

describe('Tables, set menus and splitting (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let waiter: string;
  let soup: number;
  let steak: number;
  let menu: number;
  let shiftId: number;
  let tables: number[];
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
  const openTable = (id: number, token = shop.token, guests = 2) =>
    call(
      'post',
      `/pos/tables/${id}/open`,
      { key: newKey('tab'), guests },
      token,
    );
  const seated = async (id: number, list: object[]) => {
    const { body } = await openTable(id).expect(200);
    const res = await steps(body.key, list).expect(200);
    expect(res.body.refused).toEqual([]);
    return res.body.tab;
  };
  const pay = (key: string, amount: number, expectedDue: number, more = {}) =>
    call('post', `/pos/tabs/${key}/payments`, {
      key: newKey('pay'),
      shiftId,
      method: 'cash',
      amount,
      expectedDue,
      ...more,
    });
  const free = async (key: string) =>
    call('post', `/pos/tabs/${key}/cancel`, {}).expect(200);
  const lines = (tab: any) =>
    tab.lines.map((l: any) => [l.name, l.quantity, Number(l.unitPrice)]);
  const service = (percent: number) =>
    call('put', '/pos/settings', { serviceChargePercent: percent }).expect(200);
  const table = (name: string, x: number, extra = {}) => ({
    name,
    seats: 4,
    shape: 'square',
    x,
    y: 0,
    w: 2,
    h: 2,
    ...extra,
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
    // One listening server: without it each request opens and closes its own, which
    // cuts off others that run at the same moment.
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, `tab-${run}`);
    other = await signUpPosShop(app, db, `tabb-${run}`);
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1 WHERE id = ?`,
      [shop.shopId],
    );
    await db.query(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    soup = await addProduct(app, shop.token, 'Soup', 20);
    steak = await addProduct(app, shop.token, 'Steak', 90, {
      trackInventory: true,
    });
    menu = await addProduct(app, shop.token, 'Evening menu', 100);
    shiftId = await openTill(app, shop);
    await call('put', '/pos/settings', { mode: 'restaurant' }).expect(200);
    waiter = await createStaffToken(
      app,
      shop.token,
      `tab${run}`,
      'waiter',
      shop.outletId,
    );
    const plan = await call('put', '/pos/plan', {
      outletId: shop.outletId,
      floors: [
        {
          name: 'Inside',
          tables: [0, 2, 4, 6, 8].map((x, i) => table(`${i + 1}`, x)),
        },
      ],
    }).expect(200);
    tables = plan.body.floors[0].tables.map((t: any) => t.id);
  });
  afterAll(() => app.close());

  it('keeps the plan, refuses two tables with one name, and one that does not fit', async () => {
    const plan = (list: object[]) => ({
      outletId: shop.outletId,
      floors: [{ name: 'X', tables: list }],
    });
    await call('put', '/pos/plan', plan([table('A', 0), table('a', 2)])).expect(
      400,
    );
    await call('put', '/pos/plan', plan([table('A', 9, { w: 4 })])).expect(400);
    await call('put', '/pos/plan', plan([table('A', 0)]), waiter).expect(403);
    // A table of somebody else's plan.
    await call(
      'put',
      '/pos/plan',
      plan([table('A', 0, { id: 2_000_000_000 })]),
    ).expect(409);
    const now = await call('get', `/pos/plan?outletId=${shop.outletId}`).expect(
      200,
    );
    expect(now.body.floors[0].tables).toHaveLength(5);
  });

  it("does not open another shop's table", async () => {
    await openTable(tables[0], other.token).expect(404);
  });

  it('two waiters who open one table at the same moment get one bill, and nothing is lost', async () => {
    const [a, b] = await Promise.all([
      openTable(tables[0]),
      openTable(tables[0], waiter),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.key).toBe(b.body.key);
    const { key } = a.body;
    await Promise.all([
      ...Array.from({ length: 4 }, () => steps(key, [add(soup)]).expect(200)),
      ...Array.from({ length: 4 }, () =>
        steps(key, [add(steak)], waiter).expect(200),
      ),
    ]);
    const tab = (await call('get', `/pos/tabs/${key}`).expect(200)).body;
    expect(tab.lines).toHaveLength(8);
    expect(Number(tab.total)).toBe(4 * 20 + 4 * 90);
    expect(tab.tables.map((t: any) => t.name)).toEqual(['1']);
    // While somebody sits there the table stays on the plan.
    const gone = await call('put', '/pos/plan', {
      outletId: shop.outletId,
      floors: [],
    }).expect(409);
    expect(gone.body.code).toBe('pos_table_busy');
    await free(key);
  });

  it('a busy evening: many hands on five tables, and no request fails', async () => {
    for (let round = 0; round < 4; round++) {
      const opened = await Promise.all(
        [...tables, ...tables, ...tables].map((id, i) =>
          openTable(id, i % 2 ? waiter : shop.token),
        ),
      );
      expect(opened.map((r) => r.status)).toEqual(opened.map(() => 200));
      const keys = [...new Set(opened.map((r) => r.body.key as string))];
      expect(keys).toHaveLength(5);
      const added = await Promise.all(
        [...keys, ...keys, ...keys, ...keys].map((key, i) =>
          steps(key, [add(soup)], i % 2 ? waiter : shop.token),
        ),
      );
      expect(added.map((r) => r.status)).toEqual(added.map(() => 200));
      for (const key of keys) {
        const { body } = await call('get', `/pos/tabs/${key}`).expect(200);
        expect(body.lines).toHaveLength(4);
      }
      await Promise.all(keys.map(free));
    }
  });

  it('a waiter takes orders and nothing else, until the owner allows payments', async () => {
    const { body: tab } = await openTable(tables[0], waiter).expect(200);
    const res = await steps(
      tab.key,
      [
        add(soup),
        {
          key: newKey(),
          type: 'discount',
          discountKind: 'code',
          discountCode: 'X',
        },
        {
          key: newKey(),
          type: 'customer',
          customerName: 'A',
          customerPhone: '0501234567',
        },
        { key: newKey(), type: 'service', on: false },
      ],
      waiter,
    ).expect(200);
    expect(res.body.refused).toHaveLength(3);
    const body = {
      key: newKey(),
      shiftId,
      method: 'cash',
      amount: 20,
      expectedDue: 20,
    };
    const url = `/pos/tabs/${tab.key}/payments`;
    await call('post', url, body, waiter).expect(403);
    for (const path of [
      '/pos/sales',
      '/pos/customers?search=abc',
      '/pos/day',
      '/pos/choices',
      '/orders',
      '/products',
      '/customers',
    ])
      await call('get', path, undefined, waiter).expect(403);
    await call('put', '/pos/settings', { waiterPayments: true }).expect(200);
    await call('post', url, body, waiter).expect(200);
    await call('put', '/pos/settings', { waiterPayments: false }).expect(200);
  });

  it('moves a bill, joins tables, and joins two bills', async () => {
    const a = await seated(tables[0], [add(soup)]);
    const b = await seated(tables[1], [add(steak)]);
    const put = (key: string, ids: number[]) =>
      call('put', `/pos/tabs/${key}/tables`, { tableIds: ids });
    expect((await put(a.key, [tables[1]]).expect(409)).body.code).toBe(
      'pos_table_taken',
    );
    const wide = await put(a.key, [tables[2], tables[3]]).expect(200);
    expect(wide.body.tables.map((t: any) => t.name)).toEqual(['3', '4']);
    // Both tables lead to the same bill, and the old one is free again.
    expect((await openTable(tables[3]).expect(200)).body.key).toBe(a.key);
    const fresh = await openTable(tables[0]).expect(200);
    expect(fresh.body.key).not.toBe(a.key);
    await free(fresh.body.key);
    const join = () => call('post', `/pos/tabs/${a.key}/join`, { from: b.key });
    await Promise.all([join().expect(200), join().expect(200)]);
    const all = (await join().expect(200)).body;
    expect(lines(all)).toEqual([
      ['Soup', 1, 20],
      ['Steak', 1, 90],
    ]);
    expect(all.guests).toBe(4);
    expect(all.tables).toHaveLength(3);
    expect((await call('get', `/pos/tabs/${b.key}`)).body.status).toBe(
      'cancelled',
    );
    await free(a.key);
  });

  it('splits by item: every item is on one of the two bills, also when it is sent twice', async () => {
    const tab = await seated(tables[0], [
      add(soup, 3),
      add(steak),
      {
        key: newKey(),
        type: 'discount',
        discountKind: 'percent',
        discountValue: 10,
        text: 'Regular',
      },
    ]);
    const key = newKey('part');
    const body = { key, lines: [{ line: tab.lines[0].key, quantity: 2 }] };
    const url = `/pos/tabs/${tab.key}/split`;
    const [one, two] = await Promise.all([
      call('post', url, body),
      call('post', url, body),
    ]);
    expect([one.status, two.status]).toEqual([200, 200]);
    const [a, b] = two.body;
    expect(lines(a)).toEqual([
      ['Soup', 1, 20],
      ['Steak', 1, 90],
    ]);
    expect(lines(b)).toEqual([['Soup', 2, 20]]);
    expect([Number(a.total), Number(b.total)]).toEqual([99, 36]);
    expect(b.tables).toEqual(a.tables);
    // Not everything, and not more than there is.
    await call('post', url, {
      key: newKey(),
      lines: [{ line: a.lines[0].key, quantity: 5 }],
    }).expect(409);
    await call('post', `/pos/tabs/${key}/split`, {
      key: newKey(),
      lines: [{ line: b.lines[0].key, quantity: 2 }],
    }).expect(400);
    // The table is free only when both are paid.
    await pay(key, 36, 36).expect(200);
    expect((await openTable(tables[0])).body.key).toBe(tab.key);
    await pay(tab.key, 99, 99, { sellAnyway: true }).expect(200);
    const next = await openTable(tables[0]).expect(200);
    expect(next.body.key).not.toBe(tab.key);
    await free(next.body.key);
  });

  it('asks the questions of a set menu, takes the stock of what was chosen, and follows the menu', async () => {
    const saved = await call('post', '/pos/choices', {
      name: 'Choose a main',
      minPick: 1,
      maxPick: 2,
      choices: [
        { productId: steak, extraPrice: 15 },
        { name: 'Fish of the day', extraPrice: 0 },
      ],
      productIds: [menu],
    }).expect(201);
    const group = saved.body[0];
    const [beef, fish] = group.choices.map((c: any) => c.id);
    const seen = await call(
      'get',
      `/pos/catalogue?outletId=${shop.outletId}`,
      undefined,
      waiter,
    ).expect(200);
    expect(seen.body.products.find((p: any) => p.id === menu).choices).toEqual([
      group.id,
    ]);

    const { body: tab } = await openTable(tables[0]).expect(200);
    const none = await steps(tab.key, [add(menu)]).expect(200);
    expect(none.body.refused[0].message).toBe('Choose 1: Choose a main');
    for (const picks of [
      [{ id: beef, quantity: 3 }],
      [{ id: 999999999, quantity: 1 }],
      [
        { id: beef, quantity: 1 },
        { id: beef, quantity: 1 },
      ],
    ])
      expect(
        (await steps(tab.key, [add(menu, 1, { picks })]).expect(200)).body
          .refused,
      ).toHaveLength(1);
    const step = add(menu, 2, {
      picks: [
        { id: fish, quantity: 1 },
        { id: beef, quantity: 1 },
      ],
      course: 2,
    });
    await steps(tab.key, [step]).expect(200);
    // The same step again, and the same line under a new step.
    await steps(tab.key, [step, { ...step, key: newKey() }]).expect(200);
    const change = (line: string, by: number) =>
      steps(tab.key, [{ key: newKey(), type: 'change', line, by }]).expect(200);
    let now = (await change(step.line, 1)).body.tab;
    expect(lines(now)).toEqual([
      ['Evening menu', 3, 100],
      ['Steak', 3, 15],
      ['Fish of the day', 3, 0],
    ]);
    expect(now.lines[1]).toMatchObject({ parent: step.line, course: 2 });
    expect((await change(now.lines[1].key, 1)).body.refused).toHaveLength(1);
    now = (await change(step.line, -2)).body.tab;
    expect(Number(now.total)).toBe(115);

    const before = await getShadowStockQuantity(db, shop.outletId, {
      productId: steak,
    });
    const done = await pay(tab.key, 115, 115, { sellAnyway: true }).expect(200);
    expect(done.body.status).toBe('paid');
    expect(
      await getShadowStockQuantity(db, shop.outletId, { productId: steak }),
    ).toBe(before - 1);
    const sale = (await call('get', `/pos/sales/${tab.key}`).expect(200)).body;
    expect(sale.lines.map((l: any) => l.chosen)).toEqual([false, true, true]);
    await call(
      'delete',
      `/pos/choices/${group.id}`,
      undefined,
      other.token,
    ).expect(404);
    await call('delete', `/pos/choices/${group.id}`).expect(200);
  });

  it('adds the service charge at a table only, after the discount, and can take it off', async () => {
    await service(10);
    const tab = await seated(tables[0], [
      add(soup, 5),
      {
        key: newKey(),
        type: 'discount',
        discountKind: 'percent',
        discountValue: 20,
        text: 'Friend',
      },
    ]);
    expect(tab.service).toEqual({ percent: 10, amount: '8' });
    expect([Number(tab.subtotal), Number(tab.total)]).toEqual([100, 88]);
    const counter = newKey('counter');
    const away = await steps(counter, [add(soup)]).expect(200);
    expect(away.body.tab.service).toBeNull();
    await free(counter);
    const off = await steps(tab.key, [
      { key: newKey(), type: 'service', on: false },
    ]).expect(200);
    expect(Number(off.body.tab.total)).toBe(80);
    await steps(tab.key, [{ key: newKey(), type: 'service', on: true }]);
    await pay(tab.key, 88, 88).expect(200);
    const sale = (await call('get', `/pos/sales/${tab.key}`).expect(200)).body;
    expect(sale.lines.at(-1)).toMatchObject({
      name: 'Service charge 10%',
      unitPrice: '8',
    });
    expect([sale.table, sale.guests, Number(sale.subtotal)]).toEqual([
      '1',
      2,
      108,
    ]);
    const [order] = await db.query<any[]>(
      `SELECT total, taxAmount FROM \`order\` WHERE id = ?`,
      [sale.orderId],
    );
    expect(Number(order.total)).toBe(88);
    expect(Number(order.taxAmount)).toBeCloseTo((88 * 5) / 105, 2);
    await service(0);
  });

  it('gives no waiter account to a shop without the point of sale', async () => {
    await db.query(
      `UPDATE shopfeatureoverride SET enabled = 0 WHERE shopId = ? AND featureKey = 'point_of_sale'`,
      [other.shopId],
    );
    await call(
      'post',
      '/auth/branch-users',
      {
        name: 'W',
        email: `w${run}@test.com`,
        password: 'password123',
        role: 'waiter',
        outletId: other.outletId,
      },
      other.token,
    ).expect(400);
  });
});
