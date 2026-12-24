/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- untyped supertest JSON */
import 'dotenv/config';
import { createECDH, randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { bootDriverFixture, type W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';
import { OrderOffersService } from '../src/riders/order-offers.service';
import { STAFF_REFRESH_COOKIE } from '../src/auth/auth.constants';
import { PushService } from '../src/push/push.service';

jest.setTimeout(300000);

const PW = 'password123';

describe('Notifications on a rider phone', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let push: PushService;
  let shop: W5Shop;
  let outletId: number;
  const nativeFetch = globalThis.fetch;
  const calls: string[] = [];
  let answer = 201;

  beforeAll(async () => {
    fx = await bootDriverFixture();
    push = fx.app.get(PushService);
    shop = await fx.f.setupShop('push-a');
    await enableRiders(fx.db, shop.shopId);
    process.env.WEB_PUSH_PRIVATE_KEY = generateVAPIDKeys().privateKey;
    globalThis.fetch = ((input: string, init: RequestInit) => {
      calls.push(input);
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toMatch(/^vapid t=/);
      return Promise.resolve(new Response(null, { status: answer }));
    }) as unknown as typeof fetch;
  });
  afterAll(async () => {
    globalThis.fetch = nativeFetch;
    delete process.env.WEB_PUSH_PRIVATE_KEY;
    await fx.app.close();
  });
  beforeEach(async () => {
    // A branch and a clean list per test, so nobody else is asked.
    outletId = await fx.secondOutlet(shop);
    await fx.db.execute(`DELETE FROM pushsubscription WHERE shopId = ?`, [
      shop.shopId,
    ]);
    calls.length = 0;
    answer = 201;
  });

  const req = (
    m: 'put' | 'post' | 'delete' | 'get',
    token: string,
    path: string,
    data?: object,
  ) => fx.r()[m](path).set(fx.h(token)).send(data);
  const phone = (name = randomBytes(6).toString('hex')) => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    return {
      endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    };
  };
  async function rider() {
    const email = `push-${fx.f.uniq()}@test.com`;
    await req('post', shop.adminToken, '/auth/branch-users', {
      name: 'Push rider',
      email,
      password: PW,
      role: 'rider',
      outletIds: [outletId],
      phone: `+97150${Math.floor(1000000 + Math.random() * 8999999)}`,
    }).expect(201);
    return email;
  }
  async function login(email: string) {
    // The login limit is per address; every device here has its own.
    const res = await fx
      .r()
      .post('/auth/login')
      .send({ email, password: PW })
      .expect(201);
    return res.body as { accessToken: string; refreshToken: string };
  }
  const logout = (refreshToken: string) =>
    fx
      .r()
      .post('/auth/logout')
      .set('Cookie', `${STAFF_REFRESH_COOKIE}=${refreshToken}`);
  const offer = async (data: object = { mode: 'all' }) => {
    const order = await fx.deliveryOrder(shop, { outletId });
    await req('post', shop.adminToken, '/order-offers', {
      orderId: order.id,
      ...data,
    }).expect(201);
    await push.settled();
    return order.id;
  };

  it('tells an online rider about an offer, and stops for good when they sign out', async () => {
    const email = await rider();
    const s = await login(email);
    const me = await req('get', s.accessToken, '/rider/me').expect(200);
    expect(me.body.pushKey).toHaveLength(87);
    const p = phone();
    await req('put', s.accessToken, '/rider/push', p).expect(200);
    await req('put', s.accessToken, '/rider/online', { online: true }).expect(
      200,
    );
    // The address and keys are never stored readable.
    const [row] = await fx.row<{ subscription: string }>(
      `SELECT subscription FROM pushsubscription WHERE shopId = ?`,
      [shop.shopId],
    );
    expect(row.subscription).not.toContain('fcm');

    const send = jest.spyOn(push, 'send');
    await offer();
    expect(calls).toEqual([p.endpoint]);
    const text = JSON.stringify(send.mock.calls[0][2]);
    expect(text).toContain('New delivery');
    expect(text).not.toMatch(/Layla|971501112233|0501112233|Villa 12|bell/);
    send.mockRestore();

    await logout(s.refreshToken).expect(201);
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE shopId = ?`, [
        shop.shopId,
      ]),
    ).toEqual([]);
    const [d] = await fx.row<{ isOnline: number }>(
      `SELECT d.isOnline FROM driver d JOIN user u ON u.id = d.userId WHERE u.email = ?`,
      [email],
    );
    expect(Number(d.isOnline)).toBe(0);
  });

  it('the next person on the same phone gets their own notifications, never the last one’s', async () => {
    const [one, two] = [await rider(), await rider()];
    const first = await login(one);
    const p = phone('shared-phone');
    await req('put', first.accessToken, '/rider/push', p).expect(200);
    // Not signed out: the browser was simply taken over.
    const second = await login(two);
    await req('put', second.accessToken, '/rider/push', p).expect(200);
    const rows = await fx.row<{ email: string }>(
      `SELECT u.email FROM pushsubscription p JOIN user u ON u.id = p.userId WHERE p.shopId = ?`,
      [shop.shopId],
    );
    expect(rows.map((r) => r.email)).toEqual([two]);
    // Turning it off is the caller's own only.
    await req('delete', first.accessToken, '/rider/push').expect(200);
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE shopId = ?`, [
        shop.shopId,
      ]),
    ).toHaveLength(1);
    await req('delete', second.accessToken, '/rider/push').expect(200);
  });

  it('a session ended by the shop is silent at once, and a dead address is forgotten', async () => {
    const email = await rider();
    const s = await login(email);
    await req('put', s.accessToken, '/rider/push', phone()).expect(200);
    const test = await req('post', s.accessToken, '/rider/push/test').expect(
      201,
    );
    expect(test.body).toEqual({ sent: true });
    answer = 410;
    const gone = await req('post', s.accessToken, '/rider/push/test').expect(
      201,
    );
    expect(gone.body).toEqual({ sent: false });
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE shopId = ?`, [
        shop.shopId,
      ]),
    ).toEqual([]);

    answer = 201;
    await req('put', s.accessToken, '/rider/push', phone()).expect(200);
    const [u] = await fx.row<{ id: number }>(
      `SELECT id FROM user WHERE email = ?`,
      [email],
    );
    await fx.db.execute(
      `UPDATE refreshtoken SET revokedAt = NOW(3) WHERE userId = ?`,
      [u.id],
    );
    calls.length = 0;
    expect(
      await push.send(shop.shopId, [u.id], {
        topic: 'test',
        title: 't',
        body: 'b',
        url: '/',
        tag: 't',
        ttlSeconds: 1,
      }),
    ).toBe(0);
    expect(calls).toEqual([]);
  });

  it('asks again on the next round and says when an order is taken back', async () => {
    const email = await rider();
    const s = await login(email);
    const p = phone();
    await req('put', s.accessToken, '/rider/push', p).expect(200);
    await req('put', s.accessToken, '/rider/online', { online: true }).expect(
      200,
    );
    await req('put', shop.adminToken, `/rider-settings?outletId=${outletId}`, {
      ifNobody: 'again',
      maxRounds: 1,
    }).expect(200);
    const first = await offer();
    calls.length = 0;
    await fx.db.execute(
      `UPDATE orderoffer SET expiresAt = DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE activeOrderId = ?`,
      [first],
    );
    await fx.app.get(OrderOffersService).sweep(shop.shopId);
    await push.settled();
    expect(calls).toEqual([p.endpoint]);

    const [d] = await fx.row<{ id: number }>(
      `SELECT d.id FROM driver d JOIN user u ON u.id = d.userId WHERE u.email = ?`,
      [email],
    );
    const send = jest.spyOn(push, 'send');
    const order = await offer({ mode: 'direct', driverIds: [d.id] });
    await req(
      'post',
      shop.adminToken,
      `/order-offers/order/${order}/take-back`,
    ).expect(201);
    await push.settled();
    expect(send.mock.calls.map((c) => c[2].title)).toEqual([
      'You have a new delivery',
      expect.stringMatching(/^Order #\d+ was taken back$/),
    ]);
    send.mockRestore();
  });

  it('one message per event for somebody who works orders and also delivers', async () => {
    const email = `both-${fx.f.uniq()}@test.com`;
    await req('post', shop.adminToken, '/auth/branch-users', {
      name: 'Both',
      email,
      password: PW,
      role: 'order_manager',
      outletIds: [outletId],
      outletId,
      canDeliver: true,
      phone: `+97150${Math.floor(1000000 + Math.random() * 8999999)}`,
    }).expect(201);
    const s = await login(email);
    await req('put', s.accessToken, '/rider/push', phone()).expect(200);
    await req('put', s.accessToken, '/rider/online', { online: true }).expect(
      200,
    );
    const [d] = await fx.row<{ id: number; userId: number }>(
      `SELECT d.id, d.userId FROM driver d JOIN user u ON u.id = d.userId WHERE u.email = ?`,
      [email],
    );
    const send = jest.spyOn(push, 'send');
    const order = await fx.deliveryOrder(shop, { outletId });
    const give = (token: string, replace = false) =>
      req('post', token, '/order-offers', {
        orderId: order.id,
        mode: 'direct',
        driverIds: [d.id],
        replace,
      }).expect(201);
    const got = () =>
      send.mock.calls
        .filter((c) => c[1].includes(d.userId))
        .map((c) => ({ title: c[2].title, tag: c[2].tag }));

    // They took it themselves: nothing to tell.
    await give(s.accessToken);
    await push.settled();
    expect(got()).toEqual([]);
    // Given again by somebody else: not "taken back" and "new delivery" both.
    await give(shop.adminToken, true);
    await push.settled();
    // The tag is the order's, so it takes the place of its new-order message.
    expect(got()).toEqual([
      { title: 'You have a new delivery', tag: `order-${order.id}` },
    ]);
    send.mockRestore();
  });

  it('refuses an address that is not a push service, and works without a key', async () => {
    const s = await login(await rider());
    await req('put', s.accessToken, '/rider/push', {
      ...phone(),
      endpoint: 'https://example.com/hook',
    }).expect(400);
    // Staff who do not deliver have no such route.
    await req('put', shop.adminToken, '/rider/push', phone()).expect(403);
    const key = process.env.WEB_PUSH_PRIVATE_KEY;
    delete process.env.WEB_PUSH_PRIVATE_KEY;
    const me = await req('get', s.accessToken, '/rider/me').expect(200);
    expect(me.body.pushKey).toBeNull();
    await offer().catch(() => undefined);
    expect(calls).toEqual([]);
    process.env.WEB_PUSH_PRIVATE_KEY = key;
  });
});
