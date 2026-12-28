/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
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

describe('Kitchen and bar screens (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let waiter: string;
  let cook: string;
  let soup: number;
  let steak: number;
  let cola: number;
  let menu: number;
  let shiftId: number;
  let tables: number[];
  let kitchen: number;
  let bar: number;
  let drinks: number;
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
  const add = (productId: number, quantity = 1, extra = {}) => ({
    key: newKey('step'),
    type: 'add',
    line: newKey('line'),
    productId,
    quantity,
    ...extra,
  });
  const steps = async (key: string, list: object[]) => {
    const res = await call('post', `/pos/tabs/${key}/steps`, {
      outletId: shop.outletId,
      steps: list,
    }).expect(200);
    expect(res.body.refused).toEqual([]);
    return res.body.tab;
  };
  const seat = async (table: number, list: object[]) => {
    const { body } = await call('post', `/pos/tables/${table}/open`, {
      key: newKey('tab'),
      guests: 2,
    }).expect(200);
    return list.length ? steps(body.key, list) : body;
  };
  const send = async (key: string, token = shop.token) =>
    (await call('post', `/pos/tabs/${key}/send`, {}, token).expect(200)).body;
  const board = async (station?: number, token = shop.token) =>
    (
      await call(
        'get',
        `/pos/kitchen?outletId=${shop.outletId}${station ? `&stationId=${station}` : ''}`,
        undefined,
        token,
      ).expect(200)
    ).body;
  const onScreen = async (station: number, table?: string) =>
    (await board(station)).tickets
      .filter((t: any) => !table || t.tables.some((x: any) => x.name === table))
      .flatMap((t: any) => t.items)
      .filter((i: any) => i.open)
      .map((i: any) => [i.name, i.quantity, i.cancelled, i.changed]);
  const free = (key: string) =>
    call('post', `/pos/tabs/${key}/cancel`, {}).expect(200);
  const clear = async () => {
    const all = (await board()).tickets.flatMap((t: any) => t.items);
    const ids = all.map((i: any) => i.id);
    if (!ids.length) return;
    await call('post', '/pos/kitchen/ready', {
      outletId: shop.outletId,
      ids,
      ready: true,
    }).expect(200);
    await call('post', '/pos/kitchen/seen', {
      outletId: shop.outletId,
      ids,
    }).expect(200);
    await call('post', '/pos/ready/served', {
      outletId: shop.outletId,
      ids,
    }).expect(200);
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
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, `kit-${run}`);
    other = await signUpPosShop(app, db, `kitb-${run}`);
    soup = await addProduct(app, shop.token, 'Soup', 20);
    steak = await addProduct(app, shop.token, 'Steak', 90);
    cola = await addProduct(app, shop.token, 'Cola', 10);
    menu = await addProduct(app, shop.token, 'Evening menu', 100);
    drinks = (
      await call('post', '/collections', { name: 'Drinks' }).expect(201)
    ).body.id;
    await db.query(
      `INSERT INTO productcollection (productId, collectionId) VALUES (?, ?)`,
      [cola, drinks],
    );
    shiftId = await openTill(app, shop);
    await call('put', '/pos/settings', { mode: 'restaurant' }).expect(200);
    waiter = await createStaffToken(
      app,
      shop.token,
      `kit${run}`,
      'waiter',
      shop.outletId,
    );
    cook = await createStaffToken(
      app,
      shop.token,
      `cook${run}`,
      'kitchen',
      shop.outletId,
    );
    const plan = await call('put', '/pos/plan', {
      outletId: shop.outletId,
      floors: [
        {
          name: 'Inside',
          tables: [0, 2, 4, 6].map((x, i) => ({
            name: `${i + 1}`,
            seats: 4,
            shape: 'square',
            x,
            y: 0,
            w: 2,
            h: 2,
          })),
        },
      ],
    }).expect(200);
    tables = plan.body.floors[0].tables.map((t: any) => t.id);
  });
  afterEach(clear);
  afterAll(() => app.close());

  it('does nothing for a shop without a screen', async () => {
    const tab = await seat(tables[0], [add(soup)]);
    const after = await send(tab.key);
    expect(after.lines[0].sent).toBe(0);
    expect((await board()).tickets).toEqual([]);
    await free(tab.key);
  });

  it('keeps the screens, one category on one of them, and only categories of this shop', async () => {
    const save = (stations: object[], token = shop.token) =>
      call('put', '/pos/stations', { stations }, token);
    const s = (name: string, takesRest: boolean, collectionIds: number[]) => ({
      name,
      takesRest,
      collectionIds,
    });
    await save([s('A', true, []), s('B', true, [])]).expect(400);
    await save([s('A', true, [drinks]), s('B', false, [drinks])]).expect(400);
    await save([s('A', true, [drinks])], other.token).expect(404);
    const { body } = await save([
      s('Kitchen', true, []),
      s('Bar', false, [drinks]),
    ]).expect(200);
    [kitchen, bar] = body.map((x: any) => x.id);
    // The id of another shop's screen.
    await save([{ ...s('Mine', true, []), id: kitchen }], other.token).expect(
      404,
    );
  });

  it('sends each item to its own screen, once, even when two press together', async () => {
    const tab = await seat(tables[0], [add(soup, 2), add(cola)]);
    await Promise.all([send(tab.key), send(tab.key, waiter), send(tab.key)]);
    expect(await onScreen(kitchen)).toEqual([['Soup', 2, 0, false]]);
    expect(await onScreen(bar)).toEqual([['Cola', 1, 0, false]]);
    // Only what is new goes the second time.
    const soupLine = tab.lines[0].key;
    await steps(tab.key, [
      { key: newKey('step'), type: 'change', line: soupLine, by: 1 },
    ]);
    const after = await send(tab.key);
    expect(after.lines.map((l: any) => [l.quantity, l.sent])).toEqual([
      [3, 3],
      [1, 1],
    ]);
    expect(await onScreen(kitchen)).toEqual([
      ['Soup', 2, 0, false],
      ['Soup', 1, 0, false],
    ]);
    await free(tab.key);
  });

  it('shows what is taken off after it was sent until a cook has seen it', async () => {
    const tab = await seat(tables[0], [add(soup, 3), add(steak)]);
    await send(tab.key);
    const [soupLine, steakLine] = tab.lines.map((l: any) => l.key);
    await steps(tab.key, [
      { key: newKey('step'), type: 'change', line: soupLine, by: -1 },
      { key: newKey('step'), type: 'change', line: steakLine, by: -1 },
    ]);
    expect(await onScreen(kitchen)).toEqual([
      ['Soup', 2, 1, true],
      ['Steak', 0, 1, true],
    ]);
    const ids = (await board(kitchen)).tickets[0].items.map((i: any) => i.id);
    await call(
      'post',
      '/pos/kitchen/seen',
      { outletId: shop.outletId, ids },
      cook,
    ).expect(200);
    expect(await onScreen(kitchen)).toEqual([['Soup', 2, 1, false]]);
    // Adding one again is a new order for the kitchen.
    await steps(tab.key, [
      { key: newKey('step'), type: 'change', line: soupLine, by: 1 },
    ]);
    await send(tab.key);
    expect(await onScreen(kitchen)).toEqual([
      ['Soup', 2, 1, false],
      ['Soup', 1, 0, false],
    ]);
    await steps(tab.key, [
      { key: newKey('step'), type: 'note', line: soupLine, text: 'no cream' },
    ]);
    const items = (await board(kitchen)).tickets.flatMap((t: any) => t.items);
    expect(
      items.filter((i: any) => i.quantity).map((i: any) => [i.note, i.changed]),
    ).toEqual([
      ['no cream', true],
      ['no cream', true],
    ]);
    const audit = await db.query<RowDataPacket[]>(
      `SELECT action FROM auditlog WHERE shopId = ? AND action = 'pos.sent_item_removed'`,
      [shop.shopId],
    );
    expect(audit).toHaveLength(1);
    // The whole bill goes: everything unfinished is taken off.
    await free(tab.key);
    expect((await onScreen(kitchen)).map((i: any) => i[1])).toEqual([0, 0]);
  });

  it('starts with the first course and rings the next one when it is called', async () => {
    const tab = await seat(tables[1], [
      add(cola),
      add(soup, 1, { course: 1 }),
      add(steak, 1, { course: 2 }),
    ]);
    const sent = await send(tab.key);
    expect(sent.lines.map((l: any) => [l.name, l.later])).toEqual([
      ['Cola', false],
      ['Soup', false],
      ['Steak', true],
    ]);
    const steakItem = async () =>
      (await board(kitchen)).tickets
        .flatMap((t: any) => t.items)
        .find((i: any) => i.name === 'Steak');
    expect((await steakItem()).calledAt).toBeNull();
    await call(
      'post',
      `/pos/tabs/${tab.key}/course`,
      { course: 2 },
      waiter,
    ).expect(200);
    expect((await steakItem()).calledAt).not.toBeNull();
    // Added later to a course that is already going.
    await steps(tab.key, [add(steak, 1, { course: 2 })]);
    const after = await send(tab.key);
    expect(after.lines.every((l: any) => !l.later)).toBe(true);
    await free(tab.key);
  });

  it('puts what was chosen under its item, and on another screen by itself', async () => {
    const res = await call('post', '/pos/choices', {
      name: 'With it',
      minPick: 1,
      maxPick: 3,
      choices: [
        { productId: soup, extraPrice: 0 },
        { productId: cola, extraPrice: 0 },
        { name: 'Well done', extraPrice: 0 },
      ],
      productIds: [menu],
    }).expect(201);
    const picks = res.body
      .find((g: any) => g.name === 'With it')
      .choices.map((c: any) => ({ id: c.id, quantity: 1 }));
    const tab = await seat(tables[0], [add(menu, 2, { picks })]);
    await send(tab.key);
    const items = (await board(kitchen)).tickets[0].items;
    const parent = items.find((i: any) => i.name === 'Evening menu');
    expect(
      items.map((i: any) => [i.name, i.quantity, i.parent, i.with]),
    ).toEqual([
      ['Evening menu', 2, null, null],
      ['Soup', 2, parent.id, null],
      ['Well done', 2, parent.id, null],
    ]);
    expect(
      (await board(bar)).tickets[0].items.map((i: any) => [
        i.name,
        i.quantity,
        i.with,
      ]),
    ).toEqual([['Cola', 2, 'Evening menu']]);
    // The parent is done: so is what is on the same plate.
    await call(
      'post',
      '/pos/kitchen/ready',
      { outletId: shop.outletId, ids: [parent.id], ready: true },
      cook,
    ).expect(200);
    expect(await onScreen(kitchen)).toEqual([]);
    await free(tab.key);
  });

  it('tells the waiter what is ready, and takes a mistake back', async () => {
    const tab = await seat(tables[2], [add(soup, 2)]);
    await send(tab.key);
    const [item] = (await board(kitchen)).tickets[0].items;
    const mark = (ready: boolean) =>
      call(
        'post',
        '/pos/kitchen/ready',
        { outletId: shop.outletId, ids: [item.id], ready },
        cook,
      ).expect(200);
    await mark(true);
    const waiting = async () =>
      (
        await call(
          'get',
          `/pos/ready?outletId=${shop.outletId}`,
          undefined,
          waiter,
        ).expect(200)
      ).body.map((t: any) => [
        t.tables[0].name,
        t.items.map((i: any) => [i.name, i.quantity]),
      ]);
    expect(await waiting()).toEqual([['3', [['Soup', 2]]]]);
    expect((await board(kitchen)).recent).toHaveLength(1);
    await mark(false);
    expect(await waiting()).toEqual([]);
    expect(await onScreen(kitchen)).toEqual([['Soup', 2, 0, false]]);
    await mark(true);
    await call(
      'post',
      '/pos/ready/served',
      { outletId: shop.outletId, ids: [item.id] },
      waiter,
    ).expect(200);
    expect(await waiting()).toEqual([]);
    const now = (await call('get', `/pos/tabs/${tab.key}`).expect(200)).body;
    expect(now.lines[0]).toMatchObject({ sent: 2, ready: 0, served: 2 });
    // It is on the table: marking it again changes nothing.
    await mark(false);
    expect(await onScreen(kitchen)).toEqual([]);
    await free(tab.key);
  });

  it('a split or joined bill neither cooks anything twice nor cancels it', async () => {
    const tab = await seat(tables[0], [add(soup, 3)]);
    await send(tab.key);
    const key = newKey('tab');
    const {
      body: [a, b],
    } = await call('post', `/pos/tabs/${tab.key}/split`, {
      key,
      lines: [{ line: tab.lines[0].key, quantity: 1 }],
    }).expect(200);
    expect([a.lines[0].sent, b.lines[0].sent]).toEqual([2, 1]);
    await send(a.key);
    await send(b.key);
    expect(await onScreen(kitchen)).toEqual([['Soup', 3, 0, false]]);
    // One guest changes their mind: one soup less.
    await steps(b.key, [
      {
        key: newKey('step'),
        type: 'change',
        line: b.lines[0].key,
        by: -1,
      },
    ]);
    expect(await onScreen(kitchen)).toEqual([['Soup', 2, 1, true]]);
    await call('post', `/pos/tabs/${a.key}/join`, { from: b.key }).expect(200);
    await send(a.key);
    expect(await onScreen(kitchen, '1')).toEqual([['Soup', 2, 1, true]]);
    await free(a.key);
  });

  it('a takeaway that is paid at the counter goes to the kitchen by itself, once', async () => {
    const key = newKey('tab');
    await steps(key, [add(soup, 2), add(steak, 1, { course: 2 })]);
    const pay = {
      key: newKey('pay'),
      shiftId,
      method: 'cash',
      amount: 130,
      expectedDue: 130,
    };
    await call('post', `/pos/tabs/${key}/payments`, pay).expect(200);
    await call('post', `/pos/tabs/${key}/payments`, pay).expect(200);
    const { tickets } = await board(kitchen);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].number).toEqual(expect.any(Number));
    expect(
      tickets[0].items.map((i: any) => [i.name, i.quantity, !!i.calledAt]),
    ).toEqual([
      ['Soup', 2, true],
      ['Steak', 1, true],
    ]);
  });

  it('shows orders from delivery apps only when the owner wants, and follows their changes', async () => {
    const order = async (source: string, status: string) => {
      const res = await db.execute(
        `INSERT INTO \`order\` (shopId, outletId, shopOrderNumber, customerName, customerPhone, customerAddress, status, total, source, currency)
         SELECT ?, ?, 90000 + COALESCE(MAX(id), 0), 'App guest', '+971500000009', 'x', ?, 20, ?, 'AED' FROM \`order\` o2`,
        [shop.shopId, shop.outletId, status, source],
      );
      const id = (res as unknown as { insertId: number }).insertId;
      await db.query(
        `INSERT INTO orderitem (orderId, productId, productName, quantity, priceAtPurchase) VALUES (?, ?, 'Soup', 2, 10), (?, ?, 'Cola', 1, 0)`,
        [id, soup, id, cola],
      );
      return id;
    };
    const app1 = await order('talabat', 'confirmed');
    await order('talabat', 'pending');
    const site = await order('website', 'confirmed');
    expect((await board()).tickets).toEqual([]);
    const orders = (which: string) =>
      call('put', '/pos/settings', { kitchenOrders: which }).expect(200);
    await orders('apps');
    // Three screens that look at the same moment make one ticket.
    await Promise.all([board(), board(kitchen), board(bar)]);
    const ofOrder = async () =>
      (await board()).tickets.map((t: any) => [
        t.source,
        t.items.map((i: any) => [i.name, i.quantity, i.cancelled]),
      ]);
    expect(await ofOrder()).toEqual([
      [
        'talabat',
        [
          ['Soup', 2, 0],
          ['Cola', 1, 0],
        ],
      ],
    ]);
    await db.query(
      `UPDATE orderitem SET quantity = 1 WHERE orderId = ? AND productName = 'Soup'`,
      [app1],
    );
    await db.query(
      `DELETE FROM orderitem WHERE orderId = ? AND productName = 'Cola'`,
      [app1],
    );
    await db.query(
      `INSERT INTO orderitem (orderId, productId, productName, quantity, priceAtPurchase) VALUES (?, ?, 'Steak', 1, 0)`,
      [app1, steak],
    );
    expect(await ofOrder()).toEqual([
      [
        'talabat',
        [
          ['Soup', 1, 1],
          ['Cola', 0, 1],
          ['Steak', 1, 0],
        ],
      ],
    ]);
    await db.query(`UPDATE \`order\` SET status = 'cancelled' WHERE id = ?`, [
      app1,
    ]);
    expect((await ofOrder())[0][1].map((i: any) => i[1])).toEqual([0, 0, 0]);
    await clear();
    expect(await ofOrder()).toEqual([]);
    await orders('all');
    expect((await ofOrder()).map((t: any) => t[0])).toEqual(['website']);
    await db.query(
      `UPDATE \`order\` SET status = 'out_for_delivery' WHERE id = ?`,
      [site],
    );
    await board();
    expect(await ofOrder()).toEqual([]);
    await orders('none');
  });

  it('shows no prices and no phone numbers on the screen', async () => {
    const tab = await seat(tables[0], [add(soup)]);
    await send(tab.key);
    const text = JSON.stringify(await board(undefined, cook));
    expect(text).not.toMatch(/price|total|phone/i);
    await free(tab.key);
  });

  it('a removed screen hands its work to the one that gets the rest', async () => {
    const tab = await seat(tables[0], [add(cola)]);
    await send(tab.key);
    await call('put', '/pos/stations', {
      stations: [
        { id: kitchen, name: 'Kitchen', takesRest: true, collectionIds: [] },
      ],
    }).expect(200);
    expect(await onScreen(kitchen)).toEqual([['Cola', 1, 0, false]]);
    await call(
      'get',
      `/pos/kitchen?outletId=${shop.outletId}&stationId=${bar}`,
    ).expect(404);
    await free(tab.key);
  });

  it("does not touch another shop's kitchen", async () => {
    const tab = await seat(tables[0], [add(soup)]);
    await send(tab.key);
    const [item] = (await board()).tickets[0].items;
    for (const path of ['/pos/kitchen/seen', '/pos/ready/served'])
      await call(
        'post',
        path,
        { outletId: other.outletId, ids: [item.id] },
        other.token,
      ).expect(200);
    await call(
      'post',
      '/pos/kitchen/ready',
      { outletId: other.outletId, ids: [item.id], ready: true },
      other.token,
    ).expect(200);
    await call(
      'post',
      '/pos/kitchen/ready',
      { outletId: shop.outletId, ids: [item.id], ready: true },
      other.token,
    ).expect(404);
    await call('post', `/pos/tabs/${tab.key}/send`, {}, other.token).expect(
      404,
    );
    expect((await board()).tickets[0].items[0].readyAt).toBeNull();
    await free(tab.key);
  });
});
