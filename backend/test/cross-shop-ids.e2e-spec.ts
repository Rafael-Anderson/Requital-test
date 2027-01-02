import 'dotenv/config';
import request from 'supertest';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { enablePos } from './helpers/pos';
import { booksOf, dubaiDay, plusDays } from './helpers/books';
import { bootDriverFixture } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';
import { allRoutes } from './helpers/routes';

jest.setTimeout(300000);

// Every staff route that takes an id, called by one shop's admin with another
// shop's row: the answer must be the one a missing row gets, and the other shop's
// rows must be untouched. A new route needs a line in TABLES, nothing else.
const TABLES: [RegExp, string][] = [
  [/^\/orders\/:(id|orderId)/, 'order'],
  [/^\/(deliveroo|shopify|udora|noon)\/orders?\/:orderId/, 'order'],
  [/by-order\/:orderId|order-offers\/order/, 'order'],
  [/^\/customers\/:id/, 'customer'],
  [/^\/customer-tags/, 'customertag'],
  [/^\/customer-segments/, 'customersegment'],
  [/^\/affiliates\/codes/, 'affiliatecode'],
  [/^\/affiliates\/orders/, 'affiliateorder'],
  [/^\/affiliates\/:id/, 'affiliate'],
  [/^\/(noon\/)?products\/:/, 'product'],
  [/^\/metafields\/:ownerType/, 'product'],
  [/^\/shop\/branch-roles\/:id/, 'branchrole'],
  [/^\/shop\/branch-roles\/assignments/, 'user'],
  [/^\/shop\/discounts/, 'discount'],
  [/^\/collections/, 'collection'],
  [/^\/tax-classes/, 'taxclass'],
  [/^\/gift-cards/, 'giftcard'],
  [/^\/outlets/, 'outlet'],
  [/^\/auth\/users/, 'user'],
  [/^\/auth\/2fa\/users/, 'user'],
  [/^\/channels\/connections/, 'channelconnection'],
  [/^\/deliveroo\/connections/, 'channelconnection'],
  [/^\/channels\/orders/, 'channelorder'],
  [/^\/channels\/mappings/, 'channelitemmapping'],
  [/^\/channels\/unmapped/, 'channelunmappeditem'],
  [/^\/brands/, 'brand'],
  [/^\/url-redirects\/not-found-log/, 'notfoundlog'],
  [/^\/url-redirects/, 'urlredirect'],
  [/^\/reviews/, 'surveyresponse'],
  [/^\/suppliers/, 'supplier'],
  [/^\/purchase-orders/, 'purchaseorder'],
  [/^\/drivers/, 'driver'],
  [/^\/delivery-runs\/:id/, 'deliveryrun'],
  [/^\/metafield-definitions/, 'metafielddefinition'],
  [/^\/shop\/bio-links/, 'biolink'],
  [/^\/templates/, 'template'],
  [/^\/menu-items/, 'menuitem'],
  [/^\/themes/, 'theme'],
  [/^\/shop\/draft-orders/, 'draftorder'],
  [/^\/shop\/ingredients\/:id/, 'ingredient'],
  [/^\/shop\/ingredient-categories/, 'ingredientcategory'],
  [/^\/invoices/, 'invoice'],
  [/^\/credit-notes/, 'creditnote'],
  [/^\/campaigns/, 'campaign'],
  [/^\/abandoned-carts/, 'abandonedcart'],
  [/^\/jobs/, 'job'],
  [/^\/billing\/invoices/, 'platforminvoice'],
  [/^\/udora\/connections/, 'udoraconnection'],
  [/^\/udora\/links/, 'udorashoplink'],
  [/^\/payment-settings\/nomod/, 'nomodcheckout'],
  [/^\/pos\/tills/, 'postill'],
  [/^\/pos\/shifts/, 'posshift'],
  [/^\/pos\/tables/, 'postable'],
  [/^\/pos\/choices/, 'poschoicegroup'],
  [/^\/pos\/price-lists/, 'pospricelist'],
  [/^\/pos\/codes\/table/, 'postable'],
  [/^\/pos\/guests/, 'posguestorder'],
  [/^\/pos\/bookings/, 'posbooking'],
  [/^\/buying\/suppliers/, 'supplier'],
  [/^\/buying\/items/, 'ingredient'],
  [/^\/buying\/notes/, 'buyingnote'],
  [/^\/buying\/requests/, 'pricerequest'],
  [/^\/buying\/orders/, 'purchaseorder'],
  [/^\/buying\/agreements/, 'supplieragreement'],
  [/^\/buying\/templates/, 'ordertemplate'],
  [/^\/buying\/complaints/, 'suppliercomplaint'],
  [/^\/buying\/bill-files/, 'supplierbillfile'],
  [/^\/buying\/bills/, 'supplierbill'],
  [/^\/buying\/payments/, 'supplierpayment'],
  [/^\/company-sales\/companies/, 'company'],
  [/^\/company-sales\/quotes/, 'quote'],
  [/^\/company-sales\/quote-templates/, 'quotetemplate'],
  [/^\/company-sales\/invoices/, 'companyinvoice'],
  [/^\/company-sales\/payments/, 'companypayment'],
  [/^\/company-sales\/standing-orders/, 'standingorder'],
  [/^\/company-sales\/standing-runs/, 'standingrun'],
  [/^\/company-sales\/reminder-steps/, 'duereminderstep'],
  [/^\/company-sales\/salespeople/, 'user'],
  [/^\/books\/expenses/, 'expense'],
  [/^\/books\/repeating/, 'repeatingcost'],
  [/^\/books\/spread/, 'spreadcost'],
  [/^\/books\/assets/, 'asset'],
  [/^\/books\/loans/, 'loan'],
  [/^\/books\/loan-payments/, 'loanpayment'],
  [/^\/books\/moves/, 'moneymove'],
  [/^\/books\/labels/, 'booklabel'],
  [/^\/books\/accounts/, 'bookaccount'],
  [/^\/books\/entries/, 'bookentry'],
  [/^\/books\/look\/stock/, 'ingredient'],
  [/^\/books\/look/, 'bookevent'],
];

