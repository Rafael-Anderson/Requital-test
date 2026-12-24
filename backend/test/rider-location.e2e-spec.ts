/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- untyped supertest JSON */
import 'dotenv/config';
import { bootDriverFixture, type W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';
import { STAFF_ACCESS_COOKIE } from '../src/auth/auth.constants';
import { RiderLocationService } from '../src/riders/rider-location.service';

jest.setTimeout(300000);

const HERE = { lat: 25.2048, lng: 55.2708, accuracy: 12 };

describe('Where a rider is, and steps sent late', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let a: W5Shop;
  let b: W5Shop;
  let service: RiderLocationService;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    service = fx.app.get(RiderLocationService);
    a = await fx.f.setupShop('loc-a');
    b = await fx.f.setupShop('loc-b');
    await enableRiders(fx.db, a.shopId);
    await enableRiders(fx.db, b.shopId);
  });
  afterAll(async () => {
    await fx.app.close();
  });

  const call = (
    m: 'get' | 'post' | 'put' | 'delete',
    token: string,
    path: string,
    data: object = {},
  ) => fx.r()[m](path).set(fx.h(token)).send(data);
  const report = (key: string, data: object = HERE) =>
    fx.r().post('/rider-location').set('X-Track-Key', key).send(data);
  const rows = (driverId: number) =>
    fx.row<{ lat: string | null; keyHash: string }>(
      `SELECT lat, keyHash FROM driverlocation WHERE driverId = ?`,
      [driverId],
    );

  // A rider of a branch of their own, with an order given to them.
  async function setup(opts: { cod?: boolean } = {}) {
    const outletId = await fx.secondOutlet(a);
    await call('put', a.adminToken, `/rider-settings?outletId=${outletId}`, {
      proof: 'none',
    }).expect(200);
    const s = await fx.createStaff(
      fx.app,
      a.adminToken,
      `l${fx.f.uniq()}`,
      'rider',
      outletId,
    );
    const [d] = await fx.row<{ id: number }>(
      `SELECT id FROM driver WHERE userId = ?`,
      [s.userId],
    );
    await call('put', s.token, '/rider/online', { online: true }).expect(200);
    const order = await fx.deliveryOrder(a, { outletId, cod: opts.cod });
    await call('post', a.adminToken, '/order-offers', {
      orderId: order.id,
      mode: 'direct',
      driverIds: [d.id],
    }).expect(201);
    const mine = await call('get', s.token, '/rider/orders').expect(200);
    return {
      token: s.token,
      userId: s.userId,
      driverId: d.id,
      outletId,
      orderId: order.id,
      stopId: mine.body[0].id as number,
    };
  }

  it('starts at "picked up", is seen by the shop, and is gone when the delivery ends', async () => {
    const r = await setup();
    // Not before the order is picked up.
    const early = await call('post', r.token, '/rider/location').expect(409);
    expect(early.body.code).toBe('no_delivery');
    await call('post', r.token, `/rider/orders/${r.stopId}/pickup`).expect(201);
    const { key, seconds } = (
      await call('post', r.token, '/rider/location').expect(201)
    ).body;
    expect(seconds).toBe(20);
    // Only a hash is kept.
    expect((await rows(r.driverId))[0].keyHash).not.toBe(key);

    const board = `/order-offers/on-the-way?outletId=${r.outletId}`;
    const quiet = await call('get', a.adminToken, board).expect(200);
    expect(quiet.body[0]).toMatchObject({ driverId: r.driverId, place: null });
    await report(key).expect(200).expect({ on: true });
    // On a real phone the page's own login cookie comes along; it changes nothing.
    await report(key)
      .set('Cookie', `${STAFF_ACCESS_COOKIE}=${r.token}`)
      .expect(200)
      .expect({ on: true });
    await report(key, { ...HERE, lat: 25.21, agoSeconds: 30 }).expect(200);
    const seen = await call('get', a.adminToken, board).expect(200);
    expect(seen.body).toHaveLength(1);
    expect(seen.body[0].place).toMatchObject({ lat: 25.21, lng: 55.2708 });
    expect(seen.body[0].place.secondsAgo).toBeGreaterThanOrEqual(30);
    expect(seen.body[0].orders[0].orderId).toBe(r.orderId);
    const order = await call(
      'get',
      a.adminToken,
      `/order-offers/order/${r.orderId}`,
    ).expect(200);
    expect(order.body.assigned.place.lat).toBe(25.21);
    // One place, no trail.
    expect(await rows(r.driverId)).toHaveLength(1);

    // Another shop, another branch and the rider see nothing of it.
    await call('get', b.adminToken, board).expect((res) => {
      expect(res.body).toEqual([]);
    });
    const other = await fx.createStaff(
      fx.app,
      a.adminToken,
      `o${fx.f.uniq()}`,
      'branch',
      await fx.secondOutlet(a),
    );
    // Pinned to their own branch, whatever they ask for.
    const theirs = await call('get', other.token, board).expect(200);
    expect(theirs.body).toEqual([]);
    await call('get', r.token, '/order-offers/on-the-way').expect(403);

    await call('post', r.token, `/rider/orders/${r.stopId}/deliver`).expect(
      201,
    );
    expect(await rows(r.driverId)).toEqual([]);
    await report(key).expect(200).expect({ on: false });
  });

  it('refuses a made-up key and a wrong place, and refusing to share blocks nothing', async () => {
    await report('x').expect(200).expect({ on: false });
    await report('A'.repeat(43)).expect(200).expect({ on: false });
    await report('A'.repeat(43), { lat: 200, lng: 0 }).expect(400);
    const r = await setup();
    await call('post', r.token, `/rider/orders/${r.stopId}/pickup`).expect(201);
    await call('post', r.token, `/rider/orders/${r.stopId}/deliver`).expect(
      201,
    );
  });

  it('ends when the rider signs out or is switched off, and never outlives the hour', async () => {
    const r = await setup();
    await call('post', r.token, `/rider/orders/${r.stopId}/pickup`).expect(201);
    const start = async () =>
      (await call('post', r.token, '/rider/location').expect(201)).body
        .key as string;
    let key = await start();
    await report(key).expect({ on: true });
    await call('delete', r.token, '/rider/location').expect(200);
    await report(key).expect({ on: false });

    key = await start();
    await report(key).expect({ on: true });
    await fx.db.execute(
      `UPDATE driverlocation SET at = NOW(3) - INTERVAL 61 MINUTE WHERE driverId = ?`,
      [r.driverId],
    );
    await service.clear();
    expect(await rows(r.driverId)).toEqual([]);

    key = await start();
    await fx.db.execute(`UPDATE user SET disabledAt = NOW(3) WHERE id = ?`, [
      r.userId,
    ]);
    await report(key).expect({ on: false });
    expect(await rows(r.driverId)).toEqual([]);
    await fx.db.execute(`UPDATE user SET disabledAt = NULL WHERE id = ?`, [
      r.userId,
    ]);

    key = await start();
    await fx.db.execute(
      `UPDATE refreshtoken SET revokedAt = NOW(3) WHERE userId = ?`,
      [r.userId],
    );
    await report(key).expect({ on: false });
  });

  it('a step sent late keeps its real time and never overwrites what the shop did', async () => {
    const r = await setup({ cod: true });
    await call('post', r.token, `/rider/orders/${r.stopId}/pickup`).expect(201);
    await fx.db.execute(
      `UPDATE deliveryrun SET dispatchedAt = NOW(3) - INTERVAL 40 MINUTE WHERE driverId = ?`,
      [r.driverId],
    );
    const send = (data: object) =>
      call('post', r.token, `/rider/orders/${r.stopId}/deliver`, data);
    await send({ cashCollected: '100', agoSeconds: 600 }).expect(201);
    const [stop] = await fx.row<{ ago: number }>(
      `SELECT TIMESTAMPDIFF(SECOND, deliveredAt, NOW(3)) AS ago FROM deliveryrunstop WHERE id = ?`,
      [r.stopId],
    );
    expect(stop.ago).toBeGreaterThanOrEqual(600);
    expect(stop.ago).toBeLessThan(700);
    // The answer was lost and it is sent again: nothing changes.
    const same = await send({ cashCollected: '100', agoSeconds: 700 }).expect(
      201,
    );
    expect(same.body).toMatchObject({ idempotent: true, cashDiffers: false });
    // Somebody else closed it with another amount: the rider is told.
    const differs = await send({ cashCollected: '90' }).expect(201);
    expect(differs.body.cashDiffers).toBe(true);
    const [kept] = await fx.row<{ cash: string }>(
      `SELECT cashCollectedAmount AS cash FROM deliveryrunstop WHERE id = ?`,
      [r.stopId],
    );
    expect(Number(kept.cash)).toBe(100);

    // Not before the order left the shop.
    const quick = await setup();
    await call('post', quick.token, `/rider/orders/${quick.stopId}/pickup`);
    await call('post', quick.token, `/rider/orders/${quick.stopId}/deliver`, {
      agoSeconds: 7200,
    }).expect(201);
    const [q] = await fx.row<{ ok: number }>(
      `SELECT s.deliveredAt >= r.dispatchedAt AS ok FROM deliveryrunstop s JOIN deliveryrun r ON r.id = s.runId WHERE s.id = ?`,
      [quick.stopId],
    );
    expect(q.ok).toBe(1);

    // Cancelled meanwhile: a plain refusal with a code the app explains.
    const c = await setup();
    await call('post', c.token, `/rider/orders/${c.stopId}/pickup`).expect(201);
    await fx.f.cancelOrder(a, c.orderId).expect(201);
    const no = await call(
      'post',
      c.token,
      `/rider/orders/${c.stopId}/deliver`,
      { agoSeconds: 60 },
    ).expect(409);
    expect(['closed', 'order_not_deliverable']).toContain(no.body.code);
  });

  it('the password opens the app lock, a wrong one does not', async () => {
    const s = await fx.createStaff(
      fx.app,
      a.adminToken,
      `p${fx.f.uniq()}`,
      'viewer',
      a.outletId,
    );
    await call('post', s.token, '/auth/confirm-password', {
      currentPassword: 'wrong-one',
    }).expect(400);
    await call('post', s.token, '/auth/confirm-password', {
      currentPassword: 'password123',
    }).expect(200);
  });
});
