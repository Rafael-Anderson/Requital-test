import 'dotenv/config';
import request from 'supertest';
import type { RowDataPacket } from 'mysql2/promise';
import { AnalyticsRollupService } from '../src/analytics/analytics-rollup.service';
import { SalesSummaryService } from '../src/analytics/sales-summary.service';
import { bootApp, makeFixtures, body } from './helpers/w5-fixture';

jest.setTimeout(120000);

// One shop in AED: one order of its own (AED 100) and one that came in from an online shop
// in another currency (USD 40). Every report must show 100, never 140, and say that there is
// also USD 40.
describe('Two currencies are never added together (e2e)', () => {
  let app: Awaited<ReturnType<typeof bootApp>>['app'];
  let db: Awaited<ReturnType<typeof bootApp>>['db'];
  let f: ReturnType<typeof makeFixtures>;
  let shop: Awaited<ReturnType<typeof f.setupShop>>;
  let productId: number;
  let customerId: number;
  let foreignId: number;
  const USD = { currency: 'USD', revenue: 40, orders: 1 };

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    f = makeFixtures(app, db);
    shop = await f.setupShop('rc');
    productId = (await f.stockedProduct(shop, 100, { price: 100 })).id;
    await f.adminOrder(shop, [{ productId, quantity: 1 }]);
    foreignId = (await f.adminOrder(shop, [{ productId, quantity: 1 }])).id;
    await db.execute(
      `UPDATE \`order\` SET currency = 'USD', total = 40, channel = 'shopify', deliveryFee = 7, taxAmount = 3 WHERE id = ?`,
      [foreignId],
    );
    await db.execute(
      `UPDATE orderitem SET priceAtPurchase = 40 WHERE orderId = ?`,
      [foreignId],
    );
    await db.execute(
      `UPDATE orderitem SET unitCost = 25 WHERE orderId IN (SELECT id FROM \`order\` WHERE shopId = ?)`,
      [shop.shopId],
    );
    customerId = (await f.orderRow(foreignId)).customerId as number;
  });
  afterAll(() => app.close());

  const get = async <T>(path: string) =>
    body<T>(await request(f.http()).get(path).set(f.auth(shop)).expect(200));
  const csv = async (kind: string) =>
    (
      await request(f.http())
        .get(`/exports/${kind}`)
        .set(f.auth(shop))
        .expect(200)
    ).text;

  it('general report', async () => {
    expect(await get('/reports/general/summary')).toMatchObject({
      totalOrders: 2,
      grandTotal: 100,
      otherCurrencies: [USD],
    });
    const list = await get<{ data: { id: number; currency: string }[] }>(
      '/reports/general/orders',
    );
    expect(list.data.map((o) => o.currency).sort()).toEqual(['AED', 'USD']);
  });

  it('product sales', async () => {
    const res = await get<{ data: Record<string, unknown>[] }>(
      '/reports/product-sales',
    );
    expect(res.data[0]).toMatchObject({
      totalSalePrice: 100,
      otherCurrencies: [USD],
    });
  });

  it('margin report: a price in one currency is never set against a cost in another', async () => {
    expect(await get('/reports/margin/summary')).toMatchObject({
      revenue: 100,
      cost: 25,
      margin: 75,
      otherCurrencies: [{ currency: 'USD', revenue: 40 }],
    });
    const rows = await get<
      { currency: string; revenue: number; linesWithoutCost: number }[]
    >('/reports/margin/breakdown?dimension=product');
    expect(
      rows.map((r) => [r.currency, r.revenue, r.linesWithoutCost]),
    ).toEqual([
      ['AED', 100, 0],
      // The cost was paid in AED: no margin is claimed for this one.
      ['USD', 0, 1],
    ]);
  });

  it('customer list and customer page', async () => {
    const list = await get<{ data: { id: number }[] }>('/customers');
    const expected = {
      orderCount: 2,
      lifetimeValue: 100,
      otherCurrencies: [USD],
    };
    expect(list.data.find((c) => c.id === customerId)).toMatchObject(expected);
    expect(await get(`/customers/${customerId}`)).toMatchObject(expected);
  });

  it('downloads', async () => {
    const customers = await csv('customers');
    expect(customers).toContain('USD 40.00');
    expect(customers).not.toContain('140');
    const margin = await csv('margin');
    expect(margin).toContain('AED');
    expect(margin).toContain('USD');
    expect(margin).not.toContain('140');
  });

  it('daily figures and the summary email', async () => {
    const today = new Date().toLocaleDateString('en-CA', {
      timeZone: 'Asia/Dubai',
    });
    await app.get(AnalyticsRollupService).computeForShopDay(shop.shopId, today);
    const [day] = await db.query<RowDataPacket[]>(
      `SELECT SUM(orders) AS orders, SUM(revenue) AS revenue, SUM(delivery) AS delivery, SUM(tax) AS tax
         FROM dailyshopmetrics WHERE shopId = ?`,
      [shop.shopId],
    );
    expect(Number(day.orders)).toBe(2);
    expect(Number(day.revenue)).toBe(100);
    expect(Number(day.delivery)).toBe(0);
    expect(Number(day.tax)).toBeLessThan(5);

    await db.execute(
      `UPDATE shop SET notifyDailySalesSummary = 1, email = 'owner@x.test' WHERE id = ?`,
      [shop.shopId],
    );
    await app
      .get(SalesSummaryService)
      .runSweep(new Date(`${today}T19:30:00.000Z`));
    const [mail] = await db.query<RowDataPacket[]>(
      `SELECT payload FROM job WHERE shopId = ? AND idempotencyKey LIKE '%daily-sales-summary%'`,
      [shop.shopId],
    );
    const text = JSON.stringify(mail.payload);
    expect(text).toContain('Orders in USD: ');
    expect(text).toContain('40.00');
    expect(text).not.toContain('140');
  });

  it('affiliate totals', async () => {
    const affiliate = body<{ id: number }>(
      await request(f.http())
        .post('/affiliates')
        .set(f.auth(shop))
        .send({ name: 'Rc', mobile: '0501112223' }),
    );
    expect(affiliate.id).toBeDefined();
    const code = await db.execute(
      `INSERT INTO affiliatecode (shopId, affiliateId, code, promotionFor, commissionType, commissionValue, status)
       VALUES (?, ?, 'RCODE', 'all', 'percentage', 10, 'approved')`,
      [shop.shopId, affiliate.id],
    );
    for (const row of await db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE shopId = ?`,
      [shop.shopId],
    ))
      await db.execute(
        `INSERT INTO affiliateorder (shopId, orderId, affiliateCodeId, commissionAmount, status)
         VALUES (?, ?, ?, 1, 'approved')`,
        [shop.shopId, row.id as number, code.insertId],
      );
    expect(await get('/affiliates/summary')).toMatchObject({
      currency: 'AED',
      approvedOrderRevenue: 100,
      otherCurrencies: [USD],
    });
  });
});
