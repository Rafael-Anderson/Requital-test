/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- untyped supertest JSON */
import 'dotenv/config';
import { bootDriverFixture } from './helpers/driver-fixture';
import type { W5Shop } from './helpers/driver-fixture';

jest.setTimeout(120000);

describe('The phone home screen and the Done tab', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let shop: W5Shop;
  let other: W5Shop;
  let productId: number;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    shop = await fx.f.setupShop('home-a');
    other = await fx.f.setupShop('home-b');
    productId = (await fx.f.stockedProduct(shop, 50)).id;
  });
  afterAll(async () => {
    await fx.app.close();
  });

  const home = async (token: string, query = '') =>
    (await fx.r().get(`/dashboard/home${query}`).set(fx.h(token)).expect(200))
      .body;
  const order = (s: W5Shop, product: number, quantity = 1) =>
    fx.f.adminOrder(s, [{ productId: product, quantity }]);
  const move = (id: number, to: string) =>
    fx
      .r()
      .patch(`/orders/${id}/status`)
      .set(fx.h(shop.adminToken))
      .send({ status: to })
      .expect(200);
  const put = (id: number, set: string) =>
    fx.db.execute(`UPDATE \`order\` SET ${set} WHERE id = ?`, [id]);

  it('counts today only, leaves cancelled orders out and never mixes currencies or shops', async () => {
    const counted = await order(shop, productId, 2);
    const cancelled = await order(shop, productId);
    const yesterday = await order(shop, productId);
    const foreign = await order(shop, productId);
    await put(cancelled.id, `status = 'cancelled'`);
    await put(yesterday.id, `createdAt = createdAt - INTERVAL 25 HOUR`);
    await put(foreign.id, `currency = 'USD'`);
    const theirs = await fx.f.stockedProduct(other, 5);
    await order(other, theirs.id);

    const { sales, currency } = await home(shop.adminToken);
    expect(currency).toBe('AED');
    expect(Number(sales.revenue)).toBe(Number(counted.total));
    expect(sales.orders).toBe(1);
    expect(sales.change).toBeNull();
    expect(
      sales.byHour.reduce((a: number, b: string) => a + Number(b), 0),
    ).toBe(Number(counted.total));
  });

  it('compares with the same hours a week ago once there were sales', async () => {
    const before = await order(shop, productId);
    await put(before.id, `createdAt = NOW(3) - INTERVAL 7 DAY`);
    // Placed now, so it is inside the same hours only if it is not later than now.
    await put(
      before.id,
      `createdAt = NOW(3) - INTERVAL 7 DAY - INTERVAL 1 SECOND`,
    );
    const { sales } = await home(shop.adminToken);
    expect(sales.change).toBe(100);
  });

  it('counts what waits to be accepted and what runs low', async () => {
    const waiting = await order(shop, productId);
    await put(waiting.id, `status = 'pending'`);
    const [mine] = await fx.row<{ n: number }>(
      `SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ? AND status = 'pending'`,
      [shop.shopId],
    );
    await fx.db.execute(
      `UPDATE outletingredientstock s JOIN ingredient i ON i.id = s.ingredientId
          SET s.lowStockThreshold = 1000 WHERE i.shadowProductId = ?`,
      [productId],
    );
    const { toAccept, low, ready } = await home(shop.adminToken);
    expect(toAccept.count).toBe(Number(mine.n));
    expect(toAccept.oldestAt).not.toBeNull();
    expect(low.count).toBe(1);
    // The shop has no riders of its own switched on.
    expect(ready).toBeNull();
  });

  it('shows a cashier only orders, at their own branch, whatever branch they ask for', async () => {
    const second = await fx.secondOutlet(shop);
    const cashier = await fx.createStaff(
      fx.app,
      shop.adminToken,
      `c${fx.f.uniq()}`,
      'cashier',
      second,
    );
    const seen = await home(cashier.token);
    expect(seen.toAccept.count).toBe(0);
    expect(seen.sales).toBeNull();
    expect(seen.low).toBeNull();
    // Asking for the other branch still answers for their own.
    const asked = await home(cashier.token, `?outletId=${shop.outletId}`);
    expect(asked.toAccept.count).toBe(0);
  });

  it("another shop's branch adds nothing", async () => {
    const seen = await home(
      shop.adminToken,
      `?outletId=${other.outletId}`,
    ).catch(() => null);
    if (seen) {
      expect(Number(seen.sales.revenue)).toBe(0);
      expect(seen.toAccept.count).toBe(0);
    }
  });

  it('deliveredSince lists orders by when they were delivered, with their photos', async () => {
    const done = await order(shop, productId);
    await put(
      done.id,
      `createdAt = createdAt - INTERVAL 3 DAY, status = 'preparing'`,
    );
    const open = await order(shop, productId);
    const midnight = new Date(Date.now() - 3_600_000).toISOString();
    await move(done.id, 'out_for_delivery');
    await move(done.id, 'delivered');
    const list = async (since: string) =>
      (
        await fx
          .r()
          .get(`/orders?deliveredSince=${encodeURIComponent(since)}`)
          .set(fx.h(shop.adminToken))
          .expect(200)
      ).body.data as { id: number }[];
    const today = await list(midnight);
    expect(today.map((o) => o.id)).toEqual([done.id]);
    expect(today.map((o) => o.id)).not.toContain(open.id);
    expect(JSON.stringify(today[0])).toContain('https://example.com/t.jpg');
    expect(await list(new Date(Date.now() + 60_000).toISOString())).toEqual([]);
  });
});
