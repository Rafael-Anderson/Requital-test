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

// docs/plans/books-fixture-month.md, event for event. The numbers here are copied from
// that page, where they were worked out by hand before the code existed. Never change one
// to make this pass: work it out again there first, and write down why it changed.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument */
type Moves = Record<string, number>;
const month = (day: string, n: number) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};

describe('The fixture months of the books (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  const today = dubaiDay();
  const start = month(today, -1);

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    await app.listen(0);
    f = makeFixtures(app, db);
  });
  afterAll(() => app.close());

  // A shop with its helpers. Everything a person can do goes through the real route; only
  // the answer of a card company and a rider's phone are written down directly.
  async function setUp(slug: string, fields: Record<string, string | number>) {
    const shop: W5Shop = await f.setupShop(slug);
    const books = booksOf(app, db, shop);
    const { call } = books;
    const currency = String(fields.currency);
    await db.execute(
      `UPDATE shop SET ${Object.keys(fields)
        .map((k) => `${k} = ?`)
        .join(', ')}, timezone = 'Asia/Dubai' WHERE id = ?`,
      [...Object.values(fields), shop.shopId],
    );
    for (const k of ['books', 'buying_plus', 'company_sales', 'point_of_sale'])
      await books.flag(k);
    const sql = (q: string, params: (string | number | Date)[] = []) =>
      db.query<RowDataPacket[]>(q, params);
    const adjust = (productId: number, delta: number, reason: string) =>
      call('post', '/products/stock/adjust', {
        productId,
        outletId: shop.outletId,
        delta,
        reason,
      });
    const order = (items: object[], extra: object = {}) =>
      f.adminOrder(shop, items as never, extra as never);
    const finish = async (id: number) => {
      const [o] = await sql(`SELECT status FROM \`order\` WHERE id = ?`, [id]);
      const all = ['confirmed', 'preparing', 'out_for_delivery', 'delivered'];
      for (const s of all.slice(all.indexOf(o.status as string) + 1))
        await f.setStatus(shop, id, s);
    };
    const byCard = async (id: number, gateway = 'stripe') => {
      const [o] = await sql(`SELECT total FROM \`order\` WHERE id = ?`, [id]);
      await db.transaction(async (conn) => {
        const [r] = await conn.query(
          `INSERT INTO paymenttransaction (orderId, gateway, gatewayReference, providerChargeReference, amount, status, currency) VALUES (?, ?, ?, ?, ?, 'paid', ?)`,
          [id, gateway, `cs_${id}`, `pi_${id}`, o.total, currency],
        );
        await conn.query(
          `UPDATE \`order\` SET paymentStatus = 'paid', paidAmount = total WHERE id = ?`,
          [id],
        );
        const n = (r as { insertId: number }).insertId;
        await noteForBooks(conn, shop.shopId, 'order', id, `paid:${n}`);
      });
    };
    const giveBack = (id: number, body: object = {}) =>
      f.orderItems(id).then((items) =>
        call('post', `/orders/${id}/returns`, {
          items: items.map((i) => ({
            orderItemId: Number(i.id),
            quantity: Number(i.quantity),
          })),
          reason: 'changed_mind',
          ...body,
        }),
      );
    let shift = 0;
    const open = async (openingCash: number) => {
      const [t] = await call('get', `/pos/tills?outletId=${shop.outletId}`);
      const res = await call(
        'post',
        '/pos/shifts',
        { key: newKey('open'), tillId: t.id, openingCash },
        200,
      );
      shift = res[0].shift.id;
    };
    const till = async (
      items: [number, number][],
      pays: object[],
      more: object[] = [],
    ) => {
      const key = newKey('bill');
      let { tab } = await call(
        'post',
        `/pos/tabs/${key}/steps`,
        {
          outletId: shop.outletId,
          steps: [
            ...items.map(([productId, quantity]) => ({
              key: newKey('step'),
              type: 'add',
              line: newKey('line'),
              productId,
              quantity,
            })),
            ...more,
          ],
        },
        200,
      );
      for (const p of pays) {
        await call(
          'post',
          `/pos/tabs/${key}/payments`,
          {
            key: newKey('pay'),
            shiftId: shift,
            expectedDue: Number(tab.due ?? tab.total),
            ...p,
          },
          200,
        );
        const now = await call('get', `/pos/tabs/${key}`);
        tab = now.tab ?? now;
      }
      const [o] = await sql(
        `SELECT o.id FROM \`order\` o JOIN postab t ON t.id = o.posTabId WHERE t.clientKey = ?`,
        [key],
      );
      return { key, orderId: o.id as number };
    };
    const refund = async (sale: { key: string; orderId: number }) => {
      const items = await f.orderItems(sale.orderId);
      await call(
        'post',
        `/pos/sales/${sale.key}/refund`,
        {
          key: newKey('refund'),
          method: 'cash',
          shiftId: shift,
          reason: 'wrong_item',
          items: items.map((i) => ({
            orderItemId: Number(i.id),
            quantity: Number(i.quantity),
          })),
        },
        200,
      );
    };
    // Each event moves exactly what the page says.
    const moves = async (
      what: string,
      does: () => Promise<unknown>,
      want: Moves,
    ) => {
      const got = await books.change(does);
      expect({ what, ...got }).toEqual({ what, ...want });
    };
    const product = async (
      name: string,
      price: number,
      cost: number | null,
      stock: number,
    ) => {
      const p = await f.createProduct(shop, {
        name: `${name} ${f.uniq()}`,
        price,
        ...(cost !== null && { costPrice: cost }),
      });
      if (stock) await adjust(p.id, stock, 'received');
      return p.id;
    };
    // What is there so far was there before the books.
    const long = async () => {
      await f.publish(shop);
      const at = new Date(Date.parse(`${start}T00:00:00Z`) - 20 * 86_400_000);
      for (const q of [
        `UPDATE stockmovement SET createdAt = ? WHERE shopId = ?`,
        `UPDATE \`order\` SET createdAt = ? WHERE shopId = ?`,
        `UPDATE auditlog SET createdAt = ? WHERE shopId = ?`,
        `UPDATE orderstockconsumption SET createdAt = ? WHERE shopId = ?`,
      ])
        await db.execute(q, [at, shop.shopId]);
    };
    const after = (path: string, body: object, status = 201) =>
      call(
        'post',
        `/books${path}`,
        { clientKey: books.key(), ...body },
        status,
      );
    // Nothing is left over, and the nightly look finds no difference.
    const agrees = async (want: Moves) => {
      await books.run();
      expect(await books.problems()).toEqual([]);
      const has = await books.balances();
      expect(has).toEqual(
        Object.fromEntries(Object.entries(want).filter(([, n]) => n)),
      );
      expect(
        Math.round(Object.values(has).reduce((a, b) => a + b, 0) * 1000),
      ).toBe(0);
      expect(await books.worker.night(shop.shopId)).toEqual([]);
      expect(await books.balances()).toEqual(has);
    };
    return {
      shop,
      books,
      call,
      sql,
      adjust,
      order,
      finish,
      byCard,
      giveBack,
      open,
      till,
      refund,
      moves,
      product,
      long,
      after,
      agrees,
      shift: () => shift,
    };
  }

  it('the flower shop, 49 events', async () => {
    const t = await setUp('bm-a', {
      currency: 'AED',
      taxInclusive: 0,
      taxOnDelivery: 1,
      taxRate: 5,
    });
    const { shop, call, sql, moves, after } = t;
    await db.execute(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    await call('put', '/pos/settings', { cashRounding: 0.25 }, 200);
    const noTax = (
      await call('post', '/tax-classes', {
        name: 'No tax',
        type: 'out_of_scope',
        rate: 0,
      })
    ).id as number;
    const rose = await t.product('Rose', 100, 40, 21);
    const lily = await t.product('Lily', 60, 20, 10);
    const card = await t.product('Card', 20.7, 8, 50);
    const ribbon = await t.product('Ribbon', 10, null, 5);
    const gift = (
      await f.createProduct(shop, {
        price: 50,
        isGiftCard: true,
        giftCardDenominations: [50],
        trackInventory: false,
        taxClassId: noTax,
      })
    ).id;
    const shadow = async (id: number) => (await f.shadowIngredientId(id))!;
    const old = await t.order([{ productId: rose, quantity: 1 }]);
    await t.finish(old.id);
    await db.execute(
      `UPDATE \`order\` SET paymentMethod = 'cash_on_delivery' WHERE id = ?`,
      [old.id],
    );
    await t.long();
    const supplier = async (name: string, currency = 'AED') =>
      (
        await call('post', '/suppliers', {
          name: `${name} ${f.uniq()}`,
          currency,
        })
      ).id as number;
    const oldSupplier = await supplier('Old farm');
    const farm = await supplier('Flower house');

    // 1
    const seen = await t.books.start(start, {
      bank: 10000,
      tills: 200,
      safe: 300,
      tax: 500,
      capital: 8000,
      alsoYouOwe: [{ id: oldSupplier, amount: 400 }],
    });
    expect(seen).toMatchObject({
      have: '12005',
      owe: '900',
      capital: '8000',
      earlier: '3105',
      unknownCost: 1,
    });
    await t.books.run();
    expect(await t.books.balances()).toEqual({
      bank: 10000,
      cash: 200,
      safe: 300,
      stock: 1400,
      receivable: 105,
      tax_due: -500,
      payable: -400,
      capital: -8000,
      opening: -3105,
    });

    let po: any;
    await moves(
      '2 goods come in',
      async () => {
        po = await call('post', '/purchase-orders', {
          supplierId: farm,
          outletId: shop.outletId,
          lines: [
            {
              ingredientId: await shadow(rose),
              quantity: 30,
              unitPrice: 38,
              taxRate: 5,
            },
            {
              ingredientId: await shadow(lily),
              quantity: 20,
              unitPrice: 23,
              taxRate: 5,
            },
          ],
        });
        await call(
          'post',
          `/buying/orders/${po.id}/send`,
          { how: 'print' },
          200,
        );
        await call('post', `/purchase-orders/${po.id}/receive`, {
          lines: po.lines.map((l: any, i: number) => ({
            lineId: l.id,
            quantity: [30, 20][i],
          })),
        });
      },
      { stock: 1600, unbilled: -1600 },
    );
    const bill = async (body: object, lines: object[]) => {
      const d = await call('post', '/buying/bills', {
        supplierId: farm,
        kind: 'bill',
        billDate: today,
        currency: 'AED',
        supplierNumber: f.uniq(),
        lines: lines.map((l) => ({
          description: 'Line',
          quantity: 1,
          taxKind: 'standard',
          taxRate: 5,
          ...l,
        })),
        ...body,
      });
      await call('post', `/buying/bills/${d.id}/confirm`, {}, 200);
      return d.id as number;
    };
    let first = 0;
    await moves(
      '3 the bill is dearer',
      async () => {
        first = await bill({}, [
          { poLineId: po.lines[0].id, quantity: 30, unitPrice: 39 },
          { poLineId: po.lines[1].id, quantity: 20, unitPrice: 23 },
        ]);
      },
      { unbilled: 1600, price_diff: 30, tax_in: 81.5, payable: -1711.5 },
    );
    const payBill = (billId: number, amount: number, more: object = {}) =>
      call('post', '/buying/payments', {
        clientKey: newKey('sup'),
        paidOn: today,
        method: 'bank',
        anyway: true,
        parts: [{ billId, amount }],
        ...more,
      });
    await moves('4 part of it is paid', () => payBill(first, 1000), {
      payable: 1000,
      bank: -1000,
    });
    await moves(
      '5 a credit note',
      () => bill({ kind: 'credit' }, [{ category: 'other', unitPrice: 46 }]),
      { payable: 48.3, 'cat:other': -46, tax_in: -2.3 },
    );

    let o = await t.order([{ productId: rose, quantity: 2 }], {
      orderType: 'delivery',
      customerAddress: 'Villa 7',
      deliveryFee: 10,
    });
    await moves('6 paid by card', () => t.byCard(o.id), {
      gateway: 220.5,
      prepaid_sales: -220.5,
    });
    await moves('7 delivered', () => t.finish(o.id), {
      prepaid_sales: 220.5,
      sales: -200,
      delivery: -10,
      tax_out: -10.5,
      cogs: 77.6,
      stock: -77.6,
    });

    o = await t.order([{ productId: rose, quantity: 1 }]);
    const rider = (
      await db.execute(
        `INSERT INTO driver (shopId, outletId, name, phone, updatedAt) VALUES (?, ?, 'Ali', ?, NOW(3))`,
        [shop.shopId, shop.outletId, `05${Date.now() % 100000000}`],
      )
    ).insertId;
    await moves('8 delivered, not paid', () => t.finish(o.id), {
      receivable: 105,
      sales: -100,
      tax_out: -5,
      cogs: 38.8,
      stock: -38.8,
    });
    await moves(
      '9 the rider took the money',
      async () => {
        const run = (
          await db.execute(
            `INSERT INTO deliveryrun (shopId, outletId, driverId, status, proofRequirement, updatedAt) VALUES (?, ?, ?, 'completed', 'none', NOW(3))`,
            [shop.shopId, shop.outletId, rider],
          )
        ).insertId;
        await db.execute(
          `INSERT INTO deliveryrunstop (shopId, runId, orderId, position, status, cashCollectedAmount, cashCurrency, cashHeld, updatedAt) VALUES (?, ?, ?, 1, 'delivered', 105, 'AED', 1, NOW(3))`,
          [shop.shopId, run, o.id],
        );
        await db.transaction(async (conn) => {
          await conn.query(
            `UPDATE \`order\` SET cashCollectedAt = NOW(3), cashCollectedByDriverId = ?, paymentStatus = 'paid' WHERE id = ?`,
            [rider, o.id],
          );
          await noteForBooks(conn, shop.shopId, 'order', o.id, 'cash');
        });
      },
      { rider_cash: 105, receivable: -105 },
    );
    await moves(
      '10 and hands in 100',
      () =>
        call('post', '/delivery-runs/cash-received', {
          driverId: rider,
          currency: 'AED',
          expected: '105',
          received: '100',
          note: 'Five short',
        }),
      { safe: 100, cash_diff: 5, rider_cash: -105 },
    );

    await moves(
      '11 a discount, paid by bank',
      async () => {
        const d = await call('post', '/shop/draft-orders', {
          customerName: 'Sara',
          customerPhone: '0501234567',
          customerAddress: 'Pickup',
          orderType: 'pickup',
          outletId: shop.outletId,
          items: [{ productId: rose, quantity: 2 }],
          orderDiscountType: 'fixed',
          orderDiscountValue: 20,
          orderDiscountReason: 'Regular',
        });
        await call('post', `/shop/draft-orders/${d.id}/mark-paid`, {
          method: 'bank_transfer',
        });
        const [r] = await sql(
          `SELECT id FROM \`order\` WHERE draftOrderId = ?`,
          [d.id],
        );
        await t.finish(r.id as number);
      },
      {
        bank: 189,
        sales: -200,
        discounts: 20,
        tax_out: -9,
        cogs: 77.6,
        stock: -77.6,
      },
    );

    o = await t.order([{ productId: rose, quantity: 1 }]);
    await t.byCard(o.id);
    await moves('12 paid and cancelled', () => f.cancelOrder(shop, o.id), {});
    await moves(
      '12 and paid back',
      () =>
        call('post', `/orders/${o.id}/money-back`, {
          how: 'by_hand',
          amount: '105',
          note: 'In their dashboard',
        }),
      { prepaid_sales: 105, gateway: -105 },
    );

    o = await t.order([{ productId: rose, quantity: 1 }]);
    await t.byCard(o.id);
    await moves('13 sold', () => t.finish(o.id), {
      prepaid_sales: 105,
      sales: -100,
      tax_out: -5,
      cogs: 38.8,
      stock: -38.8,
    });
    await moves('13 comes back, the card waits', () => t.giveBack(o.id), {
      returns: 100,
      tax_out: 5,
      prepaid_sales: -105,
      cogs: -38.8,
      stock: 38.8,
    });
    await moves(
      '13 the card is done',
      async () => {
        const [r] = await sql(`SELECT id FROM orderreturn WHERE orderId = ?`, [
          o.id,
        ]);
        await call(
          'post',
          `/orders/${o.id}/returns/${r.id as number}/mark-refunded`,
          { note: 'In their dashboard' },
        );
      },
      { prepaid_sales: 105, gateway: -105 },
    );

    const mona = (
      await db.execute(
        `INSERT INTO customer (shopId, name, phone, email) VALUES (?, 'Mona', '+971501112233', ?)`,
        [shop.shopId, `mona-${f.uniq()}@example.com`],
      )
    ).insertId;
    o = await t.order([{ productId: lily, quantity: 1 }]);
    await db.execute(`UPDATE \`order\` SET customerId = ? WHERE id = ?`, [
      mona,
      o.id,
    ]);
    await moves(
      '14 back as store credit',
      async () => {
        await t.byCard(o.id);
        await t.finish(o.id);
        await t.giveBack(o.id, { refundTo: 'store_credit' });
      },
      { gateway: 63, sales: -60, returns: 60, store_credit: -63 },
    );

    await moves(
      '15 the website rounds its own way',
      async () => {
        await f.storefrontOrder(shop, [{ productId: card, quantity: 1 }]);
        const [r] = await sql(
          `SELECT id, total, taxAmount FROM \`order\` WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
          [shop.shopId],
        );
        expect([Number(r.total), Number(r.taxAmount)]).toEqual([21.74, 1.03]);
        await t.byCard(r.id as number);
        await t.finish(r.id as number);
      },
      { gateway: 21.74, sales: -20.71, tax_out: -1.03, cogs: 8, stock: -8 },
    );
    await moves(
      '15b the website takes 5% its own way',
      async () => {
        const d = await f.createDiscount(shop, { value: 5 });
        await f.storefrontOrder(shop, [{ productId: card, quantity: 1 }], {
          discountCode: d.code,
        });
        const [r] = await sql(
          `SELECT id FROM \`order\` WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
          [shop.shopId],
        );
        await t.byCard(r.id as number);
        await t.finish(r.id as number);
      },
      {
        gateway: 20.65,
        sales: -20.7,
        discounts: 1.03,
        tax_out: -0.98,
        cogs: 8,
        stock: -8,
      },
    );
    await moves(
      '16 a gift card is sold online',
      async () => {
        await f.storefrontOrder(
          shop,
          [{ productId: gift, quantity: 1, giftCardAmount: 50 }],
          { customerEmail: 'gift@example.com' },
        );
        const [r] = await sql(
          `SELECT id FROM \`order\` WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
          [shop.shopId],
        );
        await t.byCard(r.id as number);
        await t.finish(r.id as number);
      },
      { gateway: 50, gift_cards: -50 },
    );

    await moves('17 the till opens', () => t.open(200), {});
    await moves(
      '18 cash',
      () => t.till([[rose, 1]], [{ method: 'cash', amount: 105 }]),
      { cash: 105, sales: -100, tax_out: -5, cogs: 38.8, stock: -38.8 },
    );
    await moves(
      '19 cash, rounded',
      () => t.till([[card, 1]], [{ method: 'cash', amount: 21.74 }]),
      {
        cash: 21.75,
        cash_diff: -0.01,
        sales: -20.71,
        tax_out: -1.03,
        cogs: 8,
        stock: -8,
      },
    );
    await moves(
      '19b the till takes 5%, half a fils up',
      () =>
        t.till(
          [[card, 1]],
          [{ method: 'card_terminal', amount: 20.64 }],
          [
            {
              key: newKey('step'),
              type: 'discount',
              discountKind: 'percent',
              discountValue: 5,
              text: 'Regular guest',
            },
          ],
        ),
      {
        gateway: 20.64,
        sales: -20.7,
        discounts: 1.04,
        tax_out: -0.98,
        cogs: 8,
        stock: -8,
      },
    );
    await moves(
      '20 a table, two ways',
      async () => {
        await call(
          'put',
          '/pos/settings',
          { mode: 'restaurant', cashRounding: 0.25 },
          200,
        );
        const plan = await call(
          'put',
          '/pos/plan',
          {
            outletId: shop.outletId,
            floors: [
              {
                name: 'Inside',
                tables: [
                  {
                    name: '1',
                    seats: 4,
                    shape: 'square',
                    x: 0,
                    y: 0,
                    w: 2,
                    h: 2,
                  },
                ],
              },
            ],
          },
          200,
        );
        const table = plan.floors[0].tables[0].id as number;
        const key = newKey('table');
        await call('post', `/pos/tables/${table}/open`, { key }, 200);
        await call(
          'post',
          `/pos/tabs/${key}/steps`,
          {
            outletId: shop.outletId,
            steps: [
              [rose, 2],
              [lily, 1],
            ].map(([productId, quantity]) => ({
              key: newKey('step'),
              type: 'add',
              line: newKey('line'),
              productId,
              quantity,
            })),
          },
          200,
        );
        for (const [method, amount, expectedDue] of [
          ['cash', 100, 273],
          ['card_terminal', 173, 173],
        ])
          await call(
            'post',
            `/pos/tabs/${key}/payments`,
            {
              key: newKey('pay'),
              shiftId: t.shift(),
              method,
              amount,
              expectedDue,
            },
            200,
          );
      },
      {
        cash: 100,
        gateway: 173,
        sales: -260,
        tax_out: -13,
        cogs: 99.6,
        stock: -99.6,
      },
    );
    const [g] = await sql(`SELECT code FROM giftcard WHERE shopId = ?`, [
      shop.shopId,
    ]);
    let sale = { key: '', orderId: 0 };
    await moves(
      '21 the gift card pays at the till',
      async () => {
        sale = await t.till(
          [[rose, 1]],
          [
            { method: 'gift_card', giftCode: g.code as string, amount: 50 },
            { method: 'cash', amount: 55 },
          ],
        );
      },
      {
        gift_cards: 50,
        cash: 55,
        sales: -100,
        tax_out: -5,
        cogs: 38.8,
        stock: -38.8,
      },
    );
    await moves('22 it comes back', () => t.refund(sale), {
      returns: 100,
      tax_out: 5,
      gift_cards: -50,
      cash: -55,
      cogs: -38.8,
      stock: 38.8,
    });
    await moves(
      '23 credit by hand',
      () =>
        call('post', `/customers/${mona}/store-credit/adjustments`, {
          direction: 'grant',
          amount: '30',
          currency: 'AED',
          reason: 'Sorry for the delay',
        }),
      { discounts: 30, store_credit: -30 },
    );
    await moves(
      '24 her credit pays at the till',
      () =>
        t.till(
          [[rose, 1]],
          [
            { method: 'store_credit', amount: 93 },
            { method: 'cash', amount: 12 },
          ],
          [{ key: newKey('step'), type: 'customer', customerId: mona }],
        ),
      {
        store_credit: 93,
        cash: 12,
        sales: -100,
        tax_out: -5,
        cogs: 38.8,
        stock: -38.8,
      },
    );
    const out = (amount: number, reason: string) =>
      call(
        'post',
        `/pos/shifts/${t.shift()}/moves`,
        { key: newKey('move'), direction: 'out', amount, reason },
        200,
      );
    const accounts = (await call('get', '/books/accounts')).items as any[];
    await moves(
      '25 milk',
      async () => {
        await out(20, 'Milk');
        const [m] = await sql(
          `SELECT id FROM poscashmove WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
          [shop.shopId],
        );
        await call(
          'post',
          '/books/look/answer',
          {
            source: 'cashmove',
            sourceId: m.id,
            accountId: accounts.find((x) => x.category === 'other').id,
          },
          200,
        );
      },
      { cash: -20, 'cat:other': 20 },
    );
    await moves(
      '26 to the bank',
      async () => {
        await out(200, 'To the bank');
        await after('/moves', {
          kind: 'move',
          movedOn: today,
          amount: 200,
          from: 'safe',
          to: 'bank',
        });
      },
      { cash: -200, bank: 200 },
    );
    await moves(
      '27 the till closes short',
      async () => {
        const report = await call('get', `/pos/shifts/${t.shift()}`);
        const cash = report.methods.find((m: any) => m.method === 'cash');
        expect(Number(cash.expected)).toBe(218.75);
        await call(
          'post',
          `/pos/shifts/${t.shift()}/close`,
          {
            counts: [
              { method: 'cash', counted: 214.75 },
              { method: 'card_terminal', counted: 193.64 },
            ],
            note: 'Four short',
          },
          200,
        );
      },
      { cash: -4, cash_diff: 4 },
    );

    await moves('28 waste', () => t.adjust(lily, -2, 'damaged'), {
      waste: 44,
      stock: -44,
    });
    await moves(
      '29 one more than we thought',
      () => t.adjust(rose, 1, 'recount'),
      {
        stock: 38.8,
        stock_diff: -38.8,
      },
    );
    await moves(
      '30 cards added by hand',
      () => t.adjust(card, 10, 'received'),
      {
        stock: 80,
        unbilled: -80,
      },
    );
    await moves(
      '31 a delivery app order',
      async () => {
        const x = await t.order([{ productId: rose, quantity: 1 }]);
        // Their orders take the stock when they come in.
        await f.setStatus(shop, x.id, 'confirmed');
        await db.execute(
          `UPDATE \`order\` SET channel = 'deliveroo', paymentStatus = 'paid' WHERE id = ?`,
          [x.id],
        );
        await t.finish(x.id);
      },
      { marketplace: 105, sales: -100, tax_out: -5, cogs: 38.8, stock: -38.8 },
    );
    await moves(
      '32 the app pays',
      () =>
        after('/moves', {
          kind: 'payout',
          movedOn: today,
          amount: 79,
          fee: 24.76,
          feeTax: 1.24,
          from: 'deliveroo',
          to: 'bank',
        }),
      { bank: 79, commission: 24.76, tax_in: 1.24, marketplace: -105 },
    );
    await moves(
      '33 the card company pays',
      () =>
        after('/moves', {
          kind: 'payout',
          movedOn: today,
          amount: 194.75,
          fee: 5,
          feeTax: 0.25,
          from: 'stripe',
          to: 'bank',
        }),
      { bank: 194.75, gateway_fee: 5, tax_in: 0.25, gateway: -200 },
    );
    const cost = (body: object) => ({
      taxKind: 'standard',
      taxRate: 5,
      paidWith: 'bank',
      spentOn: today,
      description: 'Van',
      ...body,
    });
    await moves(
      '34 fuel',
      () => after('/expenses', cost({ category: 'fuel', total: 105 })),
      { 'cat:fuel': 100, tax_in: 5, bank: -105 },
    );
    await createStaff(app, shop.adminToken, 'bms', 'manager');
    const [helper] = await sql(
      `SELECT id FROM user WHERE shopId = ? AND role = 'manager'`,
      [shop.shopId],
    );
    let mine = 0;
    await moves(
      '35 staff paid',
      async () => {
        mine = (
          await after(
            '/expenses',
            cost({
              category: 'other',
              total: 42,
              paidWith: 'staff',
              staffUserId: helper.id,
            }),
          )
        ).id;
      },
      { 'cat:other': 40, tax_in: 2, staff: -42 },
    );
    await moves(
      '35 and got it back',
      () =>
        call(
          'post',
          `/books/expenses/${mine}/paid-back`,
          { paidOn: today, paidWith: 'cash' },
          200,
        ),
      { staff: 42, safe: -42 },
    );
    await moves(
      '36 rent for six months',
      () =>
        after('/spread', {
          category: 'rent',
          description: 'Shop rent',
          total: 6000,
          taxKind: 'none',
          paidWith: 'bank',
          paidOn: start,
          firstMonth: start.slice(0, 7),
          months: 6,
        }),
      { bank: -6000, prepaid: 5000, 'cat:rent': 1000 },
    );
    await moves(
      '37 a fridge',
      () =>
        after('/assets', {
          name: 'Fridge',
          boughtOn: today,
          total: 2520,
          taxKind: 'standard',
          taxRate: 5,
          paidWith: 'bank',
          months: 24,
        }),
      { fixed: 2400, tax_in: 120, bank: -2520 },
    );
    await moves(
      '38 a van from before',
      () =>
        after('/assets', {
          name: 'Van',
          boughtOn: month(start, -12),
          total: 32000,
          taxKind: 'none',
          paidWith: 'bank',
          months: 60,
          leftover: 2000,
          lostBefore: 6000,
        }),
      { fixed: 32000, fixed_loss: -6500, lost_value: 500, opening: -26000 },
    );
    await moves(
      '39 a loan and its first payment',
      async () => {
        const { id } = await after('/loans', {
          lender: 'Bank',
          takenOn: today,
          amount: 5000,
          paidInto: 'bank',
        });
        await after(`/loans/${id}/payments`, {
          paidOn: today,
          paidWith: 'bank',
          principal: 450,
          interest: 50,
        });
      },
      { bank: 4500, loan: -4550, interest: 50 },
    );
    await moves(
      '40 the owner takes money',
      () =>
        after('/moves', {
          kind: 'owner_out',
          movedOn: today,
          amount: 300,
          from: 'safe',
        }),
      { drawings: 300, safe: -300 },
    );

    const CS = '/company-sales';
    const companyOrder = async (
      productId: number,
      quantity: number,
      price: number,
    ) => {
      const q = await call('post', `${CS}/quotes`, {
        companyId: hotel,
        outletId: shop.outletId,
      });
      await call(
        'put',
        `${CS}/quotes/${q.id}`,
        {
          updatedAt: q.updatedAt,
          title: 'Lobby flowers',
          validUntil: q.validUntil,
          outletId: shop.outletId,
          content: {
            v: 1,
            intro: null,
            terms: null,
            lines: [
              {
                id: 'a',
                kind: 'item',
                text: null,
                productId,
                variantId: null,
                name: 'Flowers',
                variantLabel: null,
                photo: null,
                quantity,
                price,
                autoPrice: false,
                discountPercent: 0,
                optional: false,
                taxable: true,
              },
            ],
            showDiscounts: true,
            discount: null,
            deposit: null,
            photos: [],
            orderType: 'pickup',
            address: null,
            regionId: null,
            area: null,
            deliveryDate: null,
            deliveryTimeSlot: null,
            receiverName: null,
            receiverPhone: null,
            note: null,
            poNumber: null,
            deliveryFee: null,
          },
        },
        200,
      );
      const done = await call(
        'post',
        `${CS}/quotes/${q.id}/accept`,
        { extras: [], name: 'By phone' },
        200,
      );
      return done.order.id as number;
    };
    const hotel = (
      await call('post', `${CS}/companies`, {
        kind: 'company',
        name: `Hotel ${f.uniq()}`,
        phone: '0501112233',
      })
    ).id as number;
    const companyPays = (amount: number) =>
      call('post', `${CS}/companies/${hotel}/payments`, {
        direction: 'in',
        paidOn: today,
        method: 'bank',
        amount,
        currency: 'AED',
        clientKey: t.books.key(),
      });
    await moves(
      '41 a company order, delivered and invoiced',
      async () => {
        const id = await companyOrder(lily, 3, 60);
        await t.finish(id);
        await call('post', `${CS}/invoices`, {
          kind: 'invoice',
          companyId: hotel,
          orders: [{ orderId: id }],
          clientKey: t.books.key(),
        });
      },
      { receivable: 189, sales: -180, tax_out: -9, cogs: 66, stock: -66 },
    );
    await moves('41 a part is paid', () => companyPays(100), {
      bank: 100,
      receivable: -100,
    });
    // The rest of the first invoice stays open: this money is for the deposit.
    await moves(
      '42 a deposit',
      async () => {
        const id = await companyOrder(rose, 1, 100);
        const d = await call('post', `${CS}/deposits`, {
          orderId: id,
          type: 'percent',
          value: 50,
          clientKey: t.books.key(),
        });
        await call('post', `${CS}/companies/${hotel}/payments`, {
          direction: 'in',
          paidOn: today,
          method: 'bank',
          amount: 52.5,
          currency: 'AED',
          clientKey: t.books.key(),
          parts: [{ invoiceId: d.id, amount: 52.5 }],
        });
      },
      { bank: 52.5, prepaid_sales: -52.5 },
    );

    const abroad = await supplier('Software', 'USD');
    for (const [d, rate] of [
      [plusDays(today, -1), 3.67],
      [today, 3.68],
    ])
      await call('post', '/books/rates', { currency: 'USD', day: d, rate });
    let usd = 0;
    await moves(
      '43 a bill in dollars',
      async () => {
        usd = await bill(
          {
            supplierId: abroad,
            currency: 'USD',
            billDate: plusDays(today, -1),
          },
          [
            {
              category: 'software',
              unitPrice: 100,
              taxKind: 'none',
              taxRate: 0,
            },
          ],
        );
      },
      { 'cat:software': 367, payable: -367 },
    );
    await moves('43 and its payment', () => payBill(usd, 100), {
      payable: 367,
      bank: -368,
      exchange: 1,
    });
    await moves(
      '44 the tax of before',
      () =>
        after('/moves', {
          kind: 'tax',
          movedOn: today,
          amount: 500,
          from: 'bank',
        }),
      { tax_due: 500, bank: -500 },
    );
    await moves(
      '45 sold, and nobody knows the cost',
      async () => {
        const x = await t.order([{ productId: ribbon, quantity: 1 }]);
        await t.byCard(x.id);
        await t.finish(x.id);
        await t.books.run();
        const look = await call('get', '/books/look');
        expect(look.unknownCosts).toEqual([
          expect.objectContaining({ sold: 1 }),
        ]);
      },
      { gateway: 10.5, sales: -10, tax_out: -0.5 },
    );
    await moves(
      '46 somebody says what it costs',
      async () =>
        after(
          '/look/cost',
          { ingredientId: await shadow(ribbon), cost: 4 },
          200,
        ),
      { stock: 16, opening: -20, cogs: 4 },
    );
    await moves(
      '47 the old order is paid',
      () => call('post', `/orders/${old.id}/collect-cash`, {}),
      { safe: 105, receivable: -105 },
    );

    await t.agrees({
      cash: 214.75,
      safe: 163,
      bank: 4822.25,
      gateway: 380.03,
      receivable: 89,
      stock: 2582.8,
      tax_in: 207.69,
      prepaid: 5000,
      fixed: 34400,
      fixed_loss: -6500,
      payable: -1063.2,
      unbilled: -80,
      tax_out: -66.02,
      prepaid_sales: -52.5,
      gift_cards: -50,
      loan: -4550,
      capital: -8000,
      drawings: 300,
      opening: -29125,
      sales: -1592.82,
      delivery: -10,
      discounts: 52.07,
      returns: 260,
      cogs: 512,
      waste: 44,
      stock_diff: -38.8,
      price_diff: 30,
      gateway_fee: 5,
      commission: 24.76,
      'cat:fuel': 100,
      'cat:rent': 1000,
      'cat:software': 367,
      'cat:other': 14,
      lost_value: 500,
      interest: 50,
      cash_diff: 8.99,
      exchange: 1,
    });
    const r = await call('get', `/books/results?from=${start}&to=${today}`);
    expect(r).toMatchObject({
      income: '1290.75',
      costs: '2617.95',
      profit: '-1327.2',
      unknownCost: 0,
    });
    expect(await call('get', '/books/owed-to-you')).toMatchObject({
      total: '89',
      orders: [],
      companies: [expect.objectContaining({ amount: '89' })],
      earlier: '0',
    });
  });

  it('a shop in Kuwait, three decimals', async () => {
    const t = await setUp('bm-k', { currency: 'KWD', taxInclusive: 0 });
    const { shop, moves, after, call } = t;
    await db.execute(
      `UPDATE taxclass SET rate = 0, type = 'zero' WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    const box = await t.product('Bouquet', 7.125, 3.25, 10);
    await t.long();
    await t.books.start(start, { bank: 500, capital: 532.5 });
    await moves(
      '1',
      async () => {
        const o = await t.order([{ productId: box, quantity: 2 }], {
          orderType: 'delivery',
          customerAddress: 'Block 4',
          deliveryFee: 1.5,
        });
        await t.byCard(o.id);
        await t.finish(o.id);
      },
      {
        gateway: 15.75,
        sales: -14.25,
        delivery: -1.5,
        cogs: 6.5,
        stock: -6.5,
      },
    );
    await moves(
      '2',
      async () => {
        const d = await f.createDiscount(shop, {
          type: 'FIXED_AMOUNT',
          value: 0.125,
        });
        const o = await t.order([{ productId: box, quantity: 1 }], {
          discountCode: d.code,
        });
        await t.finish(o.id);
      },
      {
        receivable: 7,
        sales: -7.125,
        discounts: 0.125,
        cogs: 3.25,
        stock: -3.25,
      },
    );
    await moves(
      '3',
      async () => {
        const s = await call('post', '/suppliers', {
          name: `Farm ${f.uniq()}`,
          currency: 'KWD',
        });
        const po = await call('post', '/purchase-orders', {
          supplierId: s.id,
          outletId: shop.outletId,
          lines: [
            {
              ingredientId: await f.shadowIngredientId(box),
              quantity: 3,
              unitPrice: 3.333,
            },
          ],
        });
        await call(
          'post',
          `/buying/orders/${po.id}/send`,
          { how: 'print' },
          200,
        );
        await call('post', `/purchase-orders/${po.id}/receive`, {
          lines: [{ lineId: po.lines[0].id, quantity: 3 }],
        });
      },
      { stock: 9.999, unbilled: -9.999 },
    );
    await moves(
      '4',
      async () =>
        t.finish((await t.order([{ productId: box, quantity: 1 }])).id),
      { receivable: 7.125, sales: -7.125, cogs: 3.275, stock: -3.275 },
    );
    await moves(
      '5',
      () =>
        after('/moves', {
          kind: 'payout',
          movedOn: today,
          amount: 15.5,
          fee: 0.25,
          from: 'stripe',
          to: 'bank',
        }),
      { bank: 15.5, gateway_fee: 0.25, gateway: -15.75 },
    );
    await moves(
      '6',
      () =>
        after('/expenses', {
          category: 'phone',
          description: 'Phone',
          total: 1.005,
          taxKind: 'none',
          paidWith: 'bank',
          spentOn: today,
        }),
      { 'cat:phone': 1.005, bank: -1.005 },
    );
    await t.agrees({
      bank: 514.495,
      receivable: 14.125,
      stock: 29.474,
      unbilled: -9.999,
      capital: -532.5,
      sales: -28.5,
      delivery: -1.5,
      discounts: 0.125,
      cogs: 13.025,
      gateway_fee: 0.25,
      'cat:phone': 1.005,
    });
  });

  it('a shop whose prices include the tax', async () => {
    const t = await setUp('bm-i', {
      currency: 'AED',
      taxInclusive: 1,
      taxOnDelivery: 1,
      taxRate: 5,
    });
    const { shop, moves } = t;
    await db.execute(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    const rose = await t.product('Rose', 105, 40, 10);
    const lily = await t.product('Lily', 63, 20, 10);
    const card = await t.product('Card', 10, 4, 5);
    await t.long();
    await t.books.start(start, { bank: 1000, capital: 1620 });
    await moves(
      '1',
      async () => {
        const o = await t.order([{ productId: rose, quantity: 1 }], {
          orderType: 'delivery',
          customerAddress: 'Villa 7',
          deliveryFee: 10.5,
        });
        await t.byCard(o.id);
        await t.finish(o.id);
      },
      {
        gateway: 115.5,
        sales: -100,
        delivery: -10,
        tax_out: -5.5,
        cogs: 40,
        stock: -40,
      },
    );
    await moves(
      '2',
      async () => {
        const d = await f.createDiscount(shop, {
          type: 'FIXED_AMOUNT',
          value: 21,
        });
        const o = await t.order([{ productId: rose, quantity: 2 }], {
          discountCode: d.code,
        });
        await t.finish(o.id);
      },
      {
        receivable: 189,
        sales: -200,
        discounts: 20,
        tax_out: -9,
        cogs: 80,
        stock: -80,
      },
    );
    await t.open(0);
    let sale = { key: '', orderId: 0 };
    await moves(
      '3',
      async () => {
        sale = await t.till([[lily, 1]], [{ method: 'cash', amount: 63 }]);
      },
      { cash: 63, sales: -60, tax_out: -3, cogs: 20, stock: -20 },
    );
    await moves(
      '4',
      () => t.till([[card, 1]], [{ method: 'cash', amount: 10 }]),
      { cash: 10, sales: -9.52, tax_out: -0.48, cogs: 4, stock: -4 },
    );
    await moves('5', () => t.refund(sale), {
      returns: 60,
      tax_out: 3,
      cash: -63,
      cogs: -20,
      stock: 20,
    });
    await t.agrees({
      bank: 1000,
      cash: 10,
      gateway: 115.5,
      receivable: 189,
      stock: 496,
      tax_out: -14.98,
      capital: -1620,
      sales: -369.52,
      delivery: -10,
      discounts: 20,
      returns: 60,
      cogs: 124,
    });
  });
});
