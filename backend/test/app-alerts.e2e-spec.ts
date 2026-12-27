/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- untyped supertest JSON */
import 'dotenv/config';
import {
  createECDH,
  createVerify,
  generateKeyPairSync,
  randomBytes,
} from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { bootDriverFixture, type W5Shop } from './helpers/driver-fixture';
import { enableRiders } from './helpers/staff-login';
import { applePipe, type AppleRequest } from '../src/push/apple-push';
import { forgetFirebasePass } from '../src/push/firebase-push';
import { NewOrderPushService } from '../src/push/new-order-push.service';
import { PushService } from '../src/push/push.service';
import { STAFF_REFRESH_COOKIE } from '../src/auth/auth.constants';

jest.setTimeout(300000);

const PW = 'password123';
const ANDROID_WEB =
  'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36';
const COMPUTER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36';
const pem = { type: 'pkcs8', format: 'pem' } as const;
const spki = { type: 'spki', format: 'pem' } as const;
const google = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: pem,
  publicKeyEncoding: spki,
});
const appleKey = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: pem,
  publicKeyEncoding: spki,
});
const KEYS = {
  WEB_PUSH_PRIVATE_KEY: generateVAPIDKeys().privateKey,
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    type: 'service_account',
    project_id: 'requital-test',
    client_email: 'push@requital-test.iam.gserviceaccount.com',
    private_key: google.privateKey,
  }),
  FIREBASE_ANDROID_CONFIG: JSON.stringify({
    project_info: { project_number: '123456', project_id: 'requital-test' },
    client: [
      {
        client_info: {
          mobilesdk_app_id: '1:123456:android:abc',
          android_client_info: { package_name: 'io.requital.app' },
        },
        api_key: [{ current_key: 'public-app-key' }],
      },
    ],
  }),
  // As a one-line field leaves it.
  APPLE_PUSH_KEY: appleKey.privateKey.replace(/\n/g, ''),
  APPLE_PUSH_KEY_ID: 'ABCDE12345',
  APPLE_TEAM_ID: 'TEAM123456',
};

interface Sent {
  fid: string;
  data: Record<string, string>;
  android: { priority: string; ttl: string };
}

