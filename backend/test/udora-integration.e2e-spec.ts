import 'dotenv/config';
import { createHmac } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { UdoraHttp, type UdoraFetchLike } from '../src/udora/udora-http';
import {
  UdoraWritebackService,
  UDORA_WRITEBACK_MAX_ATTEMPTS,
} from '../src/udora/udora-writeback.service';
import { UdoraSyncService } from '../src/udora/udora-sync.service';
import { UdoraWebhooksService } from '../src/udora/udora-webhooks.service';
import { ChannelSweepService } from '../src/channels/channel-sweep.service';
import { decrypt } from '../src/common/crypto';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Udora (Flowwow seller API) integration, end to end against the real AppModule
// and DB. EVERY Udora HTTP call goes to the in-process fake below (UdoraHttp
// refuses to send anything under NODE_ENV=test without one); no real API, no
// real credentials.

const runId = `${Date.now()}`.slice(-8);
const TOKEN_A = `udora-token-a-${runId}-0123456789`;
const TOKEN_B = `udora-token-b-${runId}-0123456789`;
const TOKEN_HOLDING = `udora-token-h-${runId}-0123456789`;
const SECRET = `whsec-${runId}-abcdef`;
const U_SHOP_A = 700000 + Number(runId.slice(-5));
const U_SHOP_B = U_SHOP_A + 1;
const U_SHOP_C = U_SHOP_A + 2;

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  auth: string | null;
  body: unknown;
  form: Record<string, string> | null;
  photoType: string | null;
}

class FakeUdora {
  calls: Call[] = [];
  orders = new Map<number, Record<string, unknown>>();
  shopsByToken = new Map<
    string,
    { shopId: number; name: string; status: string; currency: string }[]
  >();
  rejectTokens = new Set<string>();
  throttleNext = 0;
  failNext: { path: string; status: number; message: string } | null = null;

  writes(): Call[] {
    return this.calls.filter((c) =>
      /\/orders\/(accept|refuse|courierLeft|finish|uploadPhoto|pack)$/.test(
        c.path,
      ),
    );
  }

  fetch: UdoraFetchLike = (url, init) =>
    Promise.resolve(this.handle(url, init));

  private handle(url: string, init: Parameters<UdoraFetchLike>[1]) {
    const u = new URL(url);
    let body: unknown = null;
    let form: Record<string, string> | null = null;
    let photoType: string | null = null;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    if (init.body instanceof FormData) {
      form = {};
      for (const [k, v] of init.body.entries()) {
        form[k] =
          typeof v === 'string'
            ? v
            : `<file ${(v as Blob).type} ${(v as Blob).size}>`;
      }
      photoType = form.type ?? null;
    }
    const auth = init.headers.Authorization ?? null;
    this.calls.push({
      method: init.method,
      path: u.pathname,
      query: u.searchParams,
      auth,
      body,
      form,
      photoType,
    });
    const res = (
      status: number,
      payload: unknown,
      headers: Record<string, string> = {},
    ) => ({
      status,
      headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
      text: () =>
        Promise.resolve(
          typeof payload === 'string' ? payload : JSON.stringify(payload),
        ),
    });
    if (u.pathname === '/apiseller/ping/check')
      return res(200, { say: 'hello' });
    const token = auth?.replace(/^Bearer /, '') ?? '';
    if (this.rejectTokens.has(token) || !this.shopsByToken.has(token))
      return res(401, { message: 'Unauthorized' });
    if (this.throttleNext > 0) {
      this.throttleNext -= 1;
      return res(
        429,
        { message: 'Too many requests' },
        { 'retry-after': '42' },
      );
    }
    if (this.failNext && this.failNext.path === u.pathname) {
      const f = this.failNext;
      this.failNext = null;
      return res(f.status, { message: f.message });
    }
    const visible = this.shopsByToken.get(token)!;
    if (u.pathname === '/apiseller/shops')
      return res(200, { shops: visible, total: visible.length });
    if (u.pathname === '/apiseller/orders/view') {
      const id = Number(u.searchParams.get('orderId'));
      const o = this.orders.get(id);
      if (!o || !visible.some((s) => s.shopId === o.shopId))
        return res(404, { message: 'Not found' });
      return res(200, o);
    }
    if (u.pathname === '/apiseller/orders/list') {
      const shopId = Number(u.searchParams.get('shopId'));
      const items = [...this.orders.values()]
        .filter((o) => o.shopId === shopId)
        // Udora blanks every phone in the list.
        .map((o) => ({
          ...o,
          user: { name: (o.user as { name: string }).name, phone: '' },
        }));
      return res(200, {
        items:
          Number(u.searchParams.get('page')) === 0 &&
          u.searchParams.get('createdDate') ===
            new Date().toISOString().slice(0, 10)
            ? items
            : [],
        total: items.length,
      });
    }
    if (
      /\/orders\/(accept|refuse|courierLeft|finish|uploadPhoto)$/.test(
        u.pathname,
      )
    )
      return res(200, '"ok"');
    return res(404, { message: 'unknown path' });
  }
}

