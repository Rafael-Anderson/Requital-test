/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- untyped supertest JSON */
import 'dotenv/config';
import { createECDH, randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { bootDriverFixture, type W5Shop } from './helpers/driver-fixture';
import { NewOrderPushService } from '../src/push/new-order-push.service';
import { PushService } from '../src/push/push.service';

jest.setTimeout(300000);

const PW = 'password123';

describe('New order notifications for staff', () => {
  let fx: Awaited<ReturnType<typeof bootDriverFixture>>;
  let push: PushService;
  let sweeper: NewOrderPushService;
  let shop: W5Shop;
  let second: number;
  const sent: {
    userIds: number[];
    title: string;
    body: string;
    url: string;
    tag: string;
  }[] = [];

  beforeAll(async () => {
    fx = await bootDriverFixture();
    push = fx.app.get(PushService);
    sweeper = fx.app.get(NewOrderPushService);
    shop = await fx.f.setupShop('staffpush');
    second = await fx.secondOutlet(shop);
    process.env.WEB_PUSH_PRIVATE_KEY = generateVAPIDKeys().privateKey;
    // Nothing leaves this machine: what would be sent is what is checked.
    jest.spyOn(push, 'notify').mockImplementation((shopId, userIds, m) => {
      if (shopId === shop.shopId && userIds.length)
        sent.push({
          userIds: [...userIds].sort(),
          title: m.title,
          body: m.body,
          url: m.url,
          tag: m.tag,
        });
    });
  });
  afterAll(async () => {
    delete process.env.WEB_PUSH_PRIVATE_KEY;
    await fx.app.close();
  });
  beforeEach(() => {
    sent.length = 0;
  });

  const phone = () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    return {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(6).toString('hex')}`,
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    };
  };
  async function staff(role: string, outletIds?: number[]) {
    const email = `sp-${fx.f.uniq()}@test.com`;
    await fx
      .r()
      .post('/auth/branch-users')
      .set(fx.h(shop.adminToken))
      .send({
        name: 'Staff',
        email,
        password: PW,
        role,
        ...(outletIds ? { outletIds, outletId: outletIds[0] } : {}),
      })
      .expect(201);
    const res = await fx
      .r()
      .post('/auth/login')
      .send({ email, password: PW })
      .expect(201);
    const [u] = await fx.db.query<
      (import('mysql2').RowDataPacket & { id: number })[]
    >(`SELECT id FROM user WHERE email = ?`, [email]);
    return {
      token: res.body.accessToken as string,
      id: u.id,
    };
  }
  const on = (token: string) =>
    fx.r().put('/push').set(fx.h(token)).send(phone());
  const order = async (outletId?: number) => {
    const o = await fx.deliveryOrder(shop, {
      status: 'pending',
      ...(outletId ? { outletId } : {}),
    });
    return o.id;
  };

  it('is off until the person turns it on, then tells the right people once', async () => {
    const anyone = await staff('order_manager');
    const branch = await staff('branch', [second]);
    const viewer = await staff('viewer');
    await order();
    await sweeper.sweep(shop.shopId);
    expect(sent).toEqual([]);

    const key = await fx.r().get('/push').set(fx.h(anyone.token)).expect(200);
    expect(key.body.key).toHaveLength(87);
    await on(anyone.token).expect(200);
    await on(branch.token).expect(200);
    await on(viewer.token).expect(403);
    // The order from before anybody asked stays quiet.
    await sweeper.sweep(shop.shopId);
    expect(sent).toEqual([]);

    await new Promise((r) => setTimeout(r, 20));
    const main = await order();
    const other = await order(second);
    // Two servers at once: still one message per order.
    await Promise.all([sweeper.sweep(shop.shopId), sweeper.sweep(shop.shopId)]);
    await sweeper.sweep(shop.shopId);
    expect(sent).toHaveLength(2);
    const of = (id: number) =>
      sent.find((m) => m.url === `/orders?orderId=${id}`)!;
    expect(of(main).userIds).toEqual([anyone.id]);
    expect(of(other).userIds).toEqual([anyone.id, branch.id].sort());
    expect(of(main).title).toMatch(/^New order #\d+$/);
    expect(of(main).tag).toBe(`order-${main}`);
    // A locked screen shows no customer.
    expect(JSON.stringify(sent)).not.toMatch(/Layla|Jumeirah|0501112233/);

    await fx.r().delete('/push').set(fx.h(anyone.token)).expect(200);
    sent.length = 0;
    await order();
    await sweeper.sweep(shop.shopId);
    expect(sent).toEqual([]);
  });
});
