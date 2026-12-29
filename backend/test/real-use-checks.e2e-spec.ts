import 'dotenv/config';
import type { RowDataPacket } from 'mysql2/promise';
import * as email from '../src/common/email';
import {
  asPart,
  mapsOnOwnAddress,
  NOBODY_PAYS_AFTER,
  nobodyPays,
} from '../src/platform-health/shop-checks';
import { PlatformHealthService } from '../src/platform-health/platform-health.service';
import { UnpaidOrdersService } from '../src/ready-to-sell/unpaid-orders.service';
import { bootDriverFixture, type W5Shop } from './helpers/driver-fixture';
import { enablePos } from './helpers/pos';

jest.mock('../src/common/email', () => ({
  ...jest.requireActual<typeof email>('../src/common/email'),
  sendEmailOrThrow: jest.fn(),
}));
const send = jest.mocked(email.sendEmailOrThrow);
jest.setTimeout(120_000);

type Fixture = Awaited<ReturnType<typeof bootDriverFixture>>;

describe('Orders and shops that need a second look (e2e)', () => {
  let fx: Fixture;
  let shop: W5Shop;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    shop = await fx.f.setupShop('second-look');
  });
  afterAll(() => fx.app.close());

  const online = async (
    status: string,
    method: string | null = 'card_online',
  ) => {
    const o = await fx.deliveryOrder(shop, { status });
    await fx.db.execute(
      `UPDATE \`order\` SET paymentMethod = ?, paymentLinkToken = IF(? IS NULL, UUID(), NULL) WHERE id = ?`,
      [method, method, o.id],
    );
    return o.id;
  };
  const staff = () => fx.h(shop.adminToken);
  const move = (id: number, status: string) =>
    fx.r().patch(`/orders/${id}/status`).set(staff()).send({ status });
  const allow = (orderIds: number[], reason: string, token = shop.adminToken) =>
    fx
      .r()
      .post('/orders/unpaid-ok')
      .set(fx.h(token))
      .send({ orderIds, reason });

  describe('an online order nobody paid', () => {
    it('is not prepared until staff say why, and the reason is kept', async () => {
      const id = await online('confirmed');
      const refused = await move(id, 'preparing').expect(409);
      expect(refused.body).toMatchObject({
        code: 'order_unpaid',
        details: [{ orderId: id }],
      });
      await allow([id], '  ').expect(400);
      const ok = await allow([id], 'Paid by bank transfer').expect(201);
      expect(ok.body).toEqual({ allowed: [id] });
      // Said once, kept once.
      expect((await allow([id], 'Another story')).body).toEqual({
        allowed: [],
      });
      await move(id, 'preparing').expect(200);
      await move(id, 'out_for_delivery').expect(200);
      const log = await fx.db.query<RowDataPacket[]>(
        `SELECT after FROM auditlog WHERE action = 'order.unpaid_allowed' AND entityId = ?`,
        [id],
      );
      expect(log).toHaveLength(1);
      expect(log[0].after).toEqual({ reason: 'Paid by bank transfer' });
      const history = await fx.r().get(`/orders/${id}/history`).set(staff());
      expect(history.body).toContainEqual(
        expect.objectContaining({
          status: 'unpaid_allowed',
          detail: 'Paid by bank transfer',
        }),
      );
    });

    it('is held back for a pay link and for pay later too, not for cash, a paid order or one covered by a gift card', async () => {
      await move(await online('confirmed', null), 'preparing').expect(409);
      await move(await online('confirmed', 'tabby'), 'preparing').expect(409);
      await move(
        await online('confirmed', 'cash_on_pickup'),
        'preparing',
      ).expect(200);
      const paid = await online('confirmed');
      await fx.db.execute(
        `UPDATE \`order\` SET paymentStatus = 'paid' WHERE id = ?`,
        [paid],
      );
      await move(paid, 'preparing').expect(200);
      const covered = await online('confirmed');
      await fx.db.execute(
        `UPDATE \`order\` SET giftCardAmount = total WHERE id = ?`,
        [covered],
      );
      await move(covered, 'preparing').expect(200);
      // Entered by staff, no pay link: nothing says it is paid online.
      const byHand = await fx.deliveryOrder(shop, { status: 'confirmed' });
      await fx.db.execute(
        `UPDATE \`order\` SET paymentMethod = NULL WHERE id = ?`,
        [byHand.id],
      );
      await move(byHand.id, 'preparing').expect(200);
    });

    it('many at once: only the unpaid ones are held back, and said so', async () => {
      const unpaid = await online('confirmed');
      const fine = await online('confirmed', 'cash_on_delivery');
      const res = await fx
        .r()
        .patch('/orders/bulk-status')
        .set(staff())
        .send({ orderIds: [unpaid, fine], status: 'preparing' })
        .expect(200);
      expect(res.body).toMatchObject({
        succeeded: 1,
        results: [
          { orderId: unpaid, success: false, code: 'order_unpaid' },
          { orderId: fine, success: true },
        ],
      });
    });

    it('does not leave with a rider run or a courier either', async () => {
      const id = await online('preparing');
      const driver = await fx.createDriver(shop);
      const run = await fx.createRun(shop, driver.id, [id]);
      const go = () =>
        fx.r().post(`/delivery-runs/${run.id}/dispatch`).set(staff());
      expect((await go().expect(409)).body).toMatchObject({
        code: 'order_unpaid',
      });
      const other = await online('preparing');
      const courier = { carrier: 'X', price: 10, destination: 'Dubai' };
      await fx
        .r()
        .post(`/orders/${other}/external-delivery`)
        .set(staff())
        .send(courier)
        .expect(409);
      await allow([id, other], 'The owner knows the customer').expect(201);
      await go().expect(201);
      await fx
        .r()
        .post(`/orders/${other}/external-delivery`)
        .set(staff())
        .send(courier)
        .expect(201);
    });

    it('stays off the kitchen screens until then', async () => {
      await enablePos(fx.db, shop.shopId);
      const id = await online('confirmed');
      await fx
        .r()
        .put('/pos/stations')
        .set(staff())
        .send({
          stations: [{ name: 'Kitchen', takesRest: true, collectionIds: [] }],
        })
        .expect(200);
      await fx
        .r()
        .put('/pos/settings')
        .set(staff())
        .send({ kitchenOrders: 'all' })
        .expect(200);
      const onBoard = () =>
        fx
          .r()
          .get(`/pos/kitchen?outletId=${shop.outletId}`)
          .set(staff())
          .expect(200);
      const tickets = () =>
        fx.db.query<RowDataPacket[]>(
          `SELECT id FROM posticket WHERE orderId = ?`,
          [id],
        );
      await onBoard();
      expect(await tickets()).toHaveLength(0);
      await allow([id], 'Paid in the shop').expect(201);
      await onBoard();
      expect(await tickets()).toHaveLength(1);
    });

    it("another shop's order is not found", async () => {
      const id = await online('confirmed');
      const stranger = await fx.f.setupShop('second-look-b');
      await allow([id], 'Let it go', stranger.adminToken).expect(404);
      await move(id, 'preparing').expect(409);
    });
  });

  describe('the list for platform admins', () => {
    it('names no customer, leaves out cash to collect, and is for them only', async () => {
      const chased = await online('delivered');
      const cash = await online('delivered', 'cash_on_delivery');
      const waiting = await online('confirmed');
      const byHand = await fx.deliveryOrder(shop, { status: 'delivered' });
      await fx.db.execute(
        `UPDATE \`order\` SET paymentMethod = NULL WHERE id = ?`,
        [byHand.id],
      );
      const { orders } = await fx.app.get(UnpaidOrdersService).list();
      const kind = (id: number) => orders.find((o) => o.id === id)?.kind;
      expect(kind(chased)).toBe('online');
      expect(kind(cash)).toBeUndefined();
      expect(kind(waiting)).toBeUndefined();
      expect(kind(byHand.id)).toBe('unknown');
      expect(JSON.stringify(orders)).not.toMatch(/Layla|0501112233|layla@/);
      await fx
        .r()
        .get('/platform-admin/unpaid-orders')
        .set(staff())
        .expect(404);
    });
  });

  describe('shoppers who choose to pay online and never do', () => {
    const now = new Date();
    const website = async (to: W5Shop, phone: string, over = '') => {
      const o = await fx.deliveryOrder(to, { status: 'cancelled' });
      await fx.db.execute(
        `UPDATE \`order\` SET source = 'website', paymentMethod = 'card_online', customerPhone = ?,
                createdAt = NOW(3) - INTERVAL 2 HOUR, paymentSessionId = CONCAT('cs_', id)${over} WHERE id = ?`,
        [phone, o.id],
      );
      return o.id;
    };

    it('warns after several shoppers in a row, and stops when somebody pays', async () => {
      const s = await fx.f.setupShop('nobody-pays');
      await fx.f.createProduct(s);
      await fx.f.publish(s);
      for (let i = 0; i < NOBODY_PAYS_AFTER - 1; i++)
        await website(s, `050000000${i}`);
      const look = () => nobodyPays(fx.db, now, s.shopId);
      expect(await look()).toEqual([]);
      await website(s, '0500000009');
      const [found] = await look();
      expect(found).toMatchObject({
        key: 'nobody_pays',
        part: `shop:${s.shopId}:pays:card_online`,
      });
      expect(found.detail).toContain('The payment page opened every time.');
      expect(found.detail).not.toContain('0500000');
      await website(s, '0500000001', `, paymentStatus = 'paid'`);
      expect(await look()).toEqual([]);
    });

    it('one person trying things out is not a pattern, a page that never opens is', async () => {
      const s = await fx.f.setupShop('one-tester');
      await fx.f.createProduct(s);
      await fx.f.publish(s);
      for (let i = 0; i < NOBODY_PAYS_AFTER; i++)
        await website(s, '0500000001');
      expect(await nobodyPays(fx.db, now, s.shopId)).toEqual([]);
      await fx.db.execute(
        `UPDATE \`order\` SET paymentSessionId = NULL WHERE shopId = ?`,
        [s.shopId],
      );
      const [found] = await nobodyPays(fx.db, now, s.shopId);
      expect(found.detail).toContain('did not open for any of them');
    });
  });

  describe("the map on a shop's own web address", () => {
    it('is a problem with the exact line to add, until a map loads there; one email each way', async () => {
      const s = await fx.f.setupShop('own-map');
      await fx.f.createProduct(s);
      await fx.f.publish(s);
      const host = `flowers-${s.shopId}.example.com`;
      const look = () => mapsOnOwnAddress(fx.db, s.shopId);
      expect(await look()).toEqual([]);
      await fx.db.execute(
        `UPDATE shop SET domainType = 'custom', customDomain = ?, customDomainStatus = 'verified' WHERE id = ?`,
        [host, s.shopId],
      );
      const [found] = await look();
      expect(found.lines).toEqual([`https://${host}/*`]);

      const before = process.env.ALERT_EMAILS;
      process.env.ALERT_EMAILS = 'own-map@example.com';
      const health = fx.app.get(PlatformHealthService);
      send.mockClear();
      await health.digest([asPart(found)]);
      await health.digest([asPart(found)]);
      await health.notify();
      const mine = () =>
        send.mock.calls.filter((c) => `${c[1]} ${c[2]}`.includes(host));
      expect(mine()).toHaveLength(1);
      expect(mine()[0][2]).toContain(`https://${host}/*`);

      const tell = (path: string, extra = {}, at = host) =>
        fx
          .r()
          .post(`/public/${s.slug}/${path}`)
          .send({ host: at, ...extra })
          .expect(204);
      // Another address says nothing about this one.
      await tell('maps-ok', {}, 'elsewhere.example.com');
      expect(await look()).toHaveLength(1);
      await tell('maps-ok');
      expect(await look()).toEqual([]);
      await health.digest([]);
      await health.notify();
      expect(mine()).toHaveLength(2);
      expect(mine()[1][2]).toContain('no longer a problem');

      // Google refuses it later: a problem again.
      await new Promise((r) => setTimeout(r, 5));
      await tell('maps-error', { code: 'RefererNotAllowedMapError' });
      expect((await look())[0].detail).toContain('RefererNotAllowedMapError');
      if (before === undefined) delete process.env.ALERT_EMAILS;
      else process.env.ALERT_EMAILS = before;
    });
  });
});
