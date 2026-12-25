/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { bootDriverFixture } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';

jest.setTimeout(120000);

// A day on the dashboard is a day where the shop is, and a sum is only ever the shop's own
// currency. The activity log's dates follow the same rule.
describe('Dashboard and activity log in the shop’s own time zone and currency', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let shop: W5Shop;
  let other: W5Shop;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    shop = await fx.f.setupShop('dash-tz');
    other = await fx.f.setupShop('dash-other');
    // New York: behind UTC, and its clocks change on 1 November 2026.
    await fx.db.execute(
      `UPDATE shop SET timezone = 'America/New_York' WHERE id = ?`,
      [shop.shopId],
    );
    const product = (await fx.f.stockedProduct(shop, 50)).id;
    const put = async (at: string, total: string, currency = 'AED') => {
      const { id } = await fx.f.adminOrder(shop, [
        { productId: product, quantity: 1 },
      ]);
      await fx.db.execute(
        `UPDATE \`order\` SET createdAt = ?, total = ?, currency = ? WHERE id = ?`,
        [new Date(at), total, currency, id],
      );
    };
    await put('2026-10-31T03:59:00Z', '1.00'); // 30 Oct, one minute to midnight
    await put('2026-10-31T04:00:00Z', '10.00'); // 31 Oct, the first minute
    await put('2026-11-02T04:59:00Z', '100.00'); // 1 Nov is 25 hours long: still that day
    await put('2026-11-02T05:00:00Z', '1000.00'); // 2 Nov
    await put('2026-10-31T12:00:00Z', '7.500', 'KWD');
  });
  afterAll(async () => {
    await fx.app.close();
  });

  const get = async (path: string, token = shop.adminToken) =>
    (await fx.r().get(path).set(fx.h(token)).expect(200)).body;
  const range = 'from=2026-10-31&to=2026-11-01';

  it('puts each sale on the shop’s own day, over a clock change too', async () => {
    expect(await get(`/dashboard/revenue-daily?${range}`)).toEqual([
      { date: '2026-10-31', revenue: 10 },
      { date: '2026-11-01', revenue: 100 },
    ]);
  });

  it('never adds another currency to the total, and names it beside', async () => {
    const summary = await get(`/dashboard/summary?${range}`);
    expect(summary.period).toEqual({ from: '2026-10-31', to: '2026-11-01' });
    expect(summary.revenue.current).toBe(110);
    expect(summary.avgBasketValue.current).toBe(55);
    // The two days before.
    expect(summary.revenue.previous).toBe(1);
    expect(summary.totalOrders).toBe(3);
    expect(summary.otherCurrencies).toEqual([
      { currency: 'KWD', revenue: 7.5, orders: 1 },
    ]);
  });

  it('does the same for today and for the phone’s home', async () => {
    const product = (await fx.f.stockedProduct(other, 9)).id;
    const ids: number[] = [];
    for (let i = 0; i < 2; i++)
      ids.push(
        (
          await fx.f.adminOrder(other, [{ productId: product, quantity: 1 }])
        ).id,
      );
    await fx.db.execute(
      `UPDATE \`order\` SET currency = 'BHD', total = '1.234' WHERE id = ?`,
      [ids[0]],
    );
    await fx.db.execute(`UPDATE \`order\` SET total = '20' WHERE id = ?`, [
      ids[1],
    ]);
    const apart = [{ currency: 'BHD', revenue: 1.234, orders: 1 }];
    const today = await get('/dashboard/today', other.adminToken);
    expect(today).toMatchObject({
      orders: 2,
      revenue: 20,
      otherCurrencies: apart,
    });
    const { sales } = await get('/dashboard/home', other.adminToken);
    expect(sales).toMatchObject({
      orders: 1,
      revenue: 20,
      otherCurrencies: apart,
    });
  });

  it('activity log: whole days where the shop is, several kinds at once, and names people know', async () => {
    const order = await fx.f.adminOrder(shop, [
      { productId: (await fx.f.stockedProduct(shop, 5)).id, quantity: 1 },
    ]);
    const add = (shopId: number, kind: string, id: number, at: string) =>
      fx.db.execute(
        `INSERT INTO auditlog (shopId, action, entityType, entityId, createdAt) VALUES (?, 'test.done', ?, ?, ?)`,
        [shopId, kind, id, new Date(at)],
      );
    await add(shop.shopId, 'order', order.id, '2026-10-31T03:59:00Z');
    await add(shop.shopId, 'order', order.id, '2026-10-31T04:00:00Z');
    await add(shop.shopId, 'supplier', 1, '2026-11-02T04:59:00Z');
    await add(shop.shopId, 'brand', 1, '2026-10-31T12:00:00Z');
    await add(shop.shopId, 'order', order.id, '2026-11-02T05:00:00Z');
    // The same order id written in another shop's log must not show its number there.
    await add(other.shopId, 'order', order.id, '2026-10-31T12:00:00Z');

    const mine = await get(`/audit-log?${range}&entityType=order,supplier`);
    expect(mine.total).toBe(2);
    expect(
      mine.data.map((e: any) => [e.entityType, e.entityName]),
    ).toEqual([
      ['supplier', null],
      [
        'order',
        String(
          (
            await fx.row<{ n: number }>(
              `SELECT shopOrderNumber AS n FROM \`order\` WHERE id = ?`,
              [order.id],
            )
          )[0].n,
        ),
      ],
    ]);
    const theirs = await get(`/audit-log?${range}`, other.adminToken);
    expect(theirs.data).toHaveLength(1);
    expect(theirs.data[0].entityName).toBeNull();
    await fx
      .r()
      .get('/audit-log?from=yesterday')
      .set(fx.h(shop.adminToken))
      .expect(400);
  });
});
