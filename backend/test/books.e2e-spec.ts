import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { noteForBooks } from '../src/books/book-note';
import { DatabaseService } from '../src/database/database.service';
import { booksOf, dubaiDay, plusDays } from './helpers/books';
import { newKey } from './helpers/pos';
import { createStaff } from './helpers/staff-login';
import { bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

jest.setTimeout(240000);

// Double entry from what the shop does, against a real database. Every rule says what it
// moves: debit is above zero, credit below.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument */
describe('The books (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  let b: W5Shop;
  let books: ReturnType<typeof booksOf>;
  let other: ReturnType<typeof booksOf>;
  let today: string;
  let rose: number;
  let roseItem: number;
  let till: number;
  let shift: number;
  let customer: number;
  const call: ReturnType<typeof booksOf>['call'] = (...x) => books.call(...x);
  const change: ReturnType<typeof booksOf>['change'] = (x) => books.change(x);
  const sql = (q: string, params: (string | number)[] = []) =>
    db.query<RowDataPacket[]>(q, params);

  const order = (quantity = 1, extra: object = {}) =>
    f.adminOrder(a, [{ productId: rose, quantity }], extra as never);
  const bill = async (steps: object[]) => {
    const key = newKey('bill');
    const res = await call(
      'post',
      `/pos/tabs/${key}/steps`,
      { outletId: a.outletId, steps },
      200,
    );
    return { key, due: Number(res.tab.due ?? res.tab.total) };
  };
  const add = (productId = rose, quantity = 1, extra: object = {}) => ({
    key: newKey('step'),
    type: 'add',
    line: newKey('line'),
    productId,
    quantity,
    ...extra,
  });
  const pay = (key: string, extra: object) =>
    call(
      'post',
      `/pos/tabs/${key}/payments`,
      { key: newKey('pay'), shiftId: shift, ...extra },
      200,
    );
  const orderOf = async (key: string) =>
    (
      await sql(
        `SELECT o.id FROM \`order\` o JOIN postab t ON t.id = o.posTabId WHERE t.clientKey = ?`,
        [key],
      )
    )[0].id as number;

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    await app.listen(0);
    f = makeFixtures(app, db);
    a = await f.setupShop('bk-a');
    b = await f.setupShop('bk-b');
    books = booksOf(app, db, a);
    other = booksOf(app, db, b);
    today = dubaiDay();
    for (const s of [a, b])
      await db.execute(
        `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
        [s.shopId],
      );
    await db.execute(
      `UPDATE shop SET currency = 'AED', taxInclusive = 0, timezone = 'Asia/Dubai' WHERE id IN (?, ?)`,
      [a.shopId, b.shopId],
    );
    for (const k of ['books', 'buying_plus', 'company_sales', 'point_of_sale'])
      await books.flag(k);
    await other.flag();
    rose = (await f.createProduct(a, { price: 100, costPrice: 40 })).id;
    customer = Number(
      (
        (await db.query(
          `INSERT INTO customer (shopId, name, phone) VALUES (?, 'Mona', '+971501112233')`,
          [a.shopId],
        )) as unknown as { insertId: number }
      ).insertId,
    );
  });
  afterAll(() => app.close());

  describe('the start', () => {
    it('answers 404 while it is off, and says nothing of another shop', async () => {
      const c = await f.setupShop('bk-off');
      const none = booksOf(app, db, c);
      await none.call('get', '/books/state', undefined, 404);
      await none.call('get', '/books/overview', undefined, 404);
      await none.call('post', '/books/expenses', {}, 400);
    });

    it('writes nothing before somebody started, and everything after the first day', async () => {
      await f.stockIngredient(a, (await f.createIngredient(a, 'Ribbon')).id, 1);
      await f.stockedProduct(a, 0);
      const early = await order(1);
      expect(
        await sql(`SELECT id FROM bookevent WHERE shopId = ?`, [a.shopId]),
      ).toHaveLength(0);
      const state = await call('get', '/books/state');
      expect(state).toMatchObject({ active: false, today });
      await call('post', '/books/expenses', expense(), 409);

      // Three days ago, and the order of today is found by itself.
      const typed = { bank: 5000, tills: 100, capital: 3000, tax: 250 };
      const p = await books.start(plusDays(today, -3), typed);
      expect(p.items.find((i: any) => i.key === 'bank').amount).toBe('5000');
      await books.run();
      expect(await books.problems()).toEqual([]);
      const has = await books.balances();
      expect(has).toMatchObject({
        bank: 5000,
        cash: 100,
        capital: -3000,
        tax_due: -250,
      });
      expect(
        await sql(
          `SELECT state FROM bookevent WHERE shopId = ? AND source = 'order' AND sourceId = ?`,
          [a.shopId, early.id],
        ),
      ).toEqual([expect.objectContaining({ state: 'nothing' })]);
    });

    it('does not start twice, or on figures that changed', async () => {
      const dto = { startDate: plusDays(today, -1), ...zero() };
      const p = await other.call('post', '/books/start/preview', dto, 200);
      await other.call(
        'post',
        '/books/start',
        { ...dto, bank: 1, seen: p.seen },
        409,
      );
      const both = await Promise.allSettled([
        other.call('post', '/books/start', { ...dto, seen: p.seen }, 200),
        other.call('post', '/books/start', { ...dto, seen: p.seen }, 200),
      ]);
      expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    });
  });

  const zero = () => ({
    bank: 0,
    tills: 0,
    safe: 0,
    card: 0,
    tax: 0,
    staff: 0,
    loans: 0,
    capital: 0,
  });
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

  describe('orders', () => {
    it('receives stock, sells it, and takes the cost at the average', async () => {
      const [i] = await sql(
        `SELECT id FROM ingredient WHERE shadowProductId = ?`,
        [rose],
      );
      if (i) roseItem = i.id as number;
      expect(
        await change(async () => {
          await call('post', '/products/stock/adjust', {
            productId: rose,
            outletId: a.outletId,
            delta: 50,
            reason: 'received',
          });
        }),
      ).toEqual({ stock: 2000, unbilled: -2000 });
      roseItem = (await f.shadowIngredientId(rose))!;
      const o = await order(2);
      // Placed and not paid: nothing has happened yet for the books.
      expect(await change(() => f.advance(a, o.id, 'confirmed'))).toEqual({});
      // Delivered without money: owed to the shop.
      expect(await change(() => finish(o.id))).toEqual({
        receivable: 210,
        sales: -200,
        tax_out: -10,
        cogs: 80,
        stock: -80,
      });
      const owed = await call('get', '/books/owed-to-you');
      expect(JSON.stringify(owed)).toContain('210');
    });
    const finish = async (id: number) => {
      for (const s of ['preparing', 'out_for_delivery', 'delivered'])
        await f.setStatus(a, id, s);
    };

    it('holds money that came before the delivery', async () => {
      const o = await order(1);
      expect(await change(() => paidByCard(o.id, 105))).toEqual({
        gateway: 105,
        prepaid_sales: -105,
      });
      await f.setStatus(a, o.id, 'confirmed');
      expect(await change(() => finish(o.id))).toEqual({
        prepaid_sales: 105,
        sales: -100,
        tax_out: -5,
        cogs: 40,
        stock: -40,
      });
      // One goes back to stock and the money to the card company.
      expect(
        await change(() =>
          call('post', `/orders/${o.id}/returns`, {
            items: [{ orderItemId: lastItem, quantity: 1 }],
            reason: 'changed_mind',
          }),
        ),
      ).toEqual({
        returns: 100,
        tax_out: 5,
        prepaid_sales: -105,
        cogs: -40,
        stock: 40,
      });
      // The card company did not take it. Until somebody gives it back it is owed.
      const [r] = await sql(`SELECT id FROM orderreturn WHERE orderId = ?`, [
        o.id,
      ]);
      expect(
        await change(() =>
          call('post', `/orders/${o.id}/returns/${r.id}/mark-refunded`, {
            note: 'In their dashboard',
          }),
        ),
      ).toEqual({ prepaid_sales: 105, gateway: -105 });
    });
    let lastItem = 0;
    // The payment service itself is tested elsewhere; here only what it leaves behind.
    const paidByCard = async (id: number, amount: number) => {
      lastItem = (await f.orderItems(id))[0].id as number;
      await db.transaction(async (conn) => {
        const [r] = await conn.query(
          `INSERT INTO paymenttransaction (orderId, gateway, gatewayReference, providerChargeReference, amount, status, currency) VALUES (?, 'stripe', ?, ?, ?, 'paid', 'AED')`,
          [id, `cs_${id}`, `pi_${id}`, amount],
        );
        await conn.query(
          `UPDATE \`order\` SET paymentStatus = 'paid', paidAmount = ? WHERE id = ?`,
          [amount, id],
        );
        await noteForBooks(
          conn,
          a.shopId,
          'order',
          id,
          `paid:${(r as { insertId: number }).insertId}`,
        );
      });
    };

    it('gives everything back when an order is cancelled', async () => {
      const o = await order(1);
      await paidByCard(o.id, 105);
      await f.setStatus(a, o.id, 'confirmed');
      await books.run();
      // Cancelled and not paid back yet: still owed to the customer.
      expect(
        await change(async () => {
          await f.cancelOrder(a, o.id);
        }),
      ).toEqual({});
      expect(
        await change(() =>
          call(
            'post',
            `/orders/${o.id}/money-back`,
            { how: 'by_hand', amount: '105', note: 'By bank' },
            201,
          ),
        ),
      ).toEqual({ prepaid_sales: 105, gateway: -105 });
    });
  });

  describe('the till', () => {
    it('opens, sells for cash, rounds, pays out and closes short', async () => {
      const [t] = await call('get', `/pos/tills?outletId=${a.outletId}`);
      till = t.id;
      // The drawer had 100 in the opening balances, and starts with 150.
      expect(
        await change(async () => {
          const res = await call(
            'post',
            '/pos/shifts',
            { key: newKey('open'), tillId: till, openingCash: 150 },
            200,
          );
          shift = res[0].shift.id;
        }),
      ).toEqual({ cash: 50, safe: -50 });
      const one = await bill([add()]);
      expect(one.due).toBe(105);
      expect(
        await change(() =>
          pay(one.key, { method: 'cash', amount: 105, expectedDue: 105 }),
        ),
      ).toEqual({
        cash: 105,
        sales: -100,
        tax_out: -5,
        cogs: 40,
        stock: -40,
      });
      const two = await bill([add()]);
      expect(
        await change(() =>
          pay(two.key, {
            method: 'card_terminal',
            amount: 105,
            expectedDue: 105,
          }),
        ),
      ).toMatchObject({ gateway: 105 });
      expect(
        await change(() =>
          call(
            'post',
            `/pos/shifts/${shift}/moves`,
            {
              key: newKey('move'),
              direction: 'out',
              amount: 20,
              reason: 'Milk',
            },
            200,
          ),
        ),
      ).toEqual({ cash: -20, safe: 20 });
    });

    it('sells a gift card as a debt, and a gift card pays a bill', async () => {
      const card = (
        await f.createProduct(a, {
          price: 50,
          isGiftCard: true,
          giftCardDenominations: [50],
          trackInventory: false,
        })
      ).id;
      await f.publish(a);
      const sold = (
        await f.storefrontOrder(
          a,
          [{ productId: card, quantity: 1, giftCardAmount: 50 }],
          { customerEmail: 'mona@example.com' },
        )
      ).body as { id: number };
      const [so] = await sql(
        `SELECT id, total, taxAmount FROM \`order\` WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
        [a.shopId],
      );
      expect(sold).toBeTruthy();
      const total = Number(so.total);
      expect(
        await change(async () => {
          await f.advance(a, so.id as number, 'delivered');
        }),
      ).toEqual({
        receivable: total,
        gift_cards: -50,
        ...(total > 50 && { tax_out: 50 - total }),
      });
      const [g] = await sql(
        `SELECT id, code FROM giftcard WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
        [a.shopId],
      );
      const used = await bill([add()]);
      expect(
        await change(async () => {
          await pay(used.key, {
            method: 'gift_card',
            giftCode: g.code as string,
            amount: 50,
            expectedDue: 105,
          });
          await pay(used.key, { method: 'cash', amount: 55, expectedDue: 55 });
        }),
      ).toEqual({
        gift_cards: 50,
        cash: 55,
        sales: -100,
        tax_out: -5,
        cogs: 40,
        stock: -40,
      });
      // Back to the card first, the rest in cash.
      const id = await orderOf(used.key);
      const item = (await f.orderItems(id))[0].id as number;
      const back = await change(() =>
        call(
          'post',
          `/pos/sales/${used.key}/refund`,
          {
            key: newKey('refund'),
            method: 'cash',
            shiftId: shift,
            reason: 'wrong_item',
            items: [{ orderItemId: item, quantity: 1 }],
          },
          200,
        ),
      );
      expect(back).toEqual({
        returns: 100,
        tax_out: 5,
        gift_cards: -50,
        cash: -55,
        cogs: -40,
        stock: 40,
      });
    });

    it('counts store credit as money owed, and takes it as a payment', async () => {
      expect(
        await change(() =>
          call('post', `/customers/${customer}/store-credit/adjustments`, {
            direction: 'grant',
            amount: '30',
            currency: 'AED',
            reason: 'Sorry for the delay',
          }),
        ),
      ).toEqual({ discounts: 30, store_credit: -30 });
      const t = await bill([
        add(),
        { key: newKey('step'), type: 'customer', customerId: customer },
      ]);
      expect(
        await change(async () => {
          await pay(t.key, {
            method: 'store_credit',
            amount: 30,
            expectedDue: 105,
          });
          await pay(t.key, { method: 'cash', amount: 75, expectedDue: 75 });
        }),
      ).toMatchObject({ store_credit: 30, cash: 75, sales: -100, tax_out: -5 });
    });

    it('books what is missing when the till is counted', async () => {
      const report = await call('get', `/pos/shifts/${shift}`);
      const cash = report.methods.find((m: any) => m.method === 'cash');
      const should = Number(cash.expected);
      expect(
        await change(() =>
          call(
            'post',
            `/pos/shifts/${shift}/close`,
            { counts: [{ method: 'cash', counted: should - 4 }] },
            200,
          ),
        ),
      ).toMatchObject({ cash: -4, cash_diff: 4 });
      expect((await books.balances()).cash).toBe(should - 4);
    });
  });

  describe('buying', () => {
    let supplier: number;
    let po: any;
    it('receives, bills with another price, and pays', async () => {
      supplier = (
        await call('post', '/suppliers', {
          name: `S ${f.uniq()}`,
          currency: 'AED',
        })
      ).id;
      const lily = (await f.createIngredient(a, 'Lily')).id;
      po = await call('post', '/purchase-orders', {
        supplierId: supplier,
        outletId: a.outletId,
        lines: [{ ingredientId: lily, quantity: 10, unitPrice: 6, taxRate: 5 }],
      });
      await call('post', `/buying/orders/${po.id}/send`, { how: 'print' }, 200);
      expect(
        await change(() =>
          call('post', `/purchase-orders/${po.id}/receive`, {
            lines: [{ lineId: po.lines[0].id, quantity: 10 }],
          }),
        ),
      ).toEqual({ stock: 60, unbilled: -60 });
      expect(
        await change(() =>
          call(
            'post',
            `/buying/orders/${po.id}/costs`,
            {
              kind: 'freight',
              amount: 15,
              splitBy: 'value',
            },
            200,
          ),
        ),
      ).toEqual({ stock: 15, unbilled: -15 });
      let billId = 0;
      expect(
        await change(async () => {
          const d = await call('post', '/buying/bills', {
            supplierId: supplier,
            kind: 'bill',
            billDate: today,
            currency: 'AED',
            supplierNumber: 'INV-1',
            lines: [
              {
                poLineId: po.lines[0].id,
                description: 'Lily',
                quantity: 10,
                unitPrice: 6.5,
                taxKind: 'standard',
                taxRate: 5,
              },
              {
                category: 'freight',
                description: 'Van',
                quantity: 1,
                unitPrice: 15,
                taxKind: 'none',
                taxRate: 0,
              },
            ],
          });
          billId = d.id;
          await call('post', `/buying/bills/${d.id}/confirm`, {}, 200);
        }),
      ).toMatchObject({ price_diff: 5, tax_in: 3.25, payable: -83.25 });
      expect(
        await change(() =>
          call('post', '/buying/payments', {
            clientKey: `pay-${f.uniq()}`,
            paidOn: today,
            method: 'bank',
            anyway: true,
            parts: [{ billId, amount: 40 }],
          }),
        ),
      ).toEqual({ payable: 40, bank: -40 });
      const owe = await call('get', '/books/you-owe');
      expect(JSON.stringify(owe)).toContain('43.25');
    });
  });

  describe('costs', () => {
    it('takes an expense, and gives it back when it was wrong', async () => {
      let id = 0;
      expect(
        await change(async () => {
          id = (await call('post', '/books/expenses', expense())).id;
        }),
      ).toEqual({ 'cat:fuel': 100, tax_in: 5, bank: -105 });
      expect(
        await change(() =>
          call(
            'post',
            `/books/expenses/${id}/take-back`,
            { reason: 'Twice' },
            200,
          ),
        ),
      ).toEqual({ 'cat:fuel': -100, tax_in: -5, bank: 105 });
      // Two entries, none changed.
      expect(
        await sql(
          `SELECT id FROM bookentry WHERE shopId = ? AND source = 'expense' AND sourceId = ?`,
          [a.shopId, id],
        ),
      ).toHaveLength(2);
    });

    it('counts one press once', async () => {
      const dto = expense();
      const got = await change(() =>
        Promise.all([1, 2, 3].map(() => call('post', '/books/expenses', dto))),
      );
      expect(got).toEqual({ 'cat:fuel': 100, tax_in: 5, bank: -105 });
    });

    it('owes staff who paid with their own money', async () => {
      const staff = await createStaff(app, a.adminToken, 'bks', 'manager');
      const [u] = await sql(
        `SELECT id FROM user WHERE shopId = ? AND role = 'manager' ORDER BY id DESC LIMIT 1`,
        [a.shopId],
      );
      let id = 0;
      expect(staff.token).toBeTruthy();
      expect(
        await change(async () => {
          id = (
            await call(
              'post',
              '/books/expenses',
              expense({ paidWith: 'staff', staffUserId: u.id }),
            )
          ).id;
        }),
      ).toMatchObject({ staff: -105 });
      expect(
        await change(() =>
          call(
            'post',
            `/books/expenses/${id}/paid-back`,
            { paidOn: today, paidWith: 'cash' },
            200,
          ),
        ),
      ).toEqual({ staff: 105, safe: -105 });
    });
  });

  describe('for the accountant', () => {
    it('refuses an entry that does not balance, and reverses one that does', async () => {
      const list = await call('get', '/books/accounts');
      const id = (role: string) =>
        list.items.find((x: any) => x.role === role).id as number;
      const entry = (credit: number) => ({
        clientKey: books.key(),
        day: today,
        text: 'Correction',
        lines: [
          { accountId: id('bank'), debit: 10 },
          { accountId: id('capital'), credit },
        ],
      });
      await call('post', '/books/entries', entry(9.99), 400);
      let made: any;
      expect(
        await change(async () => {
          made = await call('post', '/books/entries', entry(10));
        }),
      ).toEqual({ bank: 10, capital: -10 });
      const back = {
        clientKey: books.key(),
        day: today,
        reason: 'Wrong account',
      };
      expect(
        await change(() =>
          call('post', `/books/entries/${made.id}/reverse`, back),
        ),
      ).toEqual({ bank: -10, capital: 10 });
      await call(
        'post',
        `/books/entries/${made.id}/reverse`,
        { ...back, clientKey: books.key() },
        409,
      );
    });

    it('moves what belongs to a locked day to the next open one', async () => {
      const yesterday = plusDays(today, -1);
      await call('post', '/books/lock', { what: 'all', until: yesterday }, 200);
      const { id } = await call(
        'post',
        '/books/expenses',
        expense({ spentOn: yesterday }),
      );
      await books.run();
      const [e] = await sql(
        `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, DATE_FORMAT(belongsTo, '%Y-%m-%d') AS belongsTo FROM bookentry WHERE shopId = ? AND source = 'expense' AND sourceId = ?`,
        [a.shopId, id],
      );
      expect(e).toMatchObject({ day: today, belongsTo: yesterday });
      await call('post', '/books/lock', { what: 'all', until: null }, 200);
    });

    it('is the same however often it runs, and with two workers at once', async () => {
      await books.run();
      const before = await books.balances();
      await db.execute(
        `UPDATE bookevent SET state = 'waiting', nextTryAt = NOW(3) WHERE shopId = ?`,
        [a.shopId],
      );
      await Promise.all([books.run(), books.run()]);
      await books.run();
      expect(await books.balances()).toEqual(before);
      expect(await books.problems()).toEqual([]);
    });

    it('agrees with the shop at night', async () => {
      const done = await books.worker.night(a.shopId);
      const [r] = await sql(
        `SELECT resultJson, differences FROM bookcheck WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
        [a.shopId],
      );
      expect(done).toBeDefined();
      expect({
        n: r.differences,
        what: r.differences ? r.resultJson : null,
      }).toEqual({ n: 0, what: null });
    });
  });
});