function udoraOrder(
  id: number,
  shopId: number,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    shopId,
    createdDate: Math.floor(Date.now() / 1000),
    status: 1,
    deliveryType: 2,
    deliveryTimeType: 2,
    deliveryDateFrom: 1764597600,
    deliveryDateTo: 1764604800,
    address: 'Dubai Marina, Tower 3; apt 1204, floor 12',
    courierInfo: 'Call at the gate',
    shopAdditionalInfo: 'Add a ribbon',
    comment: 'Please be quick',
    message: 'Happy birthday!',
    products: [
      {
        offerId: `ROSE-${id}`,
        productId: 501,
        name: 'Eleven red roses',
        count: 2,
        cost: '150.50',
        price: '175.00',
        discount: '14',
        currencyCode: 'AED',
        vat: '5',
      },
      {
        offerId: null,
        productId: 9001,
        name: 'Postcard',
        count: 1,
        cost: '0',
        price: '0',
        discount: '0',
        currencyCode: 'AED',
        vat: '0',
      },
    ],
    user: { name: 'Layla Buyer', phone: '' },
    recipient: { name: 'Omar Receiver', phone: '' },
    ...over,
  };
}

interface Err {
  fieldErrors: Record<string, string>;
}
interface View {
  status: string;
  webhookPath: string;
  credentialStatus: string | null;
  udoraShop: { id: number } | null;
}
interface Connected {
  view: View;
  shops: { shopId: number }[];
}