// Not a row of a shop: a provider or a day, a file (staff-files.e2e-spec.ts), or the
// caller's own sign-ins. A bill at the till goes by a key the till made, unique per shop
// (pos-till.e2e-spec.ts).
const NO_ROW =
  /^\/(auth\/sessions|exports|pos\/(sales|tabs)|rider|uploads)\/|:provider|:day\b|:orderNr|:code\b|policy-pages\/:type/;

// A write that a plain empty body would stop at validation.
const QUOTE = {
  v: 1, lines: [], showDiscounts: true, photos: [], orderType: 'pickup',
};
const TODAY = dubaiDay();
const BODIES: Record<string, object> = {
  'PATCH /orders/:id/status': { status: 'confirmed' },
  'POST /orders/:id/notes': { note: 'x' },
  'PATCH /orders/:id/items': { items: [{ productId: 1, quantity: 1 }] },
  'PATCH /orders/:id/delivery-fee': { deliveryFee: 1 },
  'POST /customers/:id/notes': { body: 'x' },
  'POST /customers/:id/merge': { duplicateIds: [1], confirm: 'MERGE' },
  'POST /customers/:id/merge-preview': { duplicateIds: [1] },
  'PUT /customers/:id/consent': { channel: 'email', status: 'withdrawn' },
  'POST /customers/:id/store-credit/adjustments': {
    amount: 5,
    direction: 'grant',
    reason: 'test',
    currency: 'AED',
  },
  'POST /customers/:id/loyalty/adjustments': { points: 5, reason: 'test' },
  'PATCH /products/:id/availability': { status: 'Unavailable' },
  'PUT /products/:id/options': { options: [] },
  'POST /channels/connections/:id/enabled': { enabled: false },
  'POST /channels/connections/:id/prep-time': { minutes: 5 },
  'POST /channels/unmapped-items/:id/resolve': { productId: 1 },
  'PUT /udora/connections/:id/credentials': { apiToken: 'x' },
  'POST /auth/users/:id/reset-password': { delivery: 'link' },
  'POST /auth/users/:id/invite': { delivery: 'link' },
  'PUT /purchase-orders/:id/lines': {
    lines: [{ ingredientId: 1, quantity: 1, unitCost: 1 }],
  },
  'POST /purchase-orders/:id/receive': { lines: [{ lineId: 1, quantity: 1 }] },
  'POST /delivery-runs/:id/stops': { orderIds: [1] },
  'PUT /delivery-runs/:id/stops/order': { stopIds: [1] },
  'PUT /templates/:id/products': { products: [] },
  'PUT /templates/:id/collections': { collections: [] },
  'POST /shop/draft-orders/:id/mark-paid': { method: 'cash' },
  'POST /outlets/:outletId/delivery-zones': { name: 'x', fee: 1 },
  'PUT /delivery-runs/by-order/:orderId/photo-visibility': { hidden: true },
  'PATCH /reviews/:id/featured': { featured: true },
  'PATCH /affiliates/orders/:id/status': { status: 'approved' },
  'PUT /pos/tills/:id': { name: 'x' },
  'POST /pos/tables/:id/open': { key: 'cross-shop-table-1' },
  'PUT /pos/choices/:id': {
    name: 'x',
    minPick: 0,
    maxPick: 1,
    choices: [{ name: 'x', extraPrice: 0 }],
    productIds: [],
  },
  'POST /pos/shifts/:id/moves': {
    key: 'cross-shop-move-1',
    direction: 'in',
    amount: 1,
    reason: 'test',
  },
  'PUT /pos/price-lists/:id': {
    name: 'x',
    percentOff: 5,
    cashierMayChoose: false,
    prices: [],
    customerIds: [],
  },
  'POST /pos/bookings/:id/status': { status: 'confirmed' },
  'PUT /pos/bookings/:id/table': { tableId: 1 },
  'POST /pos/bookings/:id/seat': { key: 'cross-shop-seat-1', tableId: 1 },
  'POST /pos/shifts/:id/check': { counts: [{ method: 'cash', counted: 1 }] },
  'POST /pos/shifts/:id/close': { counts: [{ method: 'cash', counted: 1 }] },
  'PATCH /buying/suppliers/:id': { paymentDays: 5 },
  'POST /buying/suppliers/:id/prices': { ingredientId: 1, minQuantity: 1, price: 1 },
  'PUT /buying/suppliers/:id/prices/:priceId': { ingredientId: 1, minQuantity: 1, price: 1 },
  'POST /buying/items/:id/units': { name: 'Box', factor: 2 },
  'PUT /buying/items/:id/bill-policy': { billPolicy: 'ordered' },
  'PUT /buying/items/:id/suppliers': { supplierIds: [1] },
  'PUT /buying/requests/:id': {
    outletId: 1,
    supplierIds: [1],
    lines: [{ ingredientId: 1, quantity: 1 }],
  },
  'POST /buying/requests/:id/choose': {
    choices: [{ lineId: 1, supplierId: 1 }],
    closeOthers: true,
  },
  'POST /buying/requests/:id/suppliers/:supplierId/send': { how: 'print' },
  'PUT /buying/requests/:id/suppliers/:supplierId/answer': { declined: true, prices: [] },
  'POST /buying/orders/:id/send': { how: 'print' },
  'POST /buying/orders/:id/close-short': { reason: 'x' },
  'POST /buying/orders/:id/receipts/:receiptId/reverse': {
    reason: 'x',
    clientKey: 'cross-shop-reverse-1',
  },
  'POST /buying/orders/:id/costs': { kind: 'freight', amount: 1, splitBy: 'value' },
  'POST /buying/agreements/:id/order': { outletId: 1, lines: [{ lineId: 1, quantity: 1 }] },
  'PUT /buying/templates/:id': {
    supplierId: 1,
    name: 'x',
    lines: [{ ingredientId: 1, quantity: 1 }],
  },
  'POST /buying/templates/:id/order': { outletId: 1 },
  'POST /buying/complaints/:id/solve': { reason: 'x' },
  'PUT /buying/bills/:id': {
    supplierId: 1,
    kind: 'bill',
    billDate: '2026-01-01',
    currency: 'AED',
    lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxKind: 'none', taxRate: 0 }],
  },
  'POST /buying/bills/:id/void': { reason: 'x' },
  'POST /buying/payments/:id/void': { reason: 'x' },
  'PUT /company-sales/companies/:id': { kind: 'company', name: 'X' },
  'POST /company-sales/companies/:id/archive': { archived: true },
  'POST /company-sales/companies/:id/people': { name: 'X' },
  'PUT /company-sales/companies/:id/people/:personId': { name: 'X' },
  'POST /company-sales/companies/:id/addresses': { label: 'X', address: 'X' },
  'PUT /company-sales/companies/:id/addresses/:addressId': { label: 'X', address: 'X' },
  'POST /company-sales/companies/:id/statement/send': {
    email: 'x@example.com', from: '2026-01-01', to: '2026-01-31',
  },
  'POST /company-sales/companies/:id/payments': {
    direction: 'in', paidOn: '2026-01-01', method: 'bank', amount: 1, currency: 'AED', clientKey: 'cross-shop-1',
  },
  'POST /company-sales/companies/:id/use-credit': { currency: 'AED' },
  'POST /company-sales/payments/:id/take-back': { reason: 'x' },
  'POST /company-sales/invoices/:id/send': { email: 'x@example.com' },
  'POST /company-sales/invoices/:id/credit': { reason: 'x', billAgain: false, clientKey: 'cross-shop-2' },
  'PUT /company-sales/standing-orders/:id': {
    companyId: 1, outletId: 1, name: 'X', every: 'week', everyCount: 1, weekdays: [], startsOn: '2026-01-01', leadDays: 1, content: QUOTE,
  },
  'POST /company-sales/standing-orders/:id/pause': { paused: true },
  'PUT /company-sales/reminder-steps/:id': { days: 1, subject: 'X', body: 'X', isOn: false },
  'PUT /company-sales/quotes/:id': {
    updatedAt: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01', outletId: 1, content: QUOTE,
  },
  'POST /company-sales/quotes/:id/answer': { text: 'x' },
  'POST /company-sales/quotes/:id/accept': { extras: [], name: 'X' },
  'PUT /company-sales/quotes/:id/delivery': { address: 'X' },
  'PUT /company-sales/salespeople/:userId': { commissionPercent: 1 },
  'PUT /company-sales/salespeople/:userId/target': { month: '2026-01', amount: 1 },
  'POST /books/expenses/:id/confirm': {
    clientKey: 'cross-shop-3', category: 'other', description: 'x', total: 1, taxKind: 'none', paidWith: 'bank', spentOn: TODAY,
  },
  'POST /books/expenses/:id/paid-back': { paidOn: TODAY, paidWith: 'bank' },
  'POST /books/expenses/:id/take-back': { reason: 'x' },
  'POST /books/assets/:id/sell': { soldOn: TODAY, soldFor: 1, paidInto: 'bank' },
  'POST /books/loans/:id/payments': {
    clientKey: 'cross-shop-4', paidOn: TODAY, paidWith: 'bank', principal: 1, interest: 0,
  },
  'POST /books/moves/:id/take-back': { reason: 'x' },
  'PUT /books/labels/:id': { name: 'X' },
  'PUT /books/accounts/:id': { code: '9999', name: 'X' },
  'POST /books/entries/:id/reverse': { clientKey: 'cross-shop-5', day: TODAY, reason: 'x' },
};

