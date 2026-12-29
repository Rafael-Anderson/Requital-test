/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { FeaturesService } from '../src/features/features.service';
import { createStaffToken } from './helpers/staff-login';
import { addProduct, newKey, signUpPosShop, type PosShop } from './helpers/pos';

describe('Practice mode at the till (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let cashier: string;
  let cake: number;
  let shirt: number;
  let tables: string[];
  const run = Date.now();

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    {
      body,
      token = shop.token,
      practice = true,
    }: { body?: object; token?: string; practice?: boolean } = {},
  ) => {
    let r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    if (practice) r = r.set('X-Practice', '1');
    return body ? r.send(body) : r;
  };
  const start = (kind: string, token = shop.token) =>
    call('post', '/pos/practice', {
      body: { kind, outletId: shop.outletId },
      token,
      practice: false,
    });
  const clear = () =>
    call('delete', '/pos/practice', { practice: false }).expect(200);
  const practiceId = async (shopId = shop.shopId) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT id FROM shop WHERE practiceOfShopId = ?`,
        [shopId],
      )
    )[0]?.id as number | undefined;

  // Every row of the shop in every table that has a shopId, plus its stock and bills.
  async function everything(shopId: number) {
    const out: Record<string, string> = {};
    for (const table of tables) {
      if (table === 'auditlog') continue;
      const rows = await db.query<RowDataPacket[]>(
        // The server sends its own waiting emails meanwhile, so for those only which there are.
        `SELECT ${table === 'job' ? 'id' : '*'} FROM \`${table}\` WHERE shopId = ?`,
        [shopId],
      );
      if (rows.length) out[table] = JSON.stringify(rows);
    }
    out.shop = JSON.stringify(
      await db.query(`SELECT * FROM shop WHERE id = ?`, [shopId]),
    );
    out.stock = JSON.stringify(
      await db.query(
        `SELECT s.* FROM outletingredientstock s JOIN outlet o ON o.id = s.outletId WHERE o.shopId = ? ORDER BY s.ingredientId`,
        [shopId],
      ),
    );
    return out;
  }

  async function openPracticeTill(token = shop.token) {
    const { body } = await call('get', '/pos/start', { token }).expect(200);
    const outletId = body.outlets[0].id as number;
    const tills = await call('get', `/pos/tills?outletId=${outletId}`, {
      token,
    }).expect(200);
    const opened = await call('post', '/pos/shifts', {
      token,
      body: { key: newKey('open'), tillId: tills.body[0].id, openingCash: 100 },
    }).expect(200);
    return {
      start: body,
      outletId,
      shiftId: opened.body.find((t: any) => t.shift).shift.id as number,
    };
  }
  const add = (productId: number, quantity = 1, extra = {}) => ({
    key: newKey('step'),
    type: 'add',
    line: newKey('line'),
    productId,
    quantity,
    ...extra,
  });
  async function sell(
    at: { outletId: number; shiftId: number },
    steps: object[],
    token = shop.token,
  ) {
    const key = newKey('tab');
    const res = await call('post', `/pos/tabs/${key}/steps`, {
      token,
      body: { outletId: at.outletId, steps },
    }).expect(200);
    expect(res.body.refused).toEqual([]);
    const due = Number(res.body.tab.due ?? res.body.tab.total);
    const paid = await call('post', `/pos/tabs/${key}/payments`, {
      token,
      body: {
        key: newKey('pay'),
        shiftId: at.shiftId,
        method: 'cash',
        amount: due,
        expectedDue: due,
      },
    });
    expect([paid.status, paid.body.status]).toEqual([200, 'paid']);
    return paid.body;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    db = app.get(DatabaseService);
    tables = (
      await db.query<RowDataPacket[]>(
        `SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'shopId'`,
      )
    ).map((r) => r.t as string);
    shop = await signUpPosShop(app, db, `practice-${run}`);
    other = await signUpPosShop(app, db, `practice-other-${run}`);
    cake = await addProduct(app, shop.token, 'Cake', 40, {
      trackInventory: true,
      barcode: '6291041500213',
    });
    shirt = await addProduct(app, shop.token, 'Shirt', 90);
    await db.query(
      `UPDATE outletingredientstock s JOIN ingredient i ON i.id = s.ingredientId SET s.stockQuantity = 7 WHERE i.shadowProductId = ?`,
      [cake],
    );
    await db.query(
      `INSERT IGNORE INTO outletingredientstock (outletId, ingredientId, stockQuantity) SELECT ?, id, 7 FROM ingredient WHERE shadowProductId = ?`,
      [shop.outletId, cake],
    );
    cashier = await createStaffToken(
      app,
      shop.token,
      `pr${run}`,
      'cashier',
      shop.outletId,
    );
  });
  afterAll(async () => {
    await clear();
    await app.close();
  });

  it('is empty until a manager sets it up, and only a manager can', async () => {
    const res = await call('get', '/pos/start', { token: cashier }).expect(409);
    expect(res.body.code).toBe('practice_empty');
    await start('own', cashier).expect(403);
    await call('delete', '/pos/practice', {
      token: cashier,
      practice: false,
    }).expect(403);
    const state = await call('get', '/pos/practice', {
      token: cashier,
      practice: false,
    }).expect(200);
    expect(state.body).toMatchObject({ kind: null, mayManage: false });
  });

  it("sells the shop's own products without touching anything real", async () => {
    const before = await everything(shop.shopId);
    await start('own').expect(200);
    await start('counter').expect(409);
    const at = await openPracticeTill(cashier);
    expect(at.start).toMatchObject({ practice: 'own', currency: 'AED' });
    expect(at.outletId).not.toBe(shop.outletId);

    const list = await call('get', `/pos/catalogue?outletId=${at.outletId}`, {
      token: cashier,
    }).expect(200);
    const real = await call('get', `/pos/catalogue?outletId=${shop.outletId}`, {
      practice: false,
    }).expect(200);
    const shape = (b: any) =>
      b.products.map((p: any) => [p.name, p.price, p.stock, p.barcode]);
    expect(shape(list.body)).toEqual(shape(real.body));
    expect(shape(list.body)).toHaveLength(2);
    expect(list.body.categories.map((c: any) => c.name)).toEqual(['General']);
    const copy = list.body.products.find((p: any) => p.name === 'Cake');
    expect(copy.id).not.toBe(cake);

    const sale = await sell(at, [add(copy.id, 2)], cashier);
    expect(sale.order.number).toBe(1);
    const left = await call('get', `/pos/catalogue?outletId=${at.outletId}`);
    expect(left.body.products.find((p: any) => p.name === 'Cake').stock).toBe(
      5,
    );

    expect(await everything(shop.shopId)).toEqual(before);
    const day = await call('get', `/pos/day?outletId=${shop.outletId}`, {
      practice: false,
    }).expect(200);
    expect(day.body.shifts).toEqual([]);
    const orders = await request(app.getHttpServer())
      .get('/orders')
      .set('Authorization', `Bearer ${shop.token}`)
      .set('X-Practice', '1')
      .expect(200);
    expect(orders.body.data ?? orders.body).toHaveLength(0);
  });

  it('keeps real and practice ids apart, both ways and between shops', async () => {
    const at = await openIds();
    // A real product in practice, a practice product for real, and another shop's practice.
    for (const [productId, outletId, practice, token] of [
      [shirt, at.outletId, true, shop.token],
      [at.productId, shop.outletId, false, shop.token],
    ] as const) {
      const res = await call('post', `/pos/tabs/${newKey('tab')}/steps`, {
        practice,
        token,
        body: { outletId, steps: [add(productId)] },
      });
      if (res.status === 200) expect(res.body.refused).toHaveLength(1);
      else expect([400, 404]).toContain(res.status);
    }
    await call('get', `/pos/catalogue?outletId=${at.outletId}`, {
      practice: false,
    }).expect(404);
    await call('get', `/pos/catalogue?outletId=${shop.outletId}`).expect(404);
    await call('get', `/pos/catalogue?outletId=${at.outletId}`, {
      token: other.token,
    }).expect(409);
  });
  async function openIds() {
    const { body } = await call('get', '/pos/start').expect(200);
    const outletId = body.outlets[0].id as number;
    const list = await call('get', `/pos/catalogue?outletId=${outletId}`);
    return { outletId, productId: list.body.products[0].id as number };
  }

  it('is not a shop anywhere else: no public page, no sweep, no list', async () => {
    const id = (await practiceId())!;
    const [row] = await db.query<RowDataPacket[]>(
      `SELECT subdomain, published FROM shop WHERE id = ?`,
      [id],
    );
    expect(Boolean(row.published)).toBe(false);
    await request(app.getHttpServer())
      .get(`/public/${encodeURIComponent(row.subdomain as string)}/products`)
      .expect(404);
    expect(
      await app.get(FeaturesService).enabledShopIds('point_of_sale'),
    ).not.toContain(id);
  });

  it('stops with the switch of the real shop', async () => {
    await db.query(
      `UPDATE shopfeatureoverride SET enabled = 0 WHERE shopId = ? AND featureKey = 'point_of_sale'`,
      [shop.shopId],
    );
    try {
      await call('get', '/pos/start').expect(404);
    } finally {
      await db.query(
        `UPDATE shopfeatureoverride SET enabled = 1 WHERE shopId = ? AND featureKey = 'point_of_sale'`,
        [shop.shopId],
      );
    }
  });

  it('one button clears it, to the last row, and nothing real goes with it', async () => {
    const before = await everything(shop.shopId);
    const id = (await practiceId())!;
    // A refund and a bill that is still open, so every kind of row is there.
    const at = await openIds();
    const tills = await call('get', `/pos/tills?outletId=${at.outletId}`);
    const key = (await call('get', `/pos/sales?outletId=${at.outletId}&page=1`))
      .body.sales[0].key as string;
    const sale = (await call('get', `/pos/sales/${key}`)).body;
    await call('post', `/pos/sales/${key}/refund`, {
      body: {
        key: newKey('refund'),
        items: [{ orderItemId: sale.lines[0].id, quantity: 1 }],
        reason: 'damaged',
        method: 'cash',
        shiftId: tills.body.find((t: any) => t.shift).shift.id,
      },
    }).expect(200);
    await call('post', `/pos/tabs/${newKey('tab')}/steps`, {
      body: { outletId: at.outletId, steps: [add(at.productId)] },
    }).expect(200);
    await clear();
    for (const table of tables)
      expect([
        table,
        (
          await db.query<RowDataPacket[]>(
            `SELECT COUNT(*) AS n FROM \`${table}\` WHERE shopId = ?`,
            [id],
          )
        )[0].n,
      ]).toEqual([table, 0]);
    expect(await practiceId()).toBeUndefined();
    expect(await everything(shop.shopId)).toEqual(before);
    await clear();
    await call('get', '/pos/start').expect(409);
  });
  it('a sample restaurant: tables, set menus, a kitchen and a bar', async () => {
    await start('restaurant').expect(200);
    const at = await openPracticeTill();
    expect(at.start).toMatchObject({
      practice: 'restaurant',
      mode: 'restaurant',
      shopName: 'Sample restaurant',
    });
    expect(at.start.stations.map((s: any) => s.name)).toEqual([
      'Kitchen',
      'Bar',
    ]);
    const plan = await call('get', `/pos/plan?outletId=${at.outletId}`);
    expect(plan.body.floors.map((f: any) => f.tables.length)).toEqual([12, 4]);
    const { body: list } = await call(
      'get',
      `/pos/catalogue?outletId=${at.outletId}`,
    );
    const find = (name: string) =>
      list.products.find((p: any) => p.name === name);
    const menu = find('Lunch menu');
    const picks = menu.choices.map((id: number) => {
      const group = list.choices.find((c: any) => c.id === id);
      return { id: group.choices[0].id, quantity: 1 };
    });
    const table = plan.body.floors[0].tables[0];
    const opened = await call('post', `/pos/tables/${table.id}/open`, {
      body: { key: newKey('tab'), guests: 2 },
    }).expect(200);
    const key = opened.body.key as string;
    const res = await call('post', `/pos/tabs/${key}/steps`, {
      body: {
        outletId: at.outletId,
        steps: [add(menu.id, 1, { picks }), add(find('Karak tea').id, 2)],
      },
    }).expect(200);
    expect(res.body.refused).toEqual([]);
    expect(Number(res.body.tab.total)).toBe(81);
    await call('post', `/pos/tabs/${key}/send`, { body: {} }).expect(200);
    const board = await call('get', `/pos/kitchen?outletId=${at.outletId}`);
    expect(board.body.tickets.length).toBeGreaterThan(0);
    const real = await call('get', `/pos/kitchen?outletId=${shop.outletId}`, {
      practice: false,
    }).expect(200);
    expect(real.body.tickets).toEqual([]);
    await clear();
  });

  it('a sample counter: counted stock and sizes', async () => {
    await start('counter').expect(200);
    const at = await openPracticeTill();
    const { body: list } = await call(
      'get',
      `/pos/catalogue?outletId=${at.outletId}`,
    );
    const tshirt = list.products.find((p: any) => p.name === 'Cotton T-shirt');
    expect(
      tshirt.variants.map((v: any) => [v.label, Number(v.price), v.stock]),
    ).toEqual([
      ['S', 90, 10],
      ['M', 94, 10],
      ['L', 98, 10],
      ['XL', 102, 10],
    ]);
    const candle = list.products.find((p: any) => p.name === 'Scented candle');
    await sell(at, [
      add(candle.id),
      add(tshirt.id, 1, { variantId: tshirt.variants[0].id }),
    ]);
  });
});