const sign = (raw: string, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

interface Shop {
  slug: string;
  shopId: number;
  token: string;
  outletId: number;
  productId: number;
}

describe('Udora integration (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let A: Shop;
  let B: Shop;
  let pathA = '';
  const fake = new FakeUdora();
  const server = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });
  let nextOrderId = 50_000_000 + Number(runId.slice(-6)) * 10;
  const newOrderId = () => ++nextOrderId;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    app.get(UdoraHttp).useFetch(fake.fetch);
    fake.shopsByToken.set(TOKEN_A, [
      { shopId: U_SHOP_A, name: 'Udora A', status: 'active', currency: 'AED' },
    ]);
    fake.shopsByToken.set(TOKEN_B, [
      { shopId: U_SHOP_B, name: 'Udora B', status: 'active', currency: 'AED' },
    ]);
    fake.shopsByToken.set(TOKEN_HOLDING, [
      { shopId: U_SHOP_A, name: 'Udora A', status: 'active', currency: 'AED' },
      { shopId: U_SHOP_C, name: 'Udora C', status: 'active', currency: 'AED' },
    ]);
    A = await setupShop('udra');
    B = await setupShop('udrb');
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(prefix: string): Promise<Shop> {
    const slug = `${prefix}-${runId}`;
    const signup = await request(server())
      .post('/auth/signup')
      .send({
        name: 'Udora Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    await verifySignupEmail(
      server(),
      (signup.body as { devVerificationLink?: string }).devVerificationLink,
    );
    const token = (signup.body as { accessToken: string }).accessToken;
    const outlets = await request(server())
      .get('/outlets')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    const outletId = (outlets.body as { id: number }[])[0].id;
    const collection = await request(server())
      .post('/collections')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: 'General' })
      .expect(201);
    const product = await request(server())
      .post('/products')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        name: `Roses ${slug}`,
        price: 99,
        thumbnail: 'https://example.com/x.jpg',
        sku: `UDR-${slug}`,
        trackInventory: false,
        collectionIds: [(collection.body as { id: number }).id],
      })
      .expect(201);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    return {
      slug,
      shopId: rows[0].id as number,
      token,
      outletId,
      productId: (product.body as { id: number }).id,
    };
  }

  async function flag(s: Shop, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'udora_integration', ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [s.shopId, on ? 1 : 0],
    );
  }

  async function writeBack(s: Shop, on: boolean) {
    await request(server())
      .patch('/udora/settings')
      .set(auth(s))
      .send({ writeBackEnabled: on })
      .expect(200);
  }

  function deliver(
    path: string,
    payload: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    const raw = JSON.stringify(payload);
    return request(server())
      .post(path)
      .set('Content-Type', 'application/json')
      .set(headers)
      .send(raw);
  }

  // A signed order.paid through the real HTTP route, then the inbox row is
  // processed (the route defers it with setImmediate).
  async function paid(
    orderId: number,
    uuid = `uuid-${orderId}-${Math.random().toString(16).slice(2, 10)}`,
  ) {
    const payload = {
      uuid,
      event: 'order.paid',
      shopId: U_SHOP_A,
      order: { id: orderId },
    };
    const raw = JSON.stringify(payload);
    const r = await deliver(pathA, payload, {
      'X-Webhook-Signature': sign(raw),
    }).expect(200);
    await settleInbox();
    return r;
  }

  async function settleInbox() {
    for (let i = 0; i < 40; i++) {
      const open = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM channelinboundevent WHERE provider = 'udora' AND status IN ('received', 'processing')`,
      );
      if (Number(open[0].n) === 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  type LinkedOrder = RowDataPacket & {
    id: number;
    channelOrderId: number;
    status: string;
    linkState: string;
    customerId: number | null;
    total: string;
  };
  async function orderFor(udoraOrderId: number) {
    const rows = await db.query<LinkedOrder[]>(
      `SELECT o.*, co.state AS linkState, co.id AS channelOrderId FROM channelorder co JOIN \`order\` o ON o.id = co.orderId
        WHERE co.provider = 'udora' AND co.externalOrderId = ?`,
      [String(udoraOrderId)],
    );
    return rows;
  }

  function setStatus(s: Shop, orderId: number, status: string) {
    return request(server())
      .patch(`/orders/${orderId}/status`)
      .set(auth(s))
      .send({ status });
  }

  // ------------------------------------------------------------------ flag
  it('flag OFF: the card says unavailable, connecting is refused, nothing is called', async () => {
    const v = await request(server()).get('/udora').set(auth(A)).expect(200);
    expect(v.body).toMatchObject({ available: false, status: 'disconnected' });
    await request(server())
      .post('/udora/connect')
      .set(auth(A))
      .send({ apiToken: TOKEN_A })
      .expect(403);
    expect(fake.calls).toHaveLength(0);
  });

  // ------------------------------------------------------------------ connect
  it('connect validates the token shape, refuses a token Udora rejects, and never echoes credentials', async () => {
    await flag(A, true);
    await flag(B, true);
    const bad = await request(server())
      .post('/udora/connect')
      .set(auth(A))
      .send({ apiToken: 'https://apis.udora.com/token' })
      .expect(400);
    expect((bad.body as Err).fieldErrors.apiToken).toMatch(/web address/);
    const ws = await request(server())
      .post('/udora/connect')
      .set(auth(A))
      .send({ apiToken: 'abc def ghi jkl mno pqr stu' })
      .expect(400);
    expect((ws.body as Err).fieldErrors.apiToken).toMatch(/spaces/);
    const refused = await request(server())
      .post('/udora/connect')
      .set(auth(A))
      .send({ apiToken: `unknown-${runId}-token-xx` })
      .expect(400);
    expect((refused.body as Err).fieldErrors.apiToken).toMatch(/refused/);

    const ok = await request(server())
      .post('/udora/connect')
      .set(auth(A))
      .send({ apiToken: `⁩${TOKEN_A}`, webhookSecret: SECRET })
      .expect(201);
    expect((ok.body as Connected).view).toMatchObject({
      available: true,
      status: 'connected',
      udoraShop: { id: U_SHOP_A, name: 'Udora A', currency: 'AED' },
      writeBackEnabled: false,
      hasWebhookSecret: true,
    });
    pathA = (ok.body as Connected).view.webhookPath;
    expect(pathA).toMatch(/^\/udora\/webhook\/[A-Za-z0-9_-]{43}$/);
    const text =
      JSON.stringify(ok.body) +
      JSON.stringify((await request(server()).get('/udora').set(auth(A))).body);
    expect(text).not.toContain(TOKEN_A);
    expect(text).not.toContain(SECRET);
    // Stored encrypted, sanitised (the invisible U+2069 is gone).
    const conn = await db.query<RowDataPacket[]>(
      `SELECT credentials, webhookSecret, routingKey FROM channelconnection WHERE shopId = ? AND provider = 'udora'`,
      [A.shopId],
    );
    expect(conn[0].credentials).not.toContain(TOKEN_A);
    expect(JSON.parse(decrypt(conn[0].credentials as string))).toEqual({
      apiToken: TOKEN_A,
    });
    expect(decrypt(conn[0].webhookSecret as string)).toBe(SECRET);
    expect(conn[0].routingKey).toBe(`udora:${U_SHOP_A}`);
  });

  it('a holding token lists several shops: the merchant picks one; a Udora shop binds to one Requital shop only', async () => {
    const r = await request(server())
      .post('/udora/connect')
      .set(auth(B))
      .send({ apiToken: TOKEN_HOLDING })
      .expect(201);
    expect((r.body as Connected).view.status).toBe('needs_shop');
    expect((r.body as Connected).shops.map((x) => x.shopId)).toEqual([
      U_SHOP_A,
      U_SHOP_C,
    ]);
    // U_SHOP_A already belongs to shop A.
    await request(server())
      .post('/udora/shop')
      .set(auth(B))
      .send({ udoraShopId: U_SHOP_A })
      .expect(409);
    await request(server())
      .post('/udora/shop')
      .set(auth(B))
      .send({ udoraShopId: 123 })
      .expect(400);
    const picked = await request(server())
      .post('/udora/shop')
      .set(auth(B))
      .send({ udoraShopId: U_SHOP_C })
      .expect(201);
    expect(picked.body).toMatchObject({
      status: 'connected',
      udoraShop: { id: U_SHOP_C },
    });
    // Reconnect B with its own single-shop token for the rest of the suite.
    const own = await request(server())
      .post('/udora/connect')
      .set(auth(B))
      .send({ apiToken: TOKEN_B })
      .expect(201);
    expect((own.body as Connected).view.udoraShop?.id).toBe(U_SHOP_B);
  });

  // ------------------------------------------------------------------ webhook
  it('webhook: unknown token 404, missing or wrong signature 401, another Udora shop 401, malformed 400, test 200', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    const payload = {
      uuid: `uuid-sig-${id}`,
      event: 'order.paid',
      shopId: U_SHOP_A,
      order: { id },
    };
    const raw = JSON.stringify(payload);
    await deliver(`/udora/webhook/${'x'.repeat(43)}`, payload, {
      'X-Webhook-Signature': sign(raw),
    }).expect(404);
    await deliver('/udora/webhook/short', payload).expect(404);
    await request(server())
      .post(`/udora/webhook/${'y'.repeat(43)}`)
      .expect(404);
    await deliver(pathA, payload).expect(401);
    await deliver(pathA, payload, {
      'X-Webhook-Signature': sign(raw, 'wrong-secret-value'),
    }).expect(401);
    const other = { ...payload, shopId: U_SHOP_B };
    await deliver(pathA, other, {
      'X-Webhook-Signature': sign(JSON.stringify(other)),
    }).expect(401);
    const junk = { uuid: 'x', event: 'order.weird' };
    await deliver(pathA, junk, {
      'X-Webhook-Signature': sign(JSON.stringify(junk)),
    }).expect(400);
    const test = { uuid: `uuid-test-${id}`, event: 'test', shopId: U_SHOP_A };
    await deliver(pathA, test, {
      'X-Webhook-Signature': sign(JSON.stringify(test)),
    }).expect(200);
    expect(await orderFor(id)).toHaveLength(0);
    // Flag off: the same valid delivery is a 404 (as if the route did not exist).
    await flag(A, false);
    await deliver(pathA, payload, { 'X-Webhook-Signature': sign(raw) }).expect(
      404,
    );
    await flag(A, true);
  });

  it('order.paid imports exactly as Udora reports it: amounts frozen, recipient vs user, address, window, postcard, notes', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    const viewsBefore = fake.calls.filter(
      (c) => c.path === '/apiseller/orders/view',
    ).length;
    await paid(id);
    const viewCalls = fake.calls.filter(
      (c) => c.path === '/apiseller/orders/view',
    );
    expect(viewCalls.length).toBe(viewsBefore + 1);
    expect(viewCalls[viewCalls.length - 1].auth).toBe(`Bearer ${TOKEN_A}`);
    expect(viewCalls[viewCalls.length - 1].query.get('shopId')).toBe(
      String(U_SHOP_A),
    );
    const [o] = await orderFor(id);
    expect(o).toMatchObject({
      shopId: A.shopId,
      outletId: A.outletId,
      channel: 'udora',
      source: 'udora',
      status: 'pending',
      paymentStatus: 'paid',
      paymentMethod: 'udora',
      currency: 'AED',
      customerName: 'Layla Buyer',
      customerPhone: '',
      customerId: null,
      receiverName: null,
      receiverPhone: null,
      receiverMessage: 'Happy birthday!',
      customerAddress: 'Dubai Marina, Tower 3\napt 1204, floor 12',
      deliveryNotes:
        'Customer comment: Please be quick\nNote for the shop: Add a ribbon',
      deliveryTimeSlot: '6:00 PM - 8:00 PM',
      orderType: 'delivery',
      linkState: 'pending_acceptance',
    });
    expect(Number(o.total)).toBe(301);
    expect(o.deliveryFee).toBeNull();
    expect(o.taxAmount).toBeNull();
    expect(o.discountAmount).toBeNull();
    const items = await db.query<
      (RowDataPacket & {
        productName: string;
        quantity: number;
        priceAtPurchase: string;
      })[]
    >(
      `SELECT productName, quantity, priceAtPurchase, productId FROM orderitem WHERE orderId = ? ORDER BY id`,
      [o.id],
    );
    expect(
      items.map((i) => [i.productName, i.quantity, Number(i.priceAtPurchase)]),
    ).toEqual([
      ['Eleven red roses', 2, 150.5],
      ['Postcard', 1, 0],
    ]);
    const info = await db.query<RowDataPacket[]>(
      `SELECT * FROM udoraorderinfo WHERE orderId = ?`,
      [o.id],
    );
    expect(info[0]).toMatchObject({
      udoraStatus: 1,
      deliveryType: 2,
      deliveryTimeType: 2,
      courierInfo: 'Call at the gate',
      recipientName: 'Omar Receiver',
    });
    expect((info[0].lineDetails as unknown[])[0]).toMatchObject({
      externalItemId: `ROSE-${id}`,
      price: '175.00',
      discountPercent: 14,
      mapped: false,
    });
    // Both lines wait for a mapping in the unmapped queue (offerId, else p:<productId>).
    const unmapped = await db.query<RowDataPacket[]>(
      `SELECT externalItemId FROM channelunmappeditem WHERE shopId = ? AND provider = 'udora' AND externalItemId IN (?, 'p:9001')`,
      [A.shopId, `ROSE-${id}`],
    );
    expect(unmapped).toHaveLength(2);
    // New-order alert to the merchant, once.
    const alert = await db.query<RowDataPacket[]>(
      `SELECT payload FROM job WHERE idempotencyKey = ?`,
      [`udora:co:${o.channelOrderId}:new`],
    );
    expect(alert).toHaveLength(1);
    expect(JSON.stringify(alert[0].payload)).toContain(`New Udora order ${id}`);
    // Nothing is written back in read-only mode.
    expect(fake.writes()).toHaveLength(0);
  });

  it('dedupe on the webhook uuid, and webhook + polling racing on one order still make exactly one order', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    const uuid = `uuid-dup-${id}`;
    await paid(id, uuid);
    const again = {
      uuid,
      event: 'order.paid',
      shopId: U_SHOP_A,
      order: { id },
    };
    await deliver(pathA, again, {
      'X-Webhook-Signature': sign(JSON.stringify(again)),
    }).expect(200);
    await settleInbox();
    const inbox = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelinboundevent WHERE provider = 'udora' AND eventId = ?`,
      [uuid],
    );
    expect(Number(inbox[0].n)).toBe(1);

    const race = newOrderId();
    fake.orders.set(race, udoraOrder(race, U_SHOP_A));
    const webhooks = app.get(UdoraWebhooksService);
    const body = JSON.stringify({
      uuid: `uuid-race-${race}`,
      event: 'order.paid',
      shopId: U_SHOP_A,
      order: { id: race },
    });
    await Promise.all([
      webhooks.receive({
        token: pathA.split('/').pop()!,
        rawBody: Buffer.from(body),
        headers: { 'x-webhook-signature': sign(body) },
        processInline: true,
      }),
      app.get(UdoraSyncService).pollOne(A.shopId),
      app.get(UdoraSyncService).pollOne(A.shopId),
    ]);
    await settleInbox();
    expect(await orderFor(id)).toHaveLength(1);
    expect(await orderFor(race)).toHaveLength(1);
  });

  it('polling imports an order whose webhook never came, and fills in the phones once Udora sends them', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    const r = await request(server())
      .post('/udora/sync')
      .set(auth(A))
      .expect(200);
    expect((r.body as { message: string }).message).toMatch(/Checked Udora/);
    const [o] = await orderFor(id);
    expect(o.status).toBe('pending');
    // Accepted on Udora (e.g. in its app): phones now visible in /orders/view.
    fake.orders.set(
      id,
      udoraOrder(id, U_SHOP_A, {
        status: 2,
        user: { name: 'Layla Buyer', phone: '+971500001111' },
        recipient: { name: 'Omar Receiver', phone: '+971500002222' },
      }),
    );
    await app.get(UdoraSyncService).pollOne(A.shopId);
    const [after] = await orderFor(id);
    expect(after).toMatchObject({
      customerPhone: '+971500001111',
      receiverName: 'Omar Receiver',
      receiverPhone: '+971500002222',
    });
    expect(after.customerId).not.toBeNull();
    const cust = await db.query<RowDataPacket[]>(
      `SELECT shopId, phone FROM customer WHERE id = ?`,
      [after.customerId],
    );
    expect(cust[0]).toMatchObject({ shopId: A.shopId, phone: '+971500001111' });
    const info = await db.query<RowDataPacket[]>(
      `SELECT udoraStatus, recipientName FROM udoraorderinfo WHERE orderId = ?`,
      [after.id],
    );
    expect(info[0]).toMatchObject({ udoraStatus: 2, recipientName: null });
    // B never sees A's order.
    const bList = await request(server())
      .get('/orders?sources=udora')
      .set(auth(B))
      .expect(200);
    expect(JSON.stringify(bList.body)).not.toContain('Layla Buyer');
  });

  it('order.cancelled cancels the Requital order, order.finished delivers one already out; neither is written back', async () => {
    await writeBack(A, true);
    try {
      const c = newOrderId();
      fake.orders.set(c, udoraOrder(c, U_SHOP_A));
      await paid(c);
      const cancel = {
        uuid: `uuid-cancel-${c}`,
        event: 'order.cancelled',
        shopId: U_SHOP_A,
        order: { id: c },
      };
      await deliver(pathA, cancel, {
        'X-Webhook-Signature': sign(JSON.stringify(cancel)),
      }).expect(200);
      await settleInbox();
      const [co] = await orderFor(c);
      expect(co).toMatchObject({
        status: 'cancelled',
        linkState: 'cancelled_upstream',
      });

      const f = newOrderId();
      fake.orders.set(f, udoraOrder(f, U_SHOP_A));
      await paid(f);
      const [fo] = await orderFor(f);
      await db.execute(
        `UPDATE \`order\` SET status = 'out_for_delivery' WHERE id = ?`,
        [fo.id],
      );
      const fin = {
        uuid: `uuid-fin-${f}`,
        event: 'order.finished',
        shopId: U_SHOP_A,
        order: { id: f },
      };
      await deliver(pathA, fin, {
        'X-Webhook-Signature': sign(JSON.stringify(fin)),
      }).expect(200);
      await settleInbox();
      const [fo2] = await orderFor(f);
      expect(fo2.status).toBe('delivered');
      const wbs = await db.query<RowDataPacket[]>(
        `SELECT kind FROM udorawriteback WHERE orderId IN (?, ?)`,
        [co.id, fo.id],
      );
      expect(wbs).toHaveLength(0);
    } finally {
      await writeBack(A, false);
    }
  });

  // ------------------------------------------------------------------ write-back
  it('READ-ONLY (default): accept, out for delivery, delivered, cancel and photos never call Udora', async () => {
    const before = fake.writes().length;
    const ids = [newOrderId(), newOrderId()];
    for (const id of ids) {
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
    }
    const [o1] = await orderFor(ids[0]);
    const [o2] = await orderFor(ids[1]);
    for (const s of [
      'confirmed',
      'preparing',
      'out_for_delivery',
      'delivered',
    ]) {
      await setStatus(A, o1.id, s).expect(200);
    }
    // No reason needed while read-only.
    await request(server())
      .post(`/orders/${o2.id}/cancel`)
      .set(auth(A))
      .send({})
      .expect(201);
    await request(server())
      .post(`/udora/orders/${o1.id}/photo`)
      .set(auth(A))
      .field('type', 'after')
      .attach('photo', PNG, 'p.png')
      .expect(409);
    await app.get(UdoraWritebackService).runDue();
    expect(fake.writes().length).toBe(before);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM udorawriteback WHERE orderId IN (?, ?)`,
      [o1.id, o2.id],
    );
    expect(Number(rows[0].n)).toBe(0);
    const [link] = await orderFor(ids[0]);
    expect(link.linkState).toBe('accepted');
  });

  it('write-back ON: accept, courierLeft and finish reach Udora in order, each once', async () => {
    await writeBack(A, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
      const [o] = await orderFor(id);
      await setStatus(A, o.id, 'confirmed').expect(200);
      await setStatus(A, o.id, 'preparing').expect(200);
      await setStatus(A, o.id, 'out_for_delivery').expect(200);
      // courier_left queued behind accept: it waits until accept is synced.
      const svc = app.get(UdoraWritebackService);
      const ids = await db.query<
        (RowDataPacket & { id: number; kind: string })[]
      >(`SELECT id, kind FROM udorawriteback WHERE orderId = ? ORDER BY id`, [
        o.id,
      ]);
      expect(ids.map((r) => r.kind)).toEqual(['accept', 'courier_left']);
      expect(await svc.process(ids[1].id)).toBe('skipped');
      expect(await svc.process(ids[0].id)).toBe('synced');
      await db.execute(
        `UPDATE udorawriteback SET nextAttemptAt = NOW(3) WHERE id = ?`,
        [ids[1].id],
      );
      expect(await svc.process(ids[1].id)).toBe('synced');
      await setStatus(A, o.id, 'delivered').expect(200);
      await svc.runDue();
      const writes = fake
        .writes()
        .filter((c) => (c.body as { orderId?: number } | null)?.orderId === id);
      expect(writes.map((c) => c.path)).toEqual([
        '/apiseller/orders/accept',
        '/apiseller/orders/courierLeft',
        '/apiseller/orders/finish',
      ]);
      expect(writes.every((c) => c.auth === `Bearer ${TOKEN_A}`)).toBe(true);
      const panel = await request(server())
        .get(`/udora/orders/${o.id}`)
        .set(auth(A))
        .expect(200);
      expect(
        (
          panel.body as { writebacks: { kind: string; status: string }[] }
        ).writebacks.map((w) => `${w.kind}:${w.status}`),
      ).toEqual(['accept:synced', 'courier_left:synced', 'finish:synced']);
    } finally {
      await writeBack(A, false);
    }
  });

  it("write-back ON: cancel needs Udora's refuse reason (text for 6); the refusal carries it", async () => {
    await writeBack(A, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
      const [o] = await orderFor(id);
      await request(server())
        .post(`/orders/${o.id}/cancel`)
        .set(auth(A))
        .send({})
        .expect(400);
      await request(server())
        .post(`/orders/${o.id}/cancel`)
        .set(auth(A))
        .send({ udoraRefuseReason: 6 })
        .expect(400);
      await request(server())
        .post(`/orders/${o.id}/cancel`)
        .set(auth(A))
        .send({ udoraRefuseReason: 9 })
        .expect(400);
      await request(server())
        .post(`/orders/${o.id}/cancel`)
        .set(auth(A))
        .send({
          udoraRefuseReason: 2,
          udoraCommentClient: 'Sorry, we cannot make it today',
        })
        .expect(201);
      await app.get(UdoraWritebackService).runDue();
      const refuse = fake
        .writes()
        .find(
          (c) =>
            c.path === '/apiseller/orders/refuse' &&
            (c.body as { orderId: number }).orderId === id,
        );
      expect(refuse?.body).toEqual({
        orderId: id,
        reason: 2,
        commentClient: 'Sorry, we cannot make it today',
      });
      const [after] = await orderFor(id);
      expect(after).toMatchObject({
        status: 'cancelled',
        linkState: 'rejected',
      });

      const id6 = newOrderId();
      fake.orders.set(id6, udoraOrder(id6, U_SHOP_A));
      await paid(id6);
      const [o6] = await orderFor(id6);
      await request(server())
        .post(`/orders/${o6.id}/cancel`)
        .set(auth(A))
        .send({ udoraRefuseReason: 6, udoraRefuseText: 'Florist is ill' })
        .expect(201);
      await app.get(UdoraWritebackService).runDue();
      const r6 = fake
        .writes()
        .find(
          (c) =>
            c.path === '/apiseller/orders/refuse' &&
            (c.body as { orderId: number }).orderId === id6,
        );
      expect(r6?.body).toEqual({
        orderId: id6,
        reason: 6,
        reasonText: 'Florist is ill',
      });
    } finally {
      await writeBack(A, false);
    }
  });

  it('a transition Udora refuses is "Not synced" at once; Retry re-runs it; the Requital order is never blocked', async () => {
    await writeBack(A, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
      const [o] = await orderFor(id);
      fake.failNext = {
        path: '/apiseller/orders/accept',
        status: 409,
        message: 'Order is not in status New',
      };
      await setStatus(A, o.id, 'confirmed').expect(200);
      await app.get(UdoraWritebackService).runDue();
      const failed = await db.query<RowDataPacket[]>(
        `SELECT status, lastError FROM udorawriteback WHERE orderId = ? AND kind = 'accept'`,
        [o.id],
      );
      expect(failed[0]).toMatchObject({
        status: 'failed',
        lastError: 'Udora: Order is not in status New',
      });
      const [still] = await orderFor(id);
      expect(still.status).toBe('confirmed');
      const retried = await request(server())
        .post(`/udora/orders/${o.id}/writeback/accept/retry`)
        .set(auth(A))
        .expect(200);
      expect((retried.body as { status: string }).status).toBe('synced');
      // B cannot see or retry A's order.
      await request(server())
        .get(`/udora/orders/${o.id}`)
        .set(auth(B))
        .expect(404);
      await request(server())
        .post(`/udora/orders/${o.id}/writeback/accept/retry`)
        .set(auth(B))
        .expect(404);
    } finally {
      await writeBack(A, false);
    }
  });

  it('429: a write-back waits Retry-After; a poll pushes the next poll back by Retry-After', async () => {
    await writeBack(A, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
      const [o] = await orderFor(id);
      await setStatus(A, o.id, 'confirmed').expect(200);
      fake.throttleNext = 1;
      const t0 = Date.now();
      await app.get(UdoraWritebackService).runDue();
      const row = await db.query<RowDataPacket[]>(
        `SELECT status, nextAttemptAt, attempts FROM udorawriteback WHERE orderId = ? AND kind = 'accept'`,
        [o.id],
      );
      expect(row[0].status).toBe('pending');
      expect(
        (row[0].nextAttemptAt as Date).getTime() - t0,
      ).toBeGreaterThanOrEqual(41_000);
      expect(row[0].attempts).toBeLessThan(UDORA_WRITEBACK_MAX_ATTEMPTS);

      fake.throttleNext = 1;
      const t1 = Date.now();
      const r = await app.get(UdoraSyncService).pollOne(A.shopId);
      expect(r.message).toMatch(/limiting/);
      const st = await db.query<RowDataPacket[]>(
        `SELECT nextPollAt FROM udorastore WHERE shopId = ?`,
        [A.shopId],
      );
      expect((st[0].nextPollAt as Date).getTime() - t1).toBeGreaterThanOrEqual(
        41_000,
      );
    } finally {
      await writeBack(A, false);
      await db.execute(
        `UPDATE udorastore SET nextPollAt = NOW(3), lastError = NULL WHERE shopId = ?`,
        [A.shopId],
      );
    }
  });

  it('a refused token is marked rejected with ONE alert per 24h; Test connection after a fix clears it', async () => {
    fake.rejectTokens.add(TOKEN_A);
    try {
      await app.get(UdoraSyncService).pollOne(A.shopId);
      await app.get(UdoraSyncService).pollOne(A.shopId);
      const v = await request(server()).get('/udora').set(auth(A)).expect(200);
      expect((v.body as View).credentialStatus).toBe('rejected');
      const alerts = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM job WHERE shopId = ? AND idempotencyKey LIKE ?`,
        [A.shopId, `udora:${A.shopId}:credentials-rejected:%`],
      );
      expect(Number(alerts[0].n)).toBe(1);
      // The 24h guard is the CAS on credentialAlertedAt, not the job key: with
      // the first job row gone a third refusal still sends nothing.
      await db.execute(
        `DELETE FROM job WHERE shopId = ? AND idempotencyKey LIKE ?`,
        [A.shopId, `udora:${A.shopId}:credentials-rejected:%`],
      );
      await db.execute(
        `UPDATE udorastore SET nextPollAt = NOW(3) WHERE shopId = ?`,
        [A.shopId],
      );
      await app.get(UdoraSyncService).pollOne(A.shopId);
      const again = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM job WHERE shopId = ? AND idempotencyKey LIKE ?`,
        [A.shopId, `udora:${A.shopId}:credentials-rejected:%`],
      );
      expect(Number(again[0].n)).toBe(0);
      const t = await request(server())
        .post('/udora/test')
        .set(auth(A))
        .expect(200);
      expect(t.body).toMatchObject({
        ok: false,
        message: 'Udora refused the saved API token.',
      });
    } finally {
      fake.rejectTokens.delete(TOKEN_A);
    }
    const ok = await request(server())
      .post('/udora/test')
      .set(auth(A))
      .expect(200);
    expect(ok.body).toMatchObject({
      ok: true,
      reachable: true,
      shopVisible: true,
    });
    const v2 = await request(server()).get('/udora').set(auth(A)).expect(200);
    expect((v2.body as View).credentialStatus).toBeNull();
    await db.execute(
      `UPDATE udorastore SET nextPollAt = NOW(3), lastError = NULL WHERE shopId = ?`,
      [A.shopId],
    );
  });

  it('photos: JPEG/PNG only, multipart to Udora with type and shopId, the staff copy is removed once Udora has it', async () => {
    await writeBack(A, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, U_SHOP_A));
      await paid(id);
      const [o] = await orderFor(id);
      await request(server())
        .post(`/udora/orders/${o.id}/photo`)
        .set(auth(A))
        .field('type', 'before')
        .attach('photo', GIF, 'x.gif')
        .expect(400);
      await request(server())
        .post(`/udora/orders/${o.id}/photo`)
        .set(auth(A))
        .field('type', 'before')
        .expect(400);
      await request(server())
        .post(`/udora/orders/${o.id}/photo`)
        .set(auth(A))
        .field('type', 'after')
        .field('useDriverProof', 'true')
        .expect(400);
      await request(server())
        .post(`/udora/orders/${o.id}/photo`)
        .set(auth(A))
        .field('type', 'sideways')
        .attach('photo', PNG, 'p.png')
        .expect(400);
      await request(server())
        .post(`/udora/orders/${o.id}/photo`)
        .set(auth(A))
        .field('type', 'before')
        .attach('photo', PNG, 'p.png')
        .expect(201);
      const queued = await db.query<RowDataPacket[]>(
        `SELECT options FROM udorawriteback WHERE orderId = ? AND kind = 'photo_before'`,
        [o.id],
      );
      const key = (queued[0].options as { key: string }).key;
      expect(key).toMatch(new RegExp(`^delivery-proof/${A.shopId}/`));
      await app.get(UdoraWritebackService).runDue();
      const up = fake
        .writes()
        .find(
          (c) =>
            c.path === '/apiseller/orders/uploadPhoto' &&
            c.form?.orderId === String(id),
        );
      expect(up?.form).toMatchObject({
        orderId: String(id),
        shopId: String(U_SHOP_A),
        type: '0',
      });
      expect(up?.form?.photo).toMatch(/^<file image\/jpeg \d+>$/);
      const synced = await db.query<RowDataPacket[]>(
        `SELECT status FROM udorawriteback WHERE orderId = ? AND kind = 'photo_before'`,
        [o.id],
      );
      expect(synced[0].status).toBe('synced');
    } finally {
      await writeBack(A, false);
    }
  });

  // ------------------------------------------------------------------ order screens
  it('items and delivery fee are frozen; the source filter and tag include Udora; mapping relinks the lines', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    await paid(id);
    const [o] = await orderFor(id);
    await request(server())
      .patch(`/orders/${o.id}/delivery-fee`)
      .set(auth(A))
      .send({ deliveryFee: 5 })
      .expect(409);
    await request(server())
      .patch(`/orders/${o.id}/items`)
      .set(auth(A))
      .send({ items: [{ productId: A.productId, quantity: 1 }] })
      .expect(409);
    const list = await request(server())
      .get('/orders?sources=udora&pageSize=100')
      .set(auth(A))
      .expect(200);
    const found = (
      list.body as { data: { id: number; source: string }[] }
    ).data.find((x) => x.id === o.id);
    expect(found?.source).toBe('udora');
    await request(server())
      .post('/channels/mappings')
      .set(auth(A))
      .send({
        provider: 'udora',
        externalItemId: `ROSE-${id}`,
        productId: A.productId,
      })
      .expect(201);
    const items = await db.query<RowDataPacket[]>(
      `SELECT productId, productName FROM orderitem WHERE orderId = ? ORDER BY id`,
      [o.id],
    );
    expect(items[0]).toMatchObject({
      productId: A.productId,
      productName: 'Eleven red roses',
    });
  });

  it('the "still waiting" sweep alert covers a Udora order left unaccepted, with Udora wording', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, U_SHOP_A));
    await paid(id);
    const [o] = await orderFor(id);
    await db.execute(`UPDATE channelorder SET receivedAt = ? WHERE id = ?`, [
      new Date(Date.now() - 20 * 60_000),
      o.channelOrderId,
    ]);
    await app.get(ChannelSweepService).staleOrders();
    const job = await db.query<RowDataPacket[]>(
      `SELECT payload FROM job WHERE idempotencyKey = ?`,
      [`channelorder:${o.channelOrderId}:stale-alert`],
    );
    expect(job).toHaveLength(1);
    expect(JSON.stringify(job[0].payload)).toContain(
      `Udora order ${id} has been waiting more than 15 minutes`,
    );
  });

  it('disconnect forgets the credentials and the webhook URL; the old URL is a 404', async () => {
    const id = newOrderId();
    const payload = {
      uuid: `uuid-disc-${id}`,
      event: 'test',
      shopId: U_SHOP_B,
    };
    const pathB = (
      (await request(server()).get('/udora').set(auth(B))).body as {
        webhookPath: string;
      }
    ).webhookPath;
    await deliver(pathB, payload).expect(200);
    const r = await request(server())
      .post('/udora/disconnect')
      .set(auth(B))
      .expect(200);
    expect(r.body).toMatchObject({
      status: 'disconnected',
      webhookPath: null,
      writeBackEnabled: false,
    });
    await deliver(pathB, payload).expect(404);
    const conn = await db.query<RowDataPacket[]>(
      `SELECT credentials, enabled FROM channelconnection WHERE shopId = ? AND provider = 'udora'`,
      [B.shopId],
    );
    expect(conn[0]).toMatchObject({ credentials: null, enabled: false });
  });
});

// 1x1 PNG and a 1x1 GIF.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  'base64',
);
