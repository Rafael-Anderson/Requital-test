/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { OrdersService } from '../src/orders/orders.service';
import { PosFinishService } from '../src/pos/pos-finish.service';
import { createStaffToken } from './helpers/staff-login';
import { getShadowStockQuantity } from './helpers/stock';
import {
  addProduct,
  newKey,
  openTill,
  signUpPosShop,
  type PosShop,
} from './helpers/pos';

describe('The till (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let cashier: string;
  let rose: number;
  let vase: number;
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
    shop = await signUpPosShop(app, db, `till-${run}`);
    other = await signUpPosShop(app, db, `tillb-${run}`);
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1 WHERE id = ?`,
      [shop.shopId],
    );
    await db.query(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    rose = await addProduct(app, shop.token, 'Rose', 10);
    vase = await addProduct(app, shop.token, 'Vase', 42.5, {
      trackInventory: true,
    });
    shiftId = await openTill(app, shop);
    cashier = await createStaffToken(
      app,
      shop.token,
      `till${run}`,
      'cashier',
      shop.outletId,
    );
  });
  afterAll(() => app.close());

  it('is not there for a shop that does not have it', async () => {
    await db.query(
      `UPDATE shopfeatureoverride SET enabled = 0 WHERE shopId = ? AND featureKey = 'point_of_sale'`,
      [other.shopId],
    );
    for (const path of ['/pos/start', '/pos/tabs', '/pos/settings'])
      await call('get', path, undefined, other.token).expect(404);
    await db.query(
      `UPDATE shopfeatureoverride SET enabled = 1 WHERE shopId = ? AND featureKey = 'point_of_sale'`,
      [other.shopId],
    );
  });

  it('shows the products with the price an order would use', async () => {
    const res = await call(
      'get',
      `/pos/catalogue?outletId=${shop.outletId}`,
    ).expect(200);
    const found = res.body.products.find((p: any) => p.id === rose);
    expect(Number(found.price)).toBe(10);
    expect(res.body.products.find((p: any) => p.id === vase).stock).toBe(0);
  });

  it('turns a cash sale into one normal, delivered and paid order', async () => {
    const { key, tab } = await newBill([add(rose, 3, { text: 'No paper' })]);
    expect(tab.total).toBe('30');
    expect(await ordersOf(key)).toHaveLength(0);
    const res = await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 30,
      tendered: 50,
      expectedDue: 30,
    }).expect(200);
    expect(res.body.status).toBe('paid');
    expect(res.body.payments[0].change).toBe('20');
    const [order] = await ordersOf(key);
    expect(order).toMatchObject({
      status: 'delivered',
      paymentStatus: 'paid',
      source: 'pos',
      orderType: 'pickup',
      manualPaymentMethod: 'cash',
      customerId: null,
    });
    expect(Number(order.total)).toBe(30);
    expect(Number(order.taxAmount)).toBeCloseTo(1.43, 2);
    const items = await db.query<any[]>(
      `SELECT * FROM orderitem WHERE orderId = ?`,
      [order.id],
    );
    expect(items[0]).toMatchObject({ quantity: 3, note: 'No paper' });
    // It is an order like any other.
    const seen = await call('get', `/orders/${order.id}`).expect(200);
    expect(seen.body.source).toBe('pos');
  });

  it('never takes a price from the till', async () => {
    const key = newKey('bill');
    await steps(key, [{ ...add(rose), price: 1 }]).expect(400);
    const res = await steps(key, [{ ...add(rose), customPrice: 1 }]).expect(
      200,
    );
    expect(res.body.tab.total).toBe('10');
  });

  it('counts a payment once when it is sent many times at once', async () => {
    const { key } = await newBill([add(rose, 2)]);
    const body = {
      key: newKey('pay'),
      method: 'card_terminal',
      amount: 20,
      expectedDue: 20,
      reference: '000123',
    };
    const all = await Promise.all(
      Array.from({ length: 6 }, () => pay(key, body)),
    );
    expect(all.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(await ordersOf(key)).toHaveLength(1);
    const money = await db.query<any[]>(
      `SELECT p.* FROM pospayment p JOIN postab t ON t.id = p.tabId WHERE t.clientKey = ?`,
      [key],
    );
    expect(money).toHaveLength(1);
  });

  it('two tills paying the same bill at the same moment: one of them wins', async () => {
    const { key } = await newBill([add(rose, 2)]);
    const all = await Promise.all(
      ['cash', 'card_terminal'].map((method) =>
        pay(key, { key: newKey('pay'), method, amount: 20, expectedDue: 20 }),
      ),
    );
    expect(all.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ordersOf(key)).toHaveLength(1);
  });

  it('two waiters on one bill never lose or double an item', async () => {
    const line = newKey('line');
    const { key } = await newBill([{ ...add(rose), line }]);
    const plus = Array.from({ length: 8 }, () => ({
      key: newKey('step'),
      type: 'change',
      line,
      by: 1,
    }));
    const extra = Array.from({ length: 4 }, () => add(vase));
    const all = [...plus, ...extra];
    const answers = await Promise.all(
      [...all, ...all].map((s) => steps(key, [s])),
    );
    expect(answers.every((r) => r.status === 200)).toBe(true);
    const tab = (await call('get', `/pos/tabs/${key}`).expect(200)).body;
    expect(tab.lines.find((l: any) => l.key === line).quantity).toBe(9);
    expect(tab.lines.filter((l: any) => l.productId === vase)).toHaveLength(4);
  });

  it('splits one bill over cash and card, and locks it in between', async () => {
    const { key } = await newBill([add(rose, 5)]);
    const first = newKey('pay');
    const half = await pay(key, {
      key: first,
      method: 'cash',
      amount: 20,
      expectedDue: 50,
    }).expect(200);
    expect(half.body).toMatchObject({ status: 'open', paid: '20', due: '30' });
    const late = await steps(key, [add(rose)]).expect(200);
    expect(late.body.refused).toHaveLength(1);
    expect(late.body.tab.total).toBe('50');
    await call('post', `/pos/tabs/${key}/cancel`, {}).expect(409);
    // Taken off again: the bill can be changed.
    await call('post', `/pos/tabs/${key}/payments/${first}/remove`, {
      reason: 'Wrong bill',
    }).expect(200);
    const more = await steps(key, [add(rose)]).expect(200);
    expect(more.body.tab).toMatchObject({ total: '60', due: '60' });
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 20,
      expectedDue: 60,
    }).expect(200);
    await pay(key, {
      key: newKey('pay'),
      method: 'card_terminal',
      amount: 40,
      expectedDue: 40,
    }).expect(200);
    const [order] = await ordersOf(key);
    expect(order.manualPaymentMethod).toBe('split');
    expect(Number(order.total)).toBe(60);
  });

  it('refuses a payment for another amount than the screen showed', async () => {
    const { key } = await newBill([add(rose, 2)]);
    const res = await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 10,
      expectedDue: 10,
    }).expect(409);
    expect(res.body.code).toBe('pos_total_changed');
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 20,
      tendered: 5,
      expectedDue: 20,
    }).expect(400);
  });

  it('finishes a sale whose order could not be made, once', async () => {
    const { key } = await newBill([add(rose)]);
    const orders = app.get(OrdersService);
    const broken = jest
      .spyOn(orders, 'create')
      .mockRejectedValueOnce(new Error('stopped'));
    const body = {
      key: newKey('pay'),
      method: 'cash',
      amount: 10,
      expectedDue: 10,
    };
    const res = await pay(key, body).expect(409);
    expect(res.body.code).toBe('pos_finishing');
    broken.mockRestore();
    expect(await ordersOf(key)).toHaveLength(0);
    await db.query(
      `UPDATE postab SET closedAt = NOW(3) - INTERVAL 5 MINUTE WHERE clientKey = ?`,
      [key],
    );
    await Promise.all([
      app.get(PosFinishService).sweep(shop.shopId),
      pay(key, body),
      call('post', `/pos/tabs/${key}/finish`),
    ]);
    expect(await ordersOf(key)).toHaveLength(1);
    const tab = (await call('get', `/pos/tabs/${key}`)).body;
    expect(tab.status).toBe('paid');
    expect(tab.payments).toHaveLength(1);
  });

  it('warns when the shelf is empty, sells anyway if told to, and takes the stock', async () => {
    const { key } = await newBill([add(vase, 2)]);
    const body = {
      key: newKey('pay'),
      method: 'cash',
      amount: 85,
      expectedDue: 85,
    };
    const res = await pay(key, body).expect(409);
    expect(res.body).toMatchObject({
      code: 'pos_stock',
      details: { short: [{ name: 'Vase', wanted: 2, left: 0 }] },
    });
    await pay(key, { ...body, sellAnyway: true }).expect(200);
    expect(
      await getShadowStockQuantity(db, shop.outletId, { productId: vase }),
    ).toBe(-2);
    await call('patch', '/products/stock/bulk-adjust', {
      outletId: shop.outletId,
      adjustments: [{ productId: vase, delta: 12 }],
    }).expect(200);
  });

  it('warns about one size of a product too', async () => {
    const shirt = await addProduct(app, shop.token, 'Shirt', 90, {
      trackInventory: true,
    });
    await call('put', `/products/${shirt}/options`, {
      options: [{ name: 'Size', values: ['S', 'M'] }],
    }).expect(200);
    const detail = await call('get', `/products/${shirt}`).expect(200);
    const small = detail.body.variants.find((v: any) => v.label === 'S').id;
    const { key, tab } = await newBill([add(shirt, 1, { variantId: small })]);
    const res = await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: Number(tab.total),
      expectedDue: Number(tab.total),
    }).expect(409);
    expect(res.body.details.short).toEqual([
      { name: 'Shirt (S)', wanted: 1, left: 0 },
    ]);
  });

  it('gives a cashier the discount the owner allows, and no more', async () => {
    const line = newKey('line');
    const discount = (kind: string, value: number) => ({
      key: newKey('step'),
      type: 'discount',
      discountKind: kind,
      discountValue: value,
      text: 'Regular',
    });
    const { key } = await newBill(
      [{ ...add(rose, 10), line }, add(rose, 1, { text: 'x' })],
      cashier,
    );
    const no = await steps(key, [discount('percent', 5)], cashier).expect(200);
    expect(no.body.refused[0].message).toContain('Ask a manager');
    await call('put', '/pos/settings', {
      cashierMaxDiscountPercent: 10,
    }).expect(200);
    const refused = await steps(
      key,
      [discount('percent', 11), discount('fixed', 12)],
      cashier,
    ).expect(200);
    expect(refused.body.refused).toHaveLength(2);
    const ok = await steps(key, [discount('fixed', 11)], cashier).expect(200);
    expect(ok.body.tab.total).toBe('99');
    // Taking items off afterwards does not make it a bigger discount.
    const smaller = await steps(
      key,
      [{ key: newKey('step'), type: 'change', line, by: -10 }],
      cashier,
    ).expect(200);
    expect(smaller.body.tab.total).toBe('9');
    // The owner has no limit.
    const owner = await steps(key, [discount('percent', 50)]).expect(200);
    expect(owner.body.tab.total).toBe('5');
    const log = await db.query<any[]>(
      `SELECT action FROM auditlog WHERE shopId = ? AND action = 'pos.discount_given'`,
      [shop.shopId],
    );
    expect(log).toHaveLength(2);
  });

  it('writes down an item that was taken off a bill', async () => {
    const { key, tab } = await newBill([add(rose, 2)]);
    await call('post', `/pos/tabs/${key}/steps`, {
      steps: [
        { key: newKey(), type: 'change', line: tab.lines[0].key, by: -2 },
      ],
    });
    const [row] = await db.query<any[]>(
      `SELECT * FROM auditlog WHERE shopId = ? AND action = 'pos.item_removed' ORDER BY id DESC LIMIT 1`,
      [shop.shopId],
    );
    expect(JSON.stringify(row.after ?? row.afterJson)).toContain('2 x');
  });

  it('uses the shop discount codes and counts their use', async () => {
    const made = await call('post', '/shop/discounts', {
      code: `TILL${run}`,
      type: 'PERCENTAGE',
      value: 20,
    });
    expect(made.body).toMatchObject({ code: expect.any(String) });
    const [code] = await db.query<any[]>(
      `SELECT * FROM discount WHERE shopId = ?`,
      [shop.shopId],
    );
    expect(code).toBeTruthy();
    const { key, tab } = await newBill([
      add(rose, 5),
      {
        key: newKey('step'),
        type: 'discount',
        discountKind: 'code',
        discountCode: `TILL${run}`,
      },
    ]);
    expect(tab.total).toBe('40');
    await pay(key, {
      key: newKey('pay'),
      method: 'other',
      amount: 40,
      expectedDue: 40,
    }).expect(200);
    const [order] = await ordersOf(key);
    expect(order).toMatchObject({ discountId: code.id });
    expect(Number(order.discountAmount)).toBe(10);
    const [after] = await db.query<any[]>(
      `SELECT timesUsed FROM discount WHERE id = ?`,
      [code.id],
    );
    expect(after.timesUsed).toBe(1);
  });

  it('sells an item that is not in the list, if the person may', async () => {
    const custom = () => ({
      key: newKey('step'),
      type: 'add',
      line: newKey('line'),
      customName: 'Hand-tied bunch',
      customPrice: 150,
    });
    const key = newKey('bill');
    const no = await steps(key, [custom()], cashier).expect(200);
    expect(no.body.refused).toHaveLength(1);
    const yes = await steps(key, [custom()]).expect(200);
    expect(yes.body.tab.total).toBe('150');
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 150,
      expectedDue: 150,
    }).expect(200);
    const [order] = await ordersOf(key);
    const [item] = await db.query<any[]>(
      `SELECT productName FROM orderitem WHERE orderId = ?`,
      [order.id],
    );
    expect(item.productName).toBe('Hand-tied bunch');
  });

  it('puts the sale on a customer', async () => {
    const { key, tab } = await newBill([
      add(rose),
      {
        key: newKey('step'),
        type: 'customer',
        customerName: 'Mona',
        customerPhone: '0501112233',
      },
    ]);
    expect(tab.customer.name).toBe('Mona');
    const found = await call('get', '/pos/customers?search=1112233').expect(
      200,
    );
    expect(found.body[0].id).toBe(tab.customer.id);
    await pay(key, {
      key: newKey('pay'),
      method: 'cash',
      amount: 10,
      expectedDue: 10,
    }).expect(200);
    const [order] = await ordersOf(key);
    expect(order).toMatchObject({
      customerId: tab.customer.id,
      customerName: 'Mona',
    });
  });

  it('refunds over the counter once, puts the stock back, and shows it on the receipt', async () => {
    const { key } = await newBill([add(vase, 3)]);
    await pay(key, {
      key: newKey('pay'),
      method: 'card_terminal',
      amount: 127.5,
      expectedDue: 127.5,
    }).expect(200);
    const before = await getShadowStockQuantity(db, shop.outletId, {
      productId: vase,
    });
    const sale = (await call('get', `/pos/sales/${key}`).expect(200)).body;
    expect(sale).toMatchObject({
      total: '127.5',
      payments: [{ method: 'card_terminal' }],
    });
    const body = {
      key: newKey('refund'),
      items: [{ orderItemId: sale.lines[0].id, quantity: 1 }],
      reason: 'changed_mind',
      method: 'cash',
      shiftId,
    };
    await call('post', `/pos/sales/${key}/refund`, body, cashier).expect(403);
    const both = await Promise.all([
      call('post', `/pos/sales/${key}/refund`, body),
      call('post', `/pos/sales/${key}/refund`, body),
    ]);
    expect(both.map((r) => r.status)).toContain(200);
    const again = await call('post', `/pos/sales/${key}/refund`, body).expect(
      200,
    );
    expect(again.body.amount).toBe('42.5');
    expect(
      await getShadowStockQuantity(db, shop.outletId, { productId: vase }),
    ).toBe((before ?? 0) + 1);
    const after = (await call('get', `/pos/sales/${key}`)).body;
    expect(after.refunds).toHaveLength(1);
    expect(after.lines[0].returned).toBe(1);
    // More than was sold is refused, and leaves nothing behind.
    await call('post', `/pos/sales/${key}/refund`, {
      ...body,
      key: newKey('refund'),
      items: [{ orderItemId: sale.lines[0].id, quantity: 9 }],
    }).expect(400);
    expect((await call('get', `/pos/sales/${key}`)).body.refunds).toHaveLength(
      1,
    );
  });

  it('lists the finished sales and finds one by its number', async () => {
    const list = await call(
      'get',
      `/pos/sales?outletId=${shop.outletId}`,
    ).expect(200);
    expect(list.body.sales.length).toBeGreaterThan(5);
    const one = list.body.sales[0];
    const found = await call(
      'get',
      `/pos/sales?outletId=${shop.outletId}&search=%23${one.number}`,
    ).expect(200);
    expect(found.body.sales.map((s: any) => s.key)).toContain(one.key);
  });

  it('keeps shops and branches apart', async () => {
    const { key } = await newBill([add(rose)]);
    for (const path of [
      `/pos/tabs/${key}`,
      `/pos/tabs?outletId=${shop.outletId}`,
      `/pos/catalogue?outletId=${shop.outletId}`,
      `/pos/sales?outletId=${shop.outletId}`,
    ])
      await call('get', path, undefined, other.token).expect(404);
    // The same key in another shop is another bill.
    await call(
      'post',
      `/pos/tabs/${key}/steps`,
      { outletId: other.outletId, steps: [add(rose)] },
      other.token,
    ).expect(200, /does not belong/);
    const second = await db.query<any>(
      `INSERT INTO outlet (shopId, name) VALUES (?, 'Second')`,
      [shop.shopId],
    );
    const elsewhere = newKey('bill');
    await call('post', `/pos/tabs/${elsewhere}/steps`, {
      outletId: second.insertId,
      steps: [add(rose)],
    }).expect(200);
    await call('get', `/pos/tabs/${elsewhere}`, undefined, cashier).expect(404);
    await call(
      'get',
      `/pos/tabs?outletId=${second.insertId}`,
      undefined,
      cashier,
    ).expect(404);
    await pay(
      elsewhere,
      { key: newKey('pay'), method: 'cash', amount: 10, expectedDue: 10 },
      cashier,
    ).expect(404);
  });
});