const MISSING = 999999999;

describe("Another shop's ids", () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let a: W5Shop;
  let b: W5Shop;
  const ids: Record<string, number> = {};
  const created: [string, number][] = [];

  beforeAll(async () => {
    fx = await bootDriverFixture();
    a = await fx.f.setupShop('ids-a');
    b = await fx.f.setupShop('ids-b');
    await enableRiders(fx.db, a.shopId);
    // Off, every till route answers 404 before it looks at the id.
    await enablePos(fx.db, a.shopId);
    await fx.db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'buying_plus', 1), (?, 'company_sales', 1), (?, 'books', 1)`,
      [a.shopId, a.shopId, a.shopId],
    );
    // Not started, every route of the books would stop before it looks at the id.
    await booksOf(fx.app, fx.db, a).start(plusDays(TODAY, -5));
    await fx.db.transaction(async (conn) => {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        for (const table of new Set(TABLES.map(([, t]) => t))) {
          ids[table] = await rowOf(conn, table);
        }
      } finally {
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    });
  });
  afterAll(async () => {
    for (const [table, id] of created.reverse()) {
      await fx.db.execute(`DELETE FROM \`${table}\` WHERE id = ?`, [id]);
    }
    await fx.app.close();
  });

  // The row the shop already has, else the smallest one the table accepts.
  async function rowOf(conn: PoolConnection, table: string): Promise<number> {
    const [columns] = await conn.query<RowDataPacket[]>(
      `SELECT COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_TYPE AS full,
              IS_NULLABLE = 'YES' OR COLUMN_DEFAULT IS NOT NULL OR EXTRA <> '' AS optional
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    const has = (name: string) => columns.some((c) => c.name === name);
    if (has('shopId')) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM \`${table}\` WHERE shopId = ? ORDER BY id LIMIT 1`,
        [b.shopId],
      );
      if (rows[0]) return rows[0].id as number;
    }
    const row: Record<string, unknown> = {};
    for (const c of columns) {
      const name = c.name as string;
      const type = c.type as string;
      if (name === 'shopId') row[name] = b.shopId;
      else if (name.endsWith('Id') && ids[name.slice(0, -2)] !== undefined) {
        row[name] = ids[name.slice(0, -2)];
      } else if (table === 'job' && name === 'status') row[name] = 'failed';
      else if (Number(c.optional)) continue;
      else if (type === 'enum')
        row[name] = /'([^']*)'/.exec(c.full as string)![1];
      else if (/^(int|bigint)$/.test(type)) row[name] = 900000 + b.shopId;
      else if (/int|decimal|double|float/.test(type)) row[name] = 1;
      else if (/date|time/.test(type)) row[name] = new Date();
      else if (type === 'json') row[name] = '{}';
      else if (/currency/i.test(name)) row[name] = 'AED';
      else {
        const max = Number(/\((\d+)\)/.exec(c.full as string)?.[1] ?? 40);
        row[name] = `x${b.shopId}`.slice(0, max);
      }
    }
    const [res] = await conn.query('INSERT INTO ?? SET ?', [table, row]);
    const id = (res as { insertId: number }).insertId;
    created.push([table, id]);
    return id;
  }

  const rowsOfB = async () => {
    const out: Record<string, string> = {};
    for (const [table, id] of Object.entries(ids)) {
      // A failed job may be touched by the worker of another test file.
      if (table === 'job') continue;
      out[table] = JSON.stringify(
        await fx.db.query(`SELECT * FROM \`${table}\` WHERE id = ?`, [id]),
      );
    }
    return out;
  };

  it('answers like a missing row on every route, and changes nothing', async () => {
    const routes = allRoutes(fx.app).filter(
      (r) => !r.isPublic && /[:*]/.test(r.path) && !NO_ROW.test(r.path),
    );
    const tableOf = (path: string) => TABLES.find(([re]) => re.test(path))?.[1];
    expect(routes.filter((r) => !tableOf(r.path)).map((r) => r.key)).toEqual(
      [],
    );
    expect(routes.length).toBeGreaterThan(150);

    const call = async (
      key: string,
      method: string,
      path: string,
      id: number,
    ) => {
      let n = 0;
      const url = path.replace(/[:*]([A-Za-z]+)/g, (_, name: string) => {
        if (name === 'ownerType') return 'product';
        if (name === 'kind') return 'fulfilment';
        return n++ === 0 ? String(id) : '1';
      });
      const res = await request(fx.app.getHttpServer())
        [method as 'get'](url)
        .set('Authorization', `Bearer ${a.adminToken}`)
        .send(method === 'get' ? undefined : (BODIES[key] ?? {}));
      return `${res.status} ${(res.text ?? '')
        .replace(/"(timestamp|requestId)":"[^"]*",?/g, '')
        .replace(new RegExp(`\\b${id}\\b`, 'g'), '#')}`;
    };

    const before = await rowsOfB();
    const different: string[] = [];
    for (let i = 0; i < routes.length; i += 10) {
      await Promise.all(
        routes.slice(i, i + 10).map(async (r) => {
          const table = tableOf(r.path)!;
          const theirs = await call(r.key, r.method, r.path, ids[table]);
          const missing = await call(r.key, r.method, r.path, MISSING);
          if (theirs.startsWith('429') || missing.startsWith('429')) return;
          // A 400 for a body would hide that the id was never looked at. The photo: books.e2e-spec.ts.
          if (/^\/books\b(?!.*file)/.test(r.path) && !theirs.startsWith('404'))
            different.push(`${r.key}: ${theirs}`);
          if (theirs !== missing)
            different.push(`${r.key}: ${theirs} | ${missing}`);
        }),
      );
    }
    expect(different).toEqual([]);
    expect(await rowsOfB()).toEqual(before);
  });

  it("refuses another shop's branch on a rider and another shop's collection on a page rule, like missing ones", async () => {
    const post = (path: string, body: object) =>
      request(fx.app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${a.adminToken}`)
        .send(body);
    const answers = async (
      path: string,
      body: (id: number) => object,
      id: number,
    ) => {
      const seen: string[] = [];
      for (const value of [id, MISSING]) {
        const res = await post(path, body(value));
        seen.push(`${res.status} ${(res.body as { message: string }).message}`);
      }
      return seen;
    };
    let n = 0;
    expect(
      await answers(
        '/auth/branch-users',
        (id) => ({
          name: 'Rider',
          phone: `+97150${String(Date.now() + n++).slice(-7)}`,
          role: 'rider',
          delivery: 'link',
          outletIds: [id],
        }),
        b.outletId,
      ),
    ).toEqual(Array(2).fill('400 Outlet does not belong to this shop'));
    expect(
      await answers(
        '/templates',
        (id) => ({
          title: `Rule ${n++}`,
          type: 'RULE_BASED',
          rules: { collectionId: id },
        }),
        ids.collection,
      ),
    ).toEqual(Array(2).fill('400 Choose a collection from the list'));
  });
});