describe('Alerts in the phone app', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let push: PushService;
  let sweeper: NewOrderPushService;
  let shop: W5Shop;
  let second: number;
  const nativeFetch = globalThis.fetch;
  const app: Sent[] = [];
  const browser: string[] = [];
  let passes = 0;
  // What Google answers, one after the other; then 200.
  let answers: { status: number; code?: string }[] = [];

  beforeAll(async () => {
    fx = await bootDriverFixture();
    push = fx.app.get(PushService);
    sweeper = fx.app.get(NewOrderPushService);
    shop = await fx.f.setupShop('appalerts');
    second = await fx.secondOutlet(shop);
    Object.assign(process.env, KEYS);
    globalThis.fetch = (url: string, init: RequestInit) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        passes++;
        const note = new URLSearchParams(init.body as string).get('assertion')!;
        const [head, body, signature] = note.split('.');
        expect(
          createVerify('RSA-SHA256')
            .update(`${head}.${body}`)
            .verify(google.publicKey, signature, 'base64url'),
        ).toBe(true);
        return Promise.resolve(
          Response.json({ access_token: 'pass-1', expires_in: 3600 }),
        );
      }
      if (url.startsWith('https://fcm.googleapis.com/v1/')) {
        expect(url).toBe(
          'https://fcm.googleapis.com/v1/projects/requital-test/messages:send',
        );
        expect((init.headers as Record<string, string>).Authorization).toBe(
          'Bearer pass-1',
        );
        app.push(
          (JSON.parse(init.body as string) as { message: Sent }).message,
        );
        const a = answers.shift() ?? { status: 200 };
        return Promise.resolve(
          Response.json(
            a.code ? { error: { details: [{ errorCode: a.code }] } } : {},
            { status: a.status },
          ),
        );
      }
      browser.push(url);
      return Promise.resolve(new Response(null, { status: 201 }));
    };
  });
  afterAll(async () => {
    globalThis.fetch = nativeFetch;
    for (const name of Object.keys(KEYS)) delete process.env[name];
    await fx.app.close();
  });
  beforeEach(async () => {
    await fx.db.execute(`DELETE FROM pushsubscription WHERE shopId = ?`, [
      shop.shopId,
    ]);
    app.length = 0;
    browser.length = 0;
    answers = [];
  });

  const req = (
    m: 'put' | 'post' | 'delete' | 'get' | 'patch',
    token: string,
    path: string,
    data?: object,
  ) => fx.r()[m](path).set(fx.h(token)).send(data);
  async function person(role: string, outletId?: number, extra: object = {}) {
    const email = `aa-${fx.f.uniq()}@test.com`;
    await req('post', shop.adminToken, '/auth/branch-users', {
      name: 'Person',
      email,
      password: PW,
      role,
      ...(outletId ? { outletIds: [outletId], outletId } : {}),
      ...extra,
    }).expect(201);
    const [u] = await fx.row<{ id: number }>(
      `SELECT id FROM user WHERE email = ?`,
      [email],
    );
    return { id: u.id, email };
  }
  async function login(email: string, agent = 'RequitalApp/1.1.0 Android') {
    const res = await fx
      .r()
      .post('/auth/login')
      .set('User-Agent', agent)
      .send({ email, password: PW })
      .expect(201);
    return res.body as { accessToken: string; refreshToken: string };
  }
  const address = () => `fid-${randomBytes(8).toString('hex')}`;
  async function appOn(token: string, platform = 'android', at = address()) {
    await req('put', token, '/alerts/device', { platform, address: at }).expect(
      200,
    );
    return at;
  }
  async function browserOn(token: string) {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(6).toString('hex')}`;
    await req('put', token, '/push', {
      endpoint,
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    }).expect(200);
    return endpoint;
  }
  const sweep = async () => {
    await sweeper.sweep(shop.shopId);
    await push.settled();
  };
  async function order(opts: { outletId?: number; source?: string } = {}) {
    // Only what comes after a person turned alerts on rings.
    await new Promise((r) => setTimeout(r, 20));
    const o = await fx.deliveryOrder(shop, {
      status: 'pending',
      ...(opts.outletId ? { outletId: opts.outletId } : {}),
    });
    if (opts.source)
      await fx.db.execute(`UPDATE \`order\` SET source = ? WHERE id = ?`, [
        opts.source,
        o.id,
      ]);
    return o.id;
  }

  it('rings the app once, opens that order, and says nothing private', async () => {
    const p = await person('order_manager');
    const s = await login(p.email);
    const at = await appOn(s.accessToken);
    // The address is never stored readable.
    const [row] = await fx.row<{ subscription: string; kind: string }>(
      `SELECT subscription, kind FROM pushsubscription WHERE userId = ?`,
      [p.id],
    );
    expect(row.kind).toBe('android');
    expect(row.subscription).not.toContain('fid-');

    const id = await order();
    const before = passes;
    await Promise.all([sweeper.sweep(shop.shopId), sweeper.sweep(shop.shopId)]);
    await push.settled();
    await sweep();
    expect(app).toHaveLength(1);
    expect(passes - before).toBeLessThanOrEqual(1);
    expect(app[0]).toMatchObject({
      fid: at,
      android: { priority: 'HIGH', ttl: '1800s' },
      data: {
        url: `/orders?orderId=${id}`,
        tag: `order-${id}`,
        topic: 'orders',
        ttl: '1800',
      },
    });
    expect(app[0].data.title).toMatch(/^New order #\d+$/);
    expect(app[0].data.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(app)).not.toMatch(
      /Layla|Jumeirah|0501112233|100\.00|AED/,
    );
  });

  it('one phone with the app and the website rings once; the computer rings too', async () => {
    const p = await person('order_manager');
    await appOn((await login(p.email)).accessToken);
    await browserOn((await login(p.email, ANDROID_WEB)).accessToken);
    const computer = await browserOn(
      (await login(p.email, COMPUTER)).accessToken,
    );
    await order();
    await sweep();
    expect(app).toHaveLength(1);
    expect(browser).toEqual([computer]);
  });

  it('falls back to the website when the app is gone, and forgets the app', async () => {
    const p = await person('order_manager');
    await appOn((await login(p.email)).accessToken);
    const web = await browserOn(
      (await login(p.email, ANDROID_WEB)).accessToken,
    );
    answers = [{ status: 404, code: 'UNREGISTERED' }];
    await order();
    await sweep();
    expect(browser).toEqual([web]);
    expect(
      await fx.row(
        `SELECT id FROM pushsubscription WHERE userId = ? AND kind = 'android'`,
        [p.id],
      ),
    ).toEqual([]);
  });

  it('tries a busy service once more with the same message id', async () => {
    const p = await person('order_manager');
    await appOn((await login(p.email)).accessToken);
    answers = [{ status: 503 }];
    await order();
    await sweep();
    expect(app).toHaveLength(2);
    expect(app[1].data.id).toBe(app[0].data.id);
    // A refusal of our own key is not repeated and does not forget the phone.
    app.length = 0;
    answers = [{ status: 403, code: 'THIRD_PARTY_AUTH_ERROR' }];
    await order();
    await sweep();
    expect(app).toHaveLength(1);
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE userId = ?`, [p.id]),
    ).toHaveLength(1);
  });

  it('only people who may see the order now: branch, role, removed, signed out', async () => {
    const there = await person('branch', second);
    const s = await login(there.email);
    const at = await appOn(s.accessToken);
    await order();
    await sweep();
    expect(app).toEqual([]);
    await order({ outletId: second });
    await sweep();
    expect(app.map((m) => m.fid)).toEqual([at]);

    // A viewer only looks. Their role changed while the phone was in a pocket.
    app.length = 0;
    await fx.db.execute(`UPDATE user SET role = 'viewer' WHERE id = ?`, [
      there.id,
    ]);
    await order({ outletId: second });
    await sweep();
    expect(app).toEqual([]);
    await req('get', s.accessToken, '/alerts').expect(403);

    await fx.db.execute(
      `UPDATE user SET role = 'branch', disabledAt = NOW(3) WHERE id = ?`,
      [there.id],
    );
    await order({ outletId: second });
    await sweep();
    expect(app).toEqual([]);

    await fx.db.execute(`UPDATE user SET disabledAt = NULL WHERE id = ?`, [
      there.id,
    ]);
    await fx
      .r()
      .post('/auth/logout')
      .set('Cookie', `${STAFF_REFRESH_COOKIE}=${s.refreshToken}`)
      .expect(201);
    await order({ outletId: second });
    await sweep();
    expect(app).toEqual([]);
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE userId = ?`, [
        there.id,
      ]),
    ).toEqual([]);
  });

  it('each person chooses what rings and can mute, on every device at once', async () => {
    const p = await person('order_manager');
    const s = await login(p.email);
    await appOn(s.accessToken);
    await browserOn((await login(p.email, COMPUTER)).accessToken);
    const start = await req('get', s.accessToken, '/alerts').expect(200);
    expect(start.body).toMatchObject({
      android: {
        projectId: 'requital-test',
        appId: '1:123456:android:abc',
        apiKey: 'public-app-key',
        senderId: '123456',
      },
      ios: true,
      topics: ['marketplace', 'orders'],
      off: [],
      mutedSeconds: 0,
    });
    expect(JSON.stringify(start.body)).not.toMatch(/PRIVATE|client_email/);

    await req('put', s.accessToken, '/alerts', { off: ['orders'] }).expect(200);
    await order();
    await sweep();
    expect([app.length, browser.length]).toEqual([0, 0]);
    const id = await order({ source: 'deliveroo' });
    await sweep();
    expect([app.length, browser.length]).toEqual([1, 1]);
    expect(app[0].data).toMatchObject({
      topic: 'marketplace',
      url: `/orders?orderId=${id}`,
    });
    expect(app[0].data.title).toMatch(/^New Deliveroo order #\d+$/);

    const muted = await req('put', s.accessToken, '/alerts', {
      muteMinutes: 60,
    }).expect(200);
    // The choice from before is still there.
    expect(muted.body.off).toEqual(['orders']);
    expect(muted.body.mutedSeconds).toBeGreaterThan(3500);
    app.length = 0;
    await order({ source: 'deliveroo' });
    await sweep();
    expect(app).toEqual([]);
    // A test still goes through: the person is asking for it.
    const test = await req('post', s.accessToken, '/alerts/test').expect(201);
    expect(test.body).toEqual({ sent: true });
    const back = await req('put', s.accessToken, '/alerts', {
      muteMinutes: 0,
      off: [],
    }).expect(200);
    expect(back.body).toEqual({ off: [], mutedSeconds: 0 });
    await req('put', s.accessToken, '/alerts', { off: ['nope'] }).expect(400);
    await req('put', s.accessToken, '/alerts', { muteMinutes: 99999 }).expect(
      400,
    );
  });

  it('a marketplace order that waits for its items rings too, once', async () => {
    const p = await person('order_manager');
    await appOn((await login(p.email)).accessToken);
    await new Promise((r) => setTimeout(r, 20));
    const con = await fx.db.execute(
      `INSERT INTO channelconnection (shopId, outletId, provider) VALUES (?, ?, 'talabat')`,
      [shop.shopId, shop.outletId],
    );
    const waiting = async (minutes: number) =>
      (
        await fx.db.execute(
          `INSERT INTO channelorder (shopId, connectionId, outletId, provider, externalOrderId, state, externalStatus, acceptBy, currency, payloadHash, receivedAt, updatedAt)
           VALUES (?, ?, ?, 'talabat', ?, 'needs_mapping', 'new', NOW(3) + INTERVAL ? SECOND, 'AED', 'x', NOW(3), NOW(3))`,
          [
            shop.shopId,
            con.insertId,
            shop.outletId,
            `t-${randomBytes(4).toString('hex')}`,
            minutes * 60 + 20,
          ],
        )
      ).insertId;
    const id = await waiting(7);
    await waiting(-1);
    await sweep();
    await sweep();
    expect(app).toHaveLength(1);
    expect(app[0].data).toMatchObject({
      title: 'New Talabat order needs you',
      body: 'Match its items to accept it, 7 minutes to accept',
      url: `/orders/marketplace?order=${id}`,
      topic: 'marketplace',
    });
    // Its items were matched: now it is an order, and they already know.
    app.length = 0;
    const made = await order({ source: 'talabat' });
    await fx.db.execute(
      `UPDATE channelorder SET orderId = ?, state = 'pending_acceptance' WHERE id = ?`,
      [made, id],
    );
    await sweep();
    expect(app).toEqual([]);
  });

  it('rings a second time at half the marketplace time, and only while nobody has answered', async () => {
    const p = await person('order_manager');
    await appOn((await login(p.email)).accessToken);
    const con = await fx.db.execute(
      `INSERT INTO channelconnection (shopId, outletId, provider) VALUES (?, ?, 'deliveroo')`,
      [shop.shopId, second],
    );
    await fx.db.execute(
      `UPDATE pushsubscription SET createdAt = NOW(3) - INTERVAL 1 HOUR WHERE shopId = ?`,
      [shop.shopId],
    );
    // Told `told` seconds ago, with `left` of its seconds still to go.
    const waiting = async (
      left: number | null,
      told: number,
      state: string,
      status = 'pending',
    ) => {
      const orderId = await order({ source: 'deliveroo' });
      await fx.db.execute(
        `UPDATE \`order\` SET status = ?, staffPushedAt = NOW(3) - INTERVAL ? SECOND WHERE id = ?`,
        [status, told, orderId],
      );
      await fx.db.execute(
        `INSERT INTO channelorder (shopId, connectionId, outletId, provider, externalOrderId, orderId, state, externalStatus, acceptBy, currency, payloadHash, receivedAt, updatedAt)
         VALUES (?, ?, ?, 'deliveroo', ?, ?, ?, 'new', NOW(3) + INTERVAL ? SECOND, 'AED', 'x', NOW(3) - INTERVAL ? SECOND, NOW(3))`,
        [
          shop.shopId,
          con.insertId,
          shop.outletId,
          `d-${randomBytes(4).toString('hex')}`,
          orderId,
          state,
          left,
          told,
        ],
      );
      return orderId;
    };
    await waiting(300, 120, 'pending_acceptance'); // more than half is left
    await waiting(100, 320, 'accepted', 'confirmed');
    await waiting(100, 320, 'rejected', 'cancelled');
    await waiting(100, 320, 'cancelled_upstream', 'cancelled');
    await waiting(100, 320, 'pending_acceptance', 'cancelled');
    await waiting(-5, 425, 'pending_acceptance'); // too late to help
    await waiting(null, 320, 'pending_acceptance'); // no deadline known
    await waiting(20, 30, 'pending_acceptance'); // told half a minute ago
    const due = await waiting(200, 220, 'pending_acceptance');
    await Promise.all([sweep(), sweep()]);
    await sweep();
    expect(app).toHaveLength(1);
    expect(app[0].data).toMatchObject({
      url: `/orders?orderId=${due}`,
      tag: `order-${due}`,
      topic: 'marketplace',
      body: 'Nobody has accepted it yet, 3 minutes to accept',
    });
    expect(app[0].data.title).toMatch(
      /^Deliveroo order #\d+ is still waiting$/,
    );
  });

  it('reaches an iPhone through Apple', async () => {
    const seen: AppleRequest[] = [];
    let answer: { status: number; reason: string | null } = {
      status: 200,
      reason: null,
    };
    const pipe = jest.spyOn(applePipe, 'send').mockImplementation((r) => {
      seen.push(r);
      return Promise.resolve(answer);
    });
    const p = await person('order_manager');
    const token = randomBytes(32).toString('hex');
    const s = await login(p.email);
    await appOn(s.accessToken, 'ios', token);
    const id = await order();
    await sweep();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      origin: 'https://api.push.apple.com',
      path: `/3/device/${token}`,
      headers: {
        'apns-topic': 'io.requital.app',
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-collapse-id': `order-${id}`,
      },
    });
    const [head, body, signature] = seen[0].headers.authorization
      .replace('bearer ', '')
      .split('.');
    expect(
      createVerify('SHA256')
        .update(`${head}.${body}`)
        .verify(
          { key: appleKey.publicKey, dsaEncoding: 'ieee-p1363' },
          signature,
          'base64url',
        ),
    ).toBe(true);
    const note = JSON.parse(seen[0].body);
    expect(note).toMatchObject({
      url: `/orders?orderId=${id}`,
      aps: { sound: 'ring.wav', 'interruption-level': 'time-sensitive' },
    });

    answer = { status: 410, reason: 'Unregistered' };
    await order();
    await sweep();
    expect(
      await fx.row(`SELECT id FROM pushsubscription WHERE userId = ?`, [p.id]),
    ).toEqual([]);
    pipe.mockRestore();
  });

  it('a rider hears an offer, and the alert opens that offer', async () => {
    await enableRiders(fx.db, shop.shopId);
    const p = await person('rider', second, {
      phone: `+97150${Math.floor(1000000 + Math.random() * 8999999)}`,
    });
    const s = await login(p.email);
    const at = await appOn(s.accessToken);
    const mine = await req('get', s.accessToken, '/alerts').expect(200);
    expect(mine.body.topics).toEqual(['offers', 'deliveries']);
    await req('put', s.accessToken, '/rider/online', { online: true }).expect(
      200,
    );
    const o = await fx.deliveryOrder(shop, { outletId: second });
    // A customer can type anything in the area field, their whole address too.
    await fx.db.execute(`UPDATE \`order\` SET area = 'Villa 12' WHERE id = ?`, [
      o.id,
    ]);
    await req('post', shop.adminToken, '/order-offers', {
      orderId: o.id,
      mode: 'all',
    }).expect(201);
    await push.settled();
    expect(app).toHaveLength(1);
    expect(app[0].fid).toBe(at);
    const [offer] = await fx.row<{ id: number }>(
      `SELECT id FROM orderoffer WHERE orderId = ?`,
      [o.id],
    );
    expect(app[0].data.url).toBe(`/deliveries?offer=${offer.id}`);
    // The alert is worth nothing once the time to accept is over.
    expect(Number(app[0].data.ttl)).toBeLessThanOrEqual(600);
    expect(JSON.stringify(app)).not.toMatch(
      /Layla|Villa 12|0501112233|\b100\b/,
    );

    await req('put', s.accessToken, '/alerts', { off: ['offers'] }).expect(200);
    app.length = 0;
    const [d] = await fx.row<{ id: number }>(
      `SELECT id FROM driver WHERE userId = ?`,
      [p.id],
    );
    const given = await fx.deliveryOrder(shop, { outletId: second });
    await req('post', shop.adminToken, '/order-offers', {
      orderId: given.id,
      mode: 'direct',
      driverIds: [d.id],
    }).expect(201);
    await push.settled();
    expect(app[0].data.title).toBe('You have a new delivery');
    expect(app[0].data.url).toMatch(/^\/deliveries\/orders\/\d+$/);
  });

  it('works without any key: nothing is offered, nothing breaks', async () => {
    const p = await person('order_manager');
    const s = await login(p.email);
    for (const name of Object.keys(KEYS)) delete process.env[name];
    forgetFirebasePass();
    try {
      const got = await req('get', s.accessToken, '/alerts').expect(200);
      expect(got.body).toMatchObject({ android: null, ios: false });
      await req('put', s.accessToken, '/alerts/device', {
        platform: 'android',
        address: address(),
      }).expect(400);
      await req('post', s.accessToken, '/alerts/test')
        .expect(201)
        .expect({ sent: false });
      await order();
      await sweep();
      expect([app.length, browser.length]).toEqual([0, 0]);
    } finally {
      Object.assign(process.env, KEYS);
    }
  });
});
