import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createHmac } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { UdoraHttp, type UdoraFetchLike } from '../src/udora/udora-http';
import { UdoraWritebackService } from '../src/udora/udora-writeback.service';
import { UdoraSyncService } from '../src/udora/udora-sync.service';
import { UdoraWebhooksService } from '../src/udora/udora-webhooks.service';
import { UdoraConnectionsService } from '../src/udora/udora-connections.service';
import { ChannelSweepService } from '../src/channels/channel-sweep.service';
import { ChannelIngestionService } from '../src/channels/channel-ingestion.service';
import { encrypt } from '../src/common/crypto';
import { newWebhookToken, webhookTokenHash } from '../src/udora/udora-security';
import { verifySignupEmail } from './helpers/verify-signup-email';
import { createStaffToken } from './helpers/staff-login';

// Udora (Flowwow seller API), end to end against the real AppModule and DB.
// EVERY Udora HTTP call goes to the in-process fake below (UdoraHttp refuses to
// send anything under NODE_ENV=test without one): no real API, no real token.
// Covers the 2026-12 theory review (A1-A8), several Udora shops per Requital
// shop (B), the read-only Preview (C), and the migration of the old single
// connection.

const runId = `${Date.now()}`.slice(-8);
const tok = (k: string) => `udora-token-${k}-${runId}-0123456789`;
const TOKEN_A = tok('a');
const TOKEN_H = tok('h'); // a holding: two shops
const TOKEN_X = tok('x'); // another holding token that also sees UA
const TOKEN_M = tok('m'); // the pre-migration connection
const SECRET = `whsec-${runId}-abcdef`;
const base = 700000 + Number(runId.slice(-5)) * 10;
const UA = base;
const UH1 = base + 1;
const UH2 = base + 2;
const UM = base + 3;
const BLANK_PHONE_STATUSES = new Set([1, 3, 6, 9]); // Udora API FAQ

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  auth: string | null;
  body: unknown;
  form: Record<string, string> | null;
}
type UdoraShopFake = {
  shopId: number;
  name: string;
  status: string;
  currency: string;
};
type Contact = { name: string; phone: string };
type FakeOrder = Record<string, unknown> & {
  id: number;
  shopId: number;
  status: number;
  createdDate: number;
  user: Contact;
  recipient: Contact;
};

class FakeUdora {
  calls: Call[] = [];
  orders = new Map<number, FakeOrder>();
  shopsByToken = new Map<string, UdoraShopFake[]>();
  rejectTokens = new Set<string>();
  throttleNext = 0;
  // Overrides the orders/list answer for a day ("YYYY-MM-DD"); null = normal.
  listOverride:
    | ((day: string | null) => { status: number; payload: unknown } | null)
    | null = null;
  // The next authenticated call fails like Node's fetch does on a DNS error.
  networkFailNext = 0;

  writes(): Call[] {
    return this.calls.filter((c) =>
      /\/orders\/(accept|refuse|courierLeft|finish|uploadPhoto|pack)$/.test(
        c.path,
      ),
    );
  }
  authed(token: string): Call[] {
    return this.calls.filter((c) => c.auth === `Bearer ${token}`);
  }

  fetch: UdoraFetchLike = (url, init) =>
    Promise.resolve(this.handle(url, init));

  private handle(url: string, init: Parameters<UdoraFetchLike>[1]) {
    const u = new URL(url);
    let body: unknown = null;
    let form: Record<string, string> | null = null;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    if (init.body instanceof FormData) {
      form = {};
      for (const [k, v] of init.body.entries()) {
        form[k] =
          typeof v === 'string'
            ? v
            : `<file ${(v as Blob).type} ${(v as Blob).size}>`;
      }
    }
    const auth = init.headers.Authorization ?? null;
    this.calls.push({
      method: init.method,
      path: u.pathname,
      query: u.searchParams,
      auth,
      body,
      form,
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
    if (this.networkFailNext > 0) {
      this.networkFailNext -= 1;
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(
          new Error('getaddrinfo ENOTFOUND apis.udora.com'),
          {
            code: 'ENOTFOUND',
          },
        ),
      });
    }
    if (this.throttleNext > 0) {
      this.throttleNext -= 1;
      return res(
        429,
        { message: 'Too many requests' },
        { 'retry-after': '42' },
      );
    }
    const visible = this.shopsByToken.get(token)!;
    const sees = (shopId: number) => visible.some((s) => s.shopId === shopId);
    if (u.pathname === '/apiseller/shops')
      return res(200, { shops: visible, total: visible.length });
    if (u.pathname === '/apiseller/orders/view') {
      const o = this.orders.get(Number(u.searchParams.get('orderId')));
      if (
        !o ||
        o.shopId !== Number(u.searchParams.get('shopId')) ||
        !sees(o.shopId)
      )
        return res(404, { message: 'Not found' });
      // Udora withholds phones while New / Completed / cancelled (FAQ).
      const blank = BLANK_PHONE_STATUSES.has(o.status);
      return res(200, {
        ...o,
        user: { name: o.user.name, phone: blank ? '' : o.user.phone },
        recipient: {
          name: o.recipient.name,
          phone: blank ? '' : o.recipient.phone,
        },
      });
    }
    if (u.pathname === '/apiseller/orders/list') {
      const shopId = Number(u.searchParams.get('shopId'));
      if (!sees(shopId)) return res(403, { message: 'Forbidden' });
      const day = u.searchParams.get('createdDate');
      const forced = this.listOverride?.(day) ?? null;
      if (forced) return res(forced.status, forced.payload);
      // As live Udora answers (2026-12-03): orders/list pages start at 1.
      if (!(Number(u.searchParams.get('page')) >= 1))
        return res(400, {
          message: 'Validation error',
          fields: [{ path: 'page', messages: ['Page must be no less than 1.'] }],
        });
      const items = [...this.orders.values()]
        .filter((o) => o.shopId === shopId)
        .filter(
          (o) =>
            !day ||
            new Date(o.createdDate * 1000).toISOString().slice(0, 10) === day,
        )
        // Udora blanks every phone in the list.
        .map((o) => ({
          ...o,
          user: { name: o.user.name, phone: '' },
          recipient: { name: o.recipient.name, phone: '' },
        }));
      return res(200, {
        items: Number(u.searchParams.get('page')) === 1 ? items : [],
        total: items.length,
      });
    }
    if (
      /\/orders\/(accept|refuse|courierLeft|finish|uploadPhoto|pack)$/.test(
        u.pathname,
      )
    ) {
      // Udora moves the order as the method names say.
      const target = {
        accept: 2,
        courierLeft: 4,
        finish: 3,
        pack: 10,
        refuse: 6,
      }[u.pathname.split('/').pop() ?? ''];
      const oid = (body as { orderId?: number } | null)?.orderId;
      const o = oid ? this.orders.get(oid) : undefined;
      if (o && target !== undefined) o.status = target;
      return res(200, '"ok"');
    }
    return res(404, { message: 'unknown path' });
  }
}

const nowSec = () => Math.floor(Date.now() / 1000);

function udoraOrder(
  id: number,
  shopId: number,
  over: Partial<FakeOrder> = {},
): FakeOrder {
  return {
    id,
    shopId,
    createdDate: nowSec(),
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
    user: { name: 'Layla Buyer', phone: '+971500001111' },
    recipient: { name: 'Omar Receiver', phone: '+971500002222' },
    ...over,
  };
}

const sign = (raw: string, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const signB64 = (raw: string, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('base64')}`;

interface Shop {
  slug: string;
  shopId: number;
  token: string;
  outletId: number;
  productId: number;
}
interface LinkView {
  id: number;
  udoraShopId: number;
  name: string;
  displayName: string | null;
  outletId: number;
  writeBackEnabled: boolean;
  lastError: string | null;
  lastAttemptAt?: string | null;
  lastSyncAt?: string | null;
}
interface ConnView {
  id: number;
  credentialStatus: string | null;
  throttledUntil: string | null;
  hasWebhookSecret: boolean;
  webhookPath: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  links: LinkView[];
}
interface ViewBody {
  available: boolean;
  connections: ConnView[];
}
interface Choice {
  shopId: number;
  linkedHere: boolean;
  linkedElsewhere: boolean;
}
type LinkedOrder = RowDataPacket & {
  id: number;
  channelOrderId: number;
  status: string;
  linkState: string;
  customerId: number | null;
  customerPhone: string;
  receiverName: string | null;
  receiverPhone: string | null;
  outletId: number;
  total: string;
};

const asBody = <T>(r: Response): T => r.body as T;

describe('Udora integration (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let A: Shop;
  let B: Shop;
  let M: Shop;
  const fake = new FakeUdora();
  const server = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });
  let nextOrderId = 50_000_000 + Number(runId.slice(-6)) * 10;
  const newOrderId = () => ++nextOrderId;
  let connA = 0;
  let connH = 0;
  let pathA = '';
  let pathH = '';
  let platformCookie = '';
  let platformCsrf = '';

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
    const s = (shopId: number, name: string, currency = 'AED') => ({
      shopId,
      name,
      status: 'active',
      currency,
    });
    fake.shopsByToken.set(TOKEN_A, [s(UA, 'Udora A')]);
    fake.shopsByToken.set(TOKEN_H, [
      s(UH1, 'Holding One'),
      s(UH2, 'Holding Two'),
    ]);
    fake.shopsByToken.set(TOKEN_X, [s(UA, 'Udora A')]);
    fake.shopsByToken.set(TOKEN_M, [s(UM, 'Legacy Shop')]);
    A = await setupShop('udra');
    B = await setupShop('udrb');
    M = await setupShop('udrm');
    const email = `udora-pa-${runId}@test.com`;
    await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [email, await bcrypt.hash('platform-pass-123', 10), 'Udora PA'],
    );
    const login = await request(server())
      .post('/platform-auth/login')
      .send({ email, password: 'platform-pass-123' })
      .expect(201);
    const cookies: Record<string, string> = {};
    for (const line of login.get('Set-Cookie') ?? []) {
      const pair = line.split(';')[0];
      const i = pair.indexOf('=');
      cookies[pair.slice(0, i)] = pair.slice(i + 1);
    }
    platformCookie = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    platformCsrf = cookies['req-platform-csrf'];
  });

  afterAll(async () => {
    await app.close();
  });

  // The suite makes far more Udora calls a minute than production would; the
  // limiter itself is covered by the unit tests and the A7 test below.
  beforeEach(() => {
    app.get(UdoraConnectionsService).limiter.reset();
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
      asBody<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    const token = asBody<{ accessToken: string }>(signup).accessToken;
    const outlets = await request(server())
      .get('/outlets')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    const outletId = asBody<{ id: number }[]>(outlets)[0].id;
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
        collectionIds: [asBody<{ id: number }>(collection).id],
      })
      .expect(201);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    await db.execute(`UPDATE shop SET currency = 'AED' WHERE id = ?`, [
      rows[0].id,
    ]);
    return {
      slug,
      shopId: rows[0].id as number,
      token,
      outletId,
      productId: asBody<{ id: number }>(product).id,
    };
  }

  async function flag(s: Shop, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'udora_integration', ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [s.shopId, on ? 1 : 0],
    );
  }

  async function view(s: Shop): Promise<ViewBody> {
    return asBody<ViewBody>(
      await request(server()).get('/udora').set(auth(s)).expect(200),
    );
  }

  async function linkOf(s: Shop, udoraShopId: number): Promise<LinkView> {
    const v = await view(s);
    for (const c of v.connections)
      for (const l of c.links) if (l.udoraShopId === udoraShopId) return l;
    throw new Error(`no link for ${udoraShopId}`);
  }

  async function writeBack(s: Shop, udoraShopId: number, on: boolean) {
    const l = await linkOf(s, udoraShopId);
    await request(server())
      .patch(`/udora/links/${l.id}`)
      .set(auth(s))
      .send({ writeBackEnabled: on })
      .expect(200);
  }

  function deliver(
    path: string,
    payload: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    return request(server())
      .post(path)
      .set('Content-Type', 'application/json')
      .set(headers)
      .send(JSON.stringify(payload));
  }

  async function settleInbox() {
    for (let i = 0; i < 60; i++) {
      const open = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM channelinboundevent WHERE provider = 'udora' AND status IN ('received', 'processing')`,
      );
      if (Number(open[0].n) === 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  // A signed order.paid through the real route on A's TOKEN_A connection.
  async function paidA(orderId: number, shopId = UA) {
    const payload = {
      uuid: `uuid-${orderId}-${Math.random().toString(16).slice(2, 10)}`,
      event: 'order.paid',
      shopId,
      order: { id: orderId },
    };
    await deliver(pathA, payload, {
      'X-Webhook-Signature': sign(JSON.stringify(payload)),
    }).expect(200);
    await settleInbox();
  }

  async function orderFor(udoraOrderId: number): Promise<LinkedOrder[]> {
    return db.query<LinkedOrder[]>(
      `SELECT o.*, co.state AS linkState, co.id AS channelOrderId FROM channelorder co JOIN \`order\` o ON o.id = co.orderId
        WHERE co.provider = 'udora' AND co.externalOrderId = ?`,
      [String(udoraOrderId)],
    );
  }

  async function poll(s: Shop, udoraShopId: number) {
    const l = await linkOf(s, udoraShopId);
    // The sweep only re-reads orders not checked in the last 4 minutes.
    await db.execute(
      `UPDATE udoraorderinfo SET lastCheckedAt = NULL WHERE shopId = ? AND udoraShopId = ?`,
      [s.shopId, udoraShopId],
    );
    await db.execute(
      `UPDATE udoraconnection SET throttledUntil = NULL WHERE shopId = ?`,
      [s.shopId],
    );
    // The suite makes far more calls a minute than production would.
    app.get(UdoraConnectionsService).limiter.reset();
    const r = await app.get(UdoraSyncService).pollLink(s.shopId, l.id);
    await settleInbox();
    return r;
  }

  function setStatus(s: Shop, orderId: number, status: string) {
    return request(server())
      .patch(`/orders/${orderId}/status`)
      .set(auth(s))
      .send({ status });
  }

  async function jobs(key: string) {
    return db.query<RowDataPacket[]>(
      `SELECT status, payload FROM job WHERE idempotencyKey = ?`,
      [key],
    );
  }

  // ------------------------------------------------------------ connecting
  it('flag OFF: nothing to show, connecting is refused, Udora is never called', async () => {
    expect(await view(A)).toEqual({ available: false, connections: [] });
    await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: TOKEN_A })
      .expect(403);
    expect(fake.calls).toHaveLength(0);
  });

  it('connect validates the token, refuses one Udora rejects, links a single shop at once and never returns credentials', async () => {
    await flag(A, true);
    const bad = await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: 'https://apis.udora.com/apiseller' })
      .expect(400);
    expect(
      asBody<{ fieldErrors: Record<string, string> }>(bad).fieldErrors.apiToken,
    ).toMatch(/web address/);
    expect(fake.calls).toHaveLength(0);
    const refused = await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: tok('unknown') })
      .expect(400);
    expect(
      asBody<{ fieldErrors: Record<string, string> }>(refused).fieldErrors
        .apiToken,
    ).toMatch(/refused/);
    const ok = await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: ` ${TOKEN_A}\u200b`, webhookSecret: SECRET })
      .expect(201);
    connA = asBody<{ connectionId: number }>(ok).connectionId;
    const v = await view(A);
    expect(v.available).toBe(true);
    expect(v.connections).toHaveLength(1);
    const c = v.connections[0];
    expect(c).toMatchObject({
      id: connA,
      hasWebhookSecret: true,
      credentialStatus: null,
    });
    expect(c.links).toHaveLength(1);
    expect(c.links[0]).toMatchObject({
      udoraShopId: UA,
      name: 'Udora A',
      writeBackEnabled: false,
      outletId: A.outletId,
    });
    expect(c.webhookPath).toMatch(/^\/udora\/webhook\/[A-Za-z0-9_-]{43}$/);
    pathA = c.webhookPath!;
    const json = JSON.stringify(v);
    expect(json).not.toContain(TOKEN_A);
    expect(json).not.toContain(SECRET);
    // The same token twice is one connection.
    await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: TOKEN_A })
      .expect(409);
  });

  // ------------------------------------------------------------ B: several shops
  it('B: a holding token links several Udora shops (even to one outlet), each with a display name', async () => {
    const r = await request(server())
      .post('/udora/connections')
      .set(auth(A))
      .send({ apiToken: TOKEN_H })
      .expect(201);
    connH = asBody<{ connectionId: number; shops: Choice[] }>(r).connectionId;
    // Two shops visible: nothing is linked without the merchant choosing.
    expect(
      asBody<{ shops: Choice[] }>(r)
        .shops.map((s) => s.shopId)
        .sort(),
    ).toEqual([UH1, UH2]);
    expect(
      (await view(A)).connections.find((c) => c.id === connH)?.links,
    ).toEqual([]);
    await request(server())
      .post(`/udora/connections/${connH}/links`)
      .set(auth(A))
      .send({
        udoraShopId: UH1,
        outletId: A.outletId,
        displayName: '  Marina Branch  ',
      })
      .expect(201);
    await request(server())
      .post(`/udora/connections/${connH}/links`)
      .set(auth(A))
      .send({ udoraShopId: UH2 })
      .expect(201);
    // Linking it twice is refused.
    await request(server())
      .post(`/udora/connections/${connH}/links`)
      .set(auth(A))
      .send({ udoraShopId: UH2 })
      .expect(409);
    // A shop the token does not see is refused.
    await request(server())
      .post(`/udora/connections/${connH}/links`)
      .set(auth(A))
      .send({ udoraShopId: UA })
      .expect(400);
    const h1 = await linkOf(A, UH1);
    expect(h1).toMatchObject({
      name: 'Marina Branch',
      displayName: 'Marina Branch',
      outletId: A.outletId,
    });
    const h2 = await linkOf(A, UH2);
    await request(server())
      .patch(`/udora/links/${h2.id}`)
      .set(auth(A))
      .send({ displayName: 'Jumeirah' })
      .expect(200);
    expect((await linkOf(A, UH2)).name).toBe('Jumeirah');
    // Empty name = back to Udora's own name.
    await request(server())
      .patch(`/udora/links/${h2.id}`)
      .set(auth(A))
      .send({ displayName: '' })
      .expect(200);
    expect((await linkOf(A, UH2)).name).toBe('Holding Two');
    const shops = await request(server())
      .get(`/udora/connections/${connH}/shops`)
      .set(auth(A))
      .expect(200);
    expect(asBody<Choice[]>(shops).every((s) => s.linkedHere)).toBe(true);
    pathH = (await view(A)).connections.find(
      (c) => c.id === connH,
    )!.webhookPath!;
    expect(pathH).not.toBe(pathA);
  });

  it('B: a Udora shop is linked to ONE Requital shop only; unlinked, it can be linked elsewhere', async () => {
    await flag(B, true);
    const r = await request(server())
      .post('/udora/connections')
      .set(auth(B))
      .send({ apiToken: TOKEN_X })
      .expect(201);
    const connX = asBody<{ connectionId: number; shops: Choice[] }>(r);
    // Sole visible shop, but already A's: not auto-linked, flagged.
    expect(connX.shops).toEqual([
      expect.objectContaining({
        shopId: UA,
        linkedElsewhere: true,
        linkedHere: false,
      }),
    ]);
    await request(server())
      .post(`/udora/connections/${connX.connectionId}/links`)
      .set(auth(B))
      .send({ udoraShopId: UA })
      .expect(409);
    // The holding's second shop: A unlinks it, B links it with the same token.
    const h2 = await linkOf(A, UH2);
    await request(server())
      .delete(`/udora/links/${h2.id}`)
      .set(auth(A))
      .expect(200);
    const rb = await request(server())
      .post('/udora/connections')
      .set(auth(B))
      .send({ apiToken: TOKEN_H })
      .expect(201);
    const connBH = asBody<{ connectionId: number }>(rb).connectionId;
    await request(server())
      .post(`/udora/connections/${connBH}/links`)
      .set(auth(B))
      .send({ udoraShopId: UH2 })
      .expect(201);
    // Another shop's link or connection id is a 404 for A.
    const bLink = await linkOf(B, UH2);
    await request(server())
      .patch(`/udora/links/${bLink.id}`)
      .set(auth(A))
      .send({ displayName: 'x' })
      .expect(404);
    await request(server())
      .post(`/udora/connections/${connBH}/test`)
      .set(auth(A))
      .expect(404);
  });

  // ------------------------------------------------------------ A8 webhook
  it('A8 webhook: unknown token 404; signature required when a secret is on file (hex or base64); the body shop must be linked under THIS connection', async () => {
    const test = { uuid: `uuid-test-${runId}`, event: 'test' };
    await deliver(`/udora/webhook/${'A'.repeat(43)}`, test).expect(404);
    await deliver('/udora/webhook/short', test).expect(404);
    await deliver(pathA, test).expect(401);
    await deliver(pathA, test, {
      'X-Webhook-Signature': sign(JSON.stringify(test), 'wrong-secret-1'),
    }).expect(401);
    await deliver(pathA, test, {
      'X-Webhook-Signature': sign(JSON.stringify(test)),
    }).expect(200);
    await deliver(pathA, test, {
      'X-Webhook-Signature': signB64(JSON.stringify(test)),
    }).expect(200);
    // UH1 is A's, but under the holding connection, not this one.
    const other = {
      uuid: `uuid-other-${runId}`,
      event: 'order.paid',
      shopId: UH1,
      order: { id: 1 },
    };
    await deliver(pathA, other, {
      'X-Webhook-Signature': sign(JSON.stringify(other)),
    }).expect(401);
    // UH2 is now B's: A's holding URL refuses it (no secret on that connection).
    await deliver(pathH, {
      uuid: `uuid-h2-${runId}`,
      event: 'order.paid',
      shopId: UH2,
      order: { id: 2 },
    }).expect(401);
    await deliver(
      pathA,
      { event: 'order.paid' },
      { 'X-Webhook-Signature': sign('{"event":"order.paid"}') },
    ).expect(400);
    const notJson = request(server())
      .post(pathA)
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', sign('nope'))
      .send('nope');
    await notJson.expect(400);
    const stamped = await db.query<RowDataPacket[]>(
      `SELECT lastWebhookAt FROM udoraconnection WHERE id = ?`,
      [connA],
    );
    expect(stamped[0].lastWebhookAt).not.toBeNull();
  });

  it('A8 dedupe on uuid; webhook + polling racing on one order still make exactly one order', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, UA));
    const payload = {
      uuid: `uuid-dup-${id}`,
      event: 'order.paid',
      shopId: UA,
      order: { id },
    };
    const raw = JSON.stringify(payload);
    await deliver(pathA, payload, { 'X-Webhook-Signature': sign(raw) }).expect(
      200,
    );
    await deliver(pathA, payload, { 'X-Webhook-Signature': sign(raw) }).expect(
      200,
    );
    await settleInbox();
    const inbox = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelinboundevent WHERE provider = 'udora' AND eventId = ?`,
      [payload.uuid],
    );
    expect(Number(inbox[0].n)).toBe(1);
    const race = newOrderId();
    fake.orders.set(race, udoraOrder(race, UA));
    const body = JSON.stringify({
      uuid: `uuid-race-${race}`,
      event: 'order.paid',
      shopId: UA,
      order: { id: race },
    });
    const l = await linkOf(A, UA);
    await Promise.all([
      app.get(UdoraWebhooksService).receive({
        token: pathA.split('/').pop()!,
        rawBody: Buffer.from(body),
        headers: { 'x-webhook-signature': sign(body) },
        processInline: true,
      }),
      app.get(UdoraSyncService).pollLink(A.shopId, l.id),
      app.get(UdoraSyncService).pollLink(A.shopId, l.id),
    ]);
    await settleInbox();
    expect(await orderFor(id)).toHaveLength(1);
    expect(await orderFor(race)).toHaveLength(1);
  });

  // ------------------------------------------------------------ import + A1 / A2 / A5
  it('import: amounts frozen (sum of cost x count), address split, window, postcard; the order records its Udora shop', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, UH1));
    await deliver(pathH, {
      uuid: `uuid-imp-${id}`,
      event: 'order.paid',
      shopId: UH1,
      order: { id },
    }).expect(200);
    await settleInbox();
    const [o] = await orderFor(id);
    expect(o).toMatchObject({
      shopId: A.shopId,
      outletId: A.outletId,
      channel: 'udora',
      source: 'udora',
      status: 'pending',
      paymentStatus: 'paid',
      currency: 'AED',
      customerName: 'Layla Buyer',
      customerPhone: '',
      receiverMessage: 'Happy birthday!',
      customerAddress: 'Dubai Marina, Tower 3\napt 1204, floor 12',
      deliveryTimeSlot: '6:00 PM - 8:00 PM',
      linkState: 'imported',
    });
    expect(o.total).toBe('301.000000000000000000000000000000');
    expect(o.deliveryFee ?? null).toBeNull();
    const info = await db.query<RowDataPacket[]>(
      `SELECT udoraShopId FROM udoraorderinfo WHERE orderId = ?`,
      [o.id],
    );
    expect(Number(info[0].udoraShopId)).toBe(UH1);
    // The order row and list carry "Udora · <display name>".
    const detail = await request(server())
      .get(`/orders/${o.id}`)
      .set(auth(A))
      .expect(200);
    expect(asBody<{ udoraShop: unknown }>(detail).udoraShop).toEqual({
      udoraShopId: UH1,
      name: 'Marina Branch',
      // Write-back is off for this shop: accepted in Udora, not here.
      managedInUdora: true,
    });
    const list = await request(server())
      .get(`/orders?udoraShops=${UH1}&pageSize=100`)
      .set(auth(A))
      .expect(200);
    expect(
      asBody<{ data: { id: number }[] }>(list).data.some((x) => x.id === o.id),
    ).toBe(true);
    const listA = await request(server())
      .get(`/orders?udoraShops=${UA}&pageSize=100`)
      .set(auth(A))
      .expect(200);
    expect(
      asBody<{ data: { id: number }[] }>(listA).data.some((x) => x.id === o.id),
    ).toBe(false);
    await request(server())
      .get('/orders?udoraShops=abc')
      .set(auth(A))
      .expect(400);
    // The filter's sub-options, for any role that sees orders.
    const viewer = await createStaffToken(
      app,
      A.token,
      `udv${runId}`,
      'viewer',
    );
    const fs = await request(server())
      .get('/udora/filter-shops')
      .set({ Authorization: `Bearer ${viewer}` })
      .expect(200);
    expect(asBody<{ udoraShopId: number; name: string }[]>(fs)).toEqual(
      expect.arrayContaining([
        { udoraShopId: UA, name: 'Udora A' },
        { udoraShopId: UH1, name: 'Marina Branch' },
      ]),
    );
    await request(server())
      .get('/udora')
      .set({ Authorization: `Bearer ${viewer}` })
      .expect(403);
    // Items and fee stay frozen.
    await request(server())
      .patch(`/orders/${o.id}/delivery-fee`)
      .set(auth(A))
      .send({ deliveryFee: 5 })
      .expect(409);
  });

  it('A1 read-only: no acceptance in Requital, no alert, no reminder; the order follows Udora (accepted, handed over, completed); nothing is written back', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, UA));
    await paidA(id);
    const [o] = await orderFor(id);
    expect(o).toMatchObject({ status: 'pending', linkState: 'imported' });
    expect(await jobs(`udora:co:${o.channelOrderId}:new`)).toHaveLength(0);
    // The sweep's "still waiting" reminder never selects it.
    await db.execute(`UPDATE channelorder SET receivedAt = ? WHERE id = ?`, [
      new Date(Date.now() - 60 * 60_000),
      o.channelOrderId,
    ]);
    await app.get(ChannelSweepService).staleOrders();
    expect(
      await jobs(`channelorder:${o.channelOrderId}:stale-alert`),
    ).toHaveLength(0);
    // Staff cannot accept it here.
    const refused = await setStatus(A, o.id, 'confirmed').expect(409);
    expect(asBody<{ message: string }>(refused).message).toMatch(
      /managed in Udora/,
    );
    // The panel says so.
    const panel = await request(server())
      .get(`/udora/orders/${o.id}`)
      .set(auth(A))
      .expect(200);
    expect(
      asBody<{ managedInUdora: boolean; udoraShopName: string }>(panel),
    ).toMatchObject({ managedInUdora: true, udoraShopName: 'Udora A' });
    // Accepted in Udora: the poll's open-order sweep reads it, the order follows, and (A2) the phones arrive.
    fake.orders.get(id)!.status = 2;
    await poll(A, UA);
    let [now] = await orderFor(id);
    expect(now).toMatchObject({
      status: 'confirmed',
      customerPhone: '+971500001111',
      receiverName: 'Omar Receiver',
      receiverPhone: '+971500002222',
    });
    expect(now.customerId).not.toBeNull();
    fake.orders.get(id)!.status = 4;
    await poll(A, UA);
    [now] = await orderFor(id);
    expect(now.status).toBe('out_for_delivery');
    fake.orders.get(id)!.status = 3;
    await poll(A, UA);
    [now] = await orderFor(id);
    expect(now.status).toBe('delivered');
    // A2: Completed blanks the phones again in Udora; Requital keeps them.
    expect(now.customerPhone).toBe('+971500001111');
    expect(fake.writes()).toHaveLength(0);
  });

  it('A1: cancelled in Udora (FAQ statuses 6 and 9) cancels the Requital order; never moves an order backwards', async () => {
    for (const st of [6, 9]) {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, UA));
      await paidA(id);
      fake.orders.get(id)!.status = st;
      await poll(A, UA);
      const [o] = await orderFor(id);
      expect(o.status).toBe('cancelled');
      expect(o.linkState).toBe('cancelled_upstream');
    }
    // An order already delivered in Requital is not moved back by a stale "Accepted".
    const id = newOrderId();
    fake.orders.set(
      id,
      udoraOrder(id, UA, { status: 3, createdDate: nowSec() }),
    );
    await paidA(id);
    const [d] = await orderFor(id);
    expect(d.status).toBe('delivered');
    fake.orders.get(id)!.status = 2;
    const l = await linkOf(A, UA);
    await app
      .get(UdoraWebhooksService)
      .refreshFromUdora(
        (await app.get(UdoraConnectionsService).linkContext(A.shopId, UA))!,
        id,
      );
    expect((await orderFor(id))[0].status).toBe('delivered');
    // ... and the stored Udora status stays Completed (a stale read never moves it back).
    const st = await db.query<RowDataPacket[]>(
      `SELECT udoraStatus FROM udoraorderinfo WHERE udoraOrderId = ? AND shopId = ?`,
      [id, A.shopId],
    );
    expect(st[0].udoraStatus).toBe(3);
    expect(l.writeBackEnabled).toBe(false);
    expect(fake.writes()).toHaveLength(0);
  });

  it('A3 first sync: a finished order from before the link is history and never imported; open orders always are; history never alerts', async () => {
    const old = nowSec() - 3 * 86_400;
    const done = newOrderId();
    fake.orders.set(
      done,
      udoraOrder(done, UA, { status: 3, createdDate: old }),
    );
    await paidA(done);
    expect(await orderFor(done)).toHaveLength(0);
    const open = newOrderId();
    fake.orders.set(
      open,
      udoraOrder(open, UA, { status: 2, createdDate: old }),
    );
    await paidA(open);
    expect((await orderFor(open))[0].status).toBe('confirmed');
    // With write-back ON, a New order from two hours ago waits for acceptance but sends no alert; a fresh one does.
    await writeBack(A, UA, true);
    try {
      const stale = newOrderId();
      fake.orders.set(
        stale,
        udoraOrder(stale, UA, { createdDate: nowSec() - 2 * 3600 }),
      );
      await paidA(stale);
      const [s] = await orderFor(stale);
      expect(s.linkState).toBe('pending_acceptance');
      expect(await jobs(`udora:co:${s.channelOrderId}:new`)).toHaveLength(0);
      const fresh = newOrderId();
      fake.orders.set(fresh, udoraOrder(fresh, UA));
      await paidA(fresh);
      const [f] = await orderFor(fresh);
      const alert = await jobs(`udora:co:${f.channelOrderId}:new`);
      expect(alert).toHaveLength(1);
      expect(JSON.stringify(alert[0].payload)).toContain(
        `New Udora order ${fresh} (Udora A)`,
      );
      // Back to read-only: the waiting links stop waiting.
      await writeBack(A, UA, false);
      expect((await orderFor(fresh))[0].linkState).toBe('imported');
    } finally {
      await writeBack(A, UA, false);
    }
  });

  it('A5: an order in another currency than the shop is parked (never converted); mixed line currencies are refused', async () => {
    const usd = newOrderId();
    const o = udoraOrder(usd, UA);
    (o.products as { currencyCode: string }[]).forEach(
      (p) => (p.currencyCode = 'USD'),
    );
    fake.orders.set(usd, o);
    await paidA(usd);
    expect(await orderFor(usd)).toHaveLength(0);
    const dead = await db.query<RowDataPacket[]>(
      `SELECT status, lastError FROM channelinboundevent WHERE provider = 'udora' AND externalOrderId IS NULL AND payload->>'$.orderId' = ?`,
      [String(usd)],
    );
    expect(dead[0]).toMatchObject({ status: 'dead' });
    expect(String(dead[0].lastError)).toMatch(/USD.*AED.*not converted/);
    expect((await linkOf(A, UA)).lastError).toMatch(
      new RegExp(`Udora order ${usd} is in USD`),
    );
    const mixed = newOrderId();
    const m = udoraOrder(mixed, UA);
    (m.products as { currencyCode: string }[])[1].currencyCode = 'USD';
    fake.orders.set(mixed, m);
    await paidA(mixed);
    expect(await orderFor(mixed)).toHaveLength(0);
  });

  // ------------------------------------------------------------ A6 write-back
  it('A6 write-back ON: accept, then the phones are read again; courierLeft and finish in order; each once', async () => {
    await writeBack(A, UA, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, UA));
      await paidA(id);
      const [o] = await orderFor(id);
      const detail = await request(server())
        .get(`/orders/${o.id}`)
        .set(auth(A))
        .expect(200);
      expect(
        asBody<{ udoraShop: { managedInUdora: boolean } }>(detail).udoraShop
          .managedInUdora,
      ).toBe(false);
      const before = fake.calls.length;
      await setStatus(A, o.id, 'confirmed').expect(200);
      await app.get(UdoraWritebackService).runDue();
      expect(fake.orders.get(id)!.status).toBe(2);
      const accept = fake.writes().filter((c) => c.path.endsWith('/accept'));
      expect(accept.map((c) => c.body)).toContainEqual({ orderId: id });
      // A2: the accept is followed by a view; the phones now visible are filled in.
      await app.get(UdoraWritebackService).runDue();
      const views = fake.calls
        .slice(before)
        .filter((c) => c.path.endsWith('/orders/view'));
      expect(views.length).toBeGreaterThanOrEqual(1);
      await setStatus(A, o.id, 'preparing').expect(200);
      await setStatus(A, o.id, 'out_for_delivery').expect(200);
      await app.get(UdoraWritebackService).runDue();
      await setStatus(A, o.id, 'delivered').expect(200);
      await app.get(UdoraWritebackService).runDue();
      const mine = fake
        .writes()
        .filter((c) => (c.body as { orderId?: number } | null)?.orderId === id)
        .map((c) => c.path.split('/').pop());
      expect(mine).toEqual(['accept', 'courierLeft', 'finish']);
    } finally {
      await writeBack(A, UA, false);
    }
  });

  it('A6 gate: a step Udora already has is synced without a call; one it cannot take fails without a call; refuse carries reason, text for 6, comment', async () => {
    await writeBack(A, UA, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, UA));
      await paidA(id);
      const [o] = await orderFor(id);
      // Udora already says Accepted (the merchant pressed it in Udora).
      await db.execute(
        `UPDATE udoraorderinfo SET udoraStatus = 2 WHERE orderId = ?`,
        [o.id],
      );
      const writesBefore = fake.writes().length;
      await setStatus(A, o.id, 'confirmed').expect(200);
      await app.get(UdoraWritebackService).runDue();
      expect(fake.writes().length).toBe(writesBefore);
      const wb = await db.query<RowDataPacket[]>(
        `SELECT status, lastError FROM udorawriteback WHERE orderId = ? AND kind = 'accept'`,
        [o.id],
      );
      expect(wb[0]).toMatchObject({
        status: 'synced',
        lastError: 'already Accepted on Udora',
      });
      // Handed over on Udora already: a refusal cannot be sent.
      await db.execute(
        `UPDATE udoraorderinfo SET udoraStatus = 4 WHERE orderId = ?`,
        [o.id],
      );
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
        .send({
          udoraRefuseReason: 6,
          udoraRefuseText: 'Shop closed',
          udoraCommentClient: 'Sorry',
        })
        .expect(201);
      await app.get(UdoraWritebackService).runDue();
      expect(fake.writes().length).toBe(writesBefore);
      const rf = await db.query<RowDataPacket[]>(
        `SELECT status, lastError FROM udorawriteback WHERE orderId = ? AND kind = 'refuse'`,
        [o.id],
      );
      expect(rf[0].status).toBe('failed');
      expect(String(rf[0].lastError)).toMatch(
        /cancel it in your Udora account/,
      );
      // A New order: the refusal goes with its reason.
      const id2 = newOrderId();
      fake.orders.set(id2, udoraOrder(id2, UA));
      await paidA(id2);
      const [o2] = await orderFor(id2);
      await request(server())
        .post(`/orders/${o2.id}/cancel`)
        .set(auth(A))
        .send({
          udoraRefuseReason: 6,
          udoraRefuseText: 'Shop closed',
          udoraCommentClient: 'Sorry',
        })
        .expect(201);
      await app.get(UdoraWritebackService).runDue();
      const refuse = fake
        .writes()
        .filter((c) => c.path.endsWith('/refuse'))
        .pop();
      expect(refuse?.body).toEqual({
        orderId: id2,
        reason: 6,
        reasonText: 'Shop closed',
        commentClient: 'Sorry',
      });
    } finally {
      await writeBack(A, UA, false);
    }
  });

  it('A6: read-only is structural: staff steps and photos queue nothing and call nothing', async () => {
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, UA, { status: 2 }));
    await paidA(id);
    const [o] = await orderFor(id);
    const before = fake.writes().length;
    await setStatus(A, o.id, 'preparing').expect(200);
    await setStatus(A, o.id, 'out_for_delivery').expect(200);
    await request(server())
      .post(`/udora/orders/${o.id}/photo`)
      .set(auth(A))
      .field('type', 'before')
      .attach('photo', PNG, 'p.png')
      .expect(409);
    await app.get(UdoraWritebackService).runDue();
    expect(fake.writes().length).toBe(before);
    const queued = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM udorawriteback WHERE orderId = ?`,
      [o.id],
    );
    expect(Number(queued[0].n)).toBe(0);
  });

  it('photos (write-back ON): JPEG/PNG only, multipart with type and shopId', async () => {
    await writeBack(A, UA, true);
    try {
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, UA, { status: 2 }));
      await paidA(id);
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
        .attach('photo', PNG, 'p.png')
        .expect(201);
      await app.get(UdoraWritebackService).runDue();
      const up = fake
        .writes()
        .find(
          (c) =>
            c.path.endsWith('/uploadPhoto') && c.form?.orderId === String(id),
        );
      expect(up?.form).toMatchObject({
        orderId: String(id),
        shopId: String(UA),
        type: '0',
      });
    } finally {
      await writeBack(A, UA, false);
    }
  });

  // ------------------------------------------------------------ A7 safety
  it('A7: one 401 stops EVERY call for that token (polls, webhooks, write-backs) and alerts once a day; Test connection after a fix resumes and replays', async () => {
    const callsA = () => fake.authed(TOKEN_A).length;
    fake.rejectTokens.add(TOKEN_A);
    try {
      await poll(A, UA);
      const conn = await db.query<RowDataPacket[]>(
        `SELECT credentialStatus FROM udoraconnection WHERE id = ?`,
        [connA],
      );
      expect(conn[0].credentialStatus).toBe('rejected');
      const n = callsA();
      // Nothing more is sent: a poll, a webhook, a write-back.
      await poll(A, UA);
      const id = newOrderId();
      fake.orders.set(id, udoraOrder(id, UA));
      await paidA(id);
      await app.get(UdoraWritebackService).runDue();
      expect(callsA()).toBe(n);
      expect(await orderFor(id)).toHaveLength(0);
      // The other connection of the same shop is unaffected.
      expect(
        (await view(A)).connections.find((c) => c.id === connH)
          ?.credentialStatus,
      ).toBeNull();
      // One alert, not one per call.
      const alerts = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM job WHERE idempotencyKey LIKE ?`,
        [`udora:conn:${connA}:credentials-rejected:%`],
      );
      expect(Number(alerts[0].n)).toBe(1);
      await app
        .get(UdoraConnectionsService)
        .markRejected(connA, { alert: true });
      const again = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM job WHERE idempotencyKey LIKE ?`,
        [`udora:conn:${connA}:credentials-rejected:%`],
      );
      expect(Number(again[0].n)).toBe(1);
      // Test connection is the one call allowed while rejected.
      const t1 = await request(server())
        .post(`/udora/connections/${connA}/test`)
        .set(auth(A))
        .expect(200);
      expect(asBody<{ ok: boolean }>(t1).ok).toBe(false);
      fake.rejectTokens.delete(TOKEN_A);
      const t2 = await request(server())
        .post(`/udora/connections/${connA}/test`)
        .set(auth(A))
        .expect(200);
      expect(asBody<{ ok: boolean }>(t2).ok).toBe(true);
      // The delivery that waited is put back in the queue and imports.
      const waiting = await db.query<RowDataPacket[]>(
        `SELECT id FROM channelinboundevent WHERE provider = 'udora' AND payload->>'$.orderId' = ?`,
        [String(id)],
      );
      for (const w of waiting) {
        await db.execute(
          `UPDATE channelinboundevent SET nextAttemptAt = ? WHERE id = ?`,
          [new Date(0), w.id],
        );
        await app
          .get(ChannelIngestionService)
          .processInboxEvent(w.id as number);
      }
      expect(await orderFor(id)).toHaveLength(1);
    } finally {
      fake.rejectTokens.delete(TOKEN_A);
    }
  });

  it('A7: a 429 makes the whole token wait Retry-After; nothing is sent until then', async () => {
    fake.throttleNext = 1;
    const l = await linkOf(A, UA);
    await db.execute(
      `UPDATE udoraorderinfo SET lastCheckedAt = NULL WHERE shopId = ?`,
      [A.shopId],
    );
    const r = await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    expect(r.message).toMatch(/Udora rate limit, retrying at \d{2}:\d{2} UTC/);
    const c = await db.query<RowDataPacket[]>(
      `SELECT throttledUntil FROM udoraconnection WHERE id = ?`,
      [connA],
    );
    const until = new Date(c[0].throttledUntil as Date).getTime();
    expect(until - Date.now()).toBeGreaterThan(30_000);
    expect(until - Date.now()).toBeLessThanOrEqual(42_500);
    const n = fake.authed(TOKEN_A).length;
    await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    expect(fake.authed(TOKEN_A).length).toBe(n);
    await db.execute(
      `UPDATE udoraconnection SET throttledUntil = NULL WHERE id = ?`,
      [connA],
    );
  });

  // ------------------------------------------------- poll diagnostics
  const linkRow = async (id: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT lastSyncAt, lastAttemptAt, lastError, lastOutcome, lastHttpStatus, lastCallPath, lastErrorDetail, pollFailures
           FROM udorashoplink WHERE id = ?`,
        [id],
      )
    )[0];

  it('a day with no orders answered 404 is "no orders": the poll succeeds and says so', async () => {
    const l = await linkOf(A, UA);
    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    fake.listOverride = (day) =>
      day === tomorrow
        ? { status: 404, payload: { message: 'Orders not found' } }
        : null;
    try {
      const r = await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
      expect(r.message).toMatch(/^Checked Udora/);
      const row = await linkRow(l.id);
      expect(row.lastSyncAt).not.toBeNull();
      // Only a parked-order note (an earlier test parked a USD order) may stay.
      expect(row.lastError ?? 'Udora order').toMatch(/^Udora order /);
      expect(row.lastOutcome).toBe('ok_not_found');
      expect(row.lastHttpStatus).toBe(404);
      expect(row.lastCallPath).toBe('orders/list');
      expect(row.lastErrorDetail).toBe('Orders not found');
      expect(row.pollFailures).toBe(0);
    } finally {
      fake.listOverride = null;
    }
  });

  it("a good poll clears the connection's stale problem line, and the card gets the connection's last sync", async () => {
    const l = await linkOf(A, UA);
    const conn = (await view(A)).connections.find((c) => c.links.some((x) => x.id === l.id))!;
    // The legacy row's message, copied onto the connection by the multi-shop migration.
    await db.execute(`UPDATE udoraconnection SET lastError = 'Could not reach Udora' WHERE id = ?`, [conn.id]);
    expect((await view(A)).connections.find((c) => c.id === conn.id)!.lastError).toBe('Could not reach Udora');

    // A failed poll leaves it (nothing has proven the connection works yet).
    fake.listOverride = () => ({ status: 400, payload: { message: 'Validation error' } });
    try {
      await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    } finally {
      fake.listOverride = null;
    }
    expect((await view(A)).connections.find((c) => c.id === conn.id)!.lastError).toBe('Could not reach Udora');

    const r = await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    expect(r.message).toMatch(/^Checked Udora/);
    const after = (await view(A)).connections.find((c) => c.id === conn.id)!;
    expect(after.lastError).toBeNull();
    expect(after.lastSyncAt).not.toBeNull();
    const linkAfter = after.links.find((x) => x.id === l.id)!;
    expect(new Date(after.lastSyncAt!).getTime()).toBe(new Date(linkAfter.lastSyncAt!).getTime());
  });

  it("a refused request shows Udora's own reason and field errors, never a token", async () => {
    const l = await linkOf(A, UA);
    fake.listOverride = () => ({
      status: 400,
      payload: {
        message: 'Validation failed',
        fields: [{ path: 'createdDate', messages: ['Invalid date'] }],
      },
    });
    try {
      const r = await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
      const expected =
        'Udora refused the request (400, orders/list): Validation failed (createdDate: Invalid date)';
      expect(r.message).toBe(`${expected}.`);
      const row = await linkRow(l.id);
      expect(row.lastError).toBe(expected);
      expect(row.lastOutcome).toBe('http_error');
      expect(row.lastHttpStatus).toBe(400);
      expect(row.lastCallPath).toBe('orders/list');
      expect(row.lastAttemptAt).not.toBeNull();
      expect(JSON.stringify(row)).not.toContain(TOKEN_A);
      const view = await request(app.getHttpServer())
        .get('/udora')
        .set('Authorization', `Bearer ${A.token}`)
        .expect(200);
      const shown = (view.body as ViewBody).connections
        .flatMap((c) => c.links)
        .find((x) => x.id === l.id);
      expect(shown?.lastError).toBe(expected);
      expect(shown?.lastAttemptAt).toBeTruthy();
    } finally {
      fake.listOverride = null;
    }
  });

  it('a network failure is named by its class', async () => {
    const l = await linkOf(A, UA);
    fake.networkFailNext = 1;
    const r = await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    expect(r.message).toBe('Network error reaching Udora: ENOTFOUND.');
    const row = await linkRow(l.id);
    expect(row.lastOutcome).toBe('network_error');
    expect(row.lastErrorDetail).toBe('ENOTFOUND');
    expect(row.lastHttpStatus).toBeNull();
    // A good poll clears it.
    await app.get(UdoraSyncService).pollLink(A.shopId, l.id);
    expect((await linkRow(l.id)).lastError).toBeNull();
  });

  // ------------------------------------------------------------ C preview
  it('C Preview: read-only calls only, nothing written but the access log, phones masked, one per minute, admins only', async () => {
    const id = newOrderId();
    fake.orders.set(
      id,
      udoraOrder(id, UA, { status: 2, createdDate: nowSec() - 3600 }),
    );
    const counts = async () => {
      const r = await db.query<RowDataPacket[]>(
        `SELECT (SELECT COUNT(*) FROM \`order\` WHERE shopId = ?) AS o, (SELECT COUNT(*) FROM channelorder WHERE shopId = ?) AS co,
                (SELECT COUNT(*) FROM udoraorderinfo WHERE shopId = ?) AS ui, (SELECT COUNT(*) FROM channelinboundevent WHERE shopId = ?) AS ib,
                (SELECT COUNT(*) FROM job WHERE shopId = ?) AS j, (SELECT COUNT(*) FROM udorawriteback WHERE shopId = ?) AS wb,
                (SELECT COUNT(*) FROM customer WHERE shopId = ?) AS cu, (SELECT MAX(updatedAt) FROM udorashoplink WHERE shopId = ?) AS lu,
                (SELECT MAX(updatedAt) FROM udoraconnection WHERE shopId = ?) AS cn`,
        Array(9).fill(A.shopId),
      );
      return JSON.stringify(r[0]);
    };
    app.get(UdoraConnectionsService).limiter.reset();
    const before = await counts();
    const callsBefore = fake.calls.length;
    const logBefore = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM customerdataaccess WHERE shopId = ? AND resourceType = 'udora_preview'`,
      [A.shopId],
    );
    const l = await linkOf(A, UA);
    const p = await request(server())
      .post(`/udora/links/${l.id}/preview`)
      .set(auth(A))
      .expect(200);
    const out = asBody<{
      orders: {
        id: number;
        createdUnit: string;
        total: string;
        items: { cost: string; count: number; currency: string }[];
        customerPhone: string | null;
        addressLines: string[];
        postcard: boolean;
        deliverySlot: string | null;
        outcome: string;
      }[];
      timestampUnits: string[];
      callsMade: number;
    }>(p);
    expect(await counts()).toBe(before);
    const made = fake.calls.slice(callsBefore);
    expect(made.length).toBe(out.callsMade);
    expect(
      made.every((c) =>
        [
          '/apiseller/shops',
          '/apiseller/orders/list',
          '/apiseller/orders/view',
        ].includes(c.path),
      ),
    ).toBe(true);
    expect(
      made.filter((c) => c.path.endsWith('/orders/view')).length,
    ).toBeLessThanOrEqual(3);
    expect(made.filter((c) => c.path.endsWith('/orders/list')).length).toBe(7);
    const mine = out.orders.find((x) => x.id === id);
    expect(mine).toMatchObject({
      createdUnit: 'seconds',
      total: '301.00',
      customerPhone: '•••• 111',
      postcard: true,
      deliverySlot: '6:00 PM - 8:00 PM',
      outcome: 'would_import',
    });
    expect(mine?.addressLines).toEqual([
      'Dubai Marina, Tower 3',
      'apt 1204, floor 12',
    ]);
    expect(mine?.items[0]).toMatchObject({
      cost: '150.50',
      count: 2,
      currency: 'AED',
    });
    expect(JSON.stringify(out)).not.toContain('500001111');
    expect(out.timestampUnits).toEqual(['seconds']);
    const logAfter = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM customerdataaccess WHERE shopId = ? AND resourceType = 'udora_preview'`,
      [A.shopId],
    );
    expect(Number(logAfter[0].n)).toBe(Number(logBefore[0].n) + 1);
    // Once a minute per linked shop.
    await request(server())
      .post(`/udora/links/${l.id}/preview`)
      .set(auth(A))
      .expect(429);
    // Admins only (staff), platform admins on their own route.
    const om = await createStaffToken(
      app,
      A.token,
      `udo${runId}`,
      'order_manager',
    );
    await request(server())
      .post(`/udora/links/${l.id}/preview`)
      .set({ Authorization: `Bearer ${om}` })
      .expect(403);
    const h1 = await linkOf(A, UH1);
    // No platform session: the platform CSRF refuses the POST, the guard 404s a GET.
    await request(server())
      .post(`/platform-admin/shops/${A.shopId}/udora/links/${h1.id}/preview`)
      .expect(403);
    await request(server())
      .get(`/platform-admin/shops/${A.shopId}/udora`)
      .expect(404);
    // A merchant token is not a platform session either.
    await request(server())
      .get(`/platform-admin/shops/${A.shopId}/udora`)
      .set(auth(A))
      .expect(404);
    const pl = await request(server())
      .get(`/platform-admin/shops/${A.shopId}/udora`)
      .set('Cookie', platformCookie)
      .expect(200);
    expect(JSON.stringify(pl.body)).not.toContain(TOKEN_A);
    const pa = await request(server())
      .post(`/platform-admin/shops/${A.shopId}/udora/links/${h1.id}/preview`)
      .set('Cookie', platformCookie)
      .set('X-CSRF-Token', platformCsrf)
      .expect(200);
    expect(asBody<{ udoraShop: { id: number } }>(pa).udoraShop.id).toBe(UH1);
    const paLog = await db.query<RowDataPacket[]>(
      `SELECT actorType, resourceId FROM customerdataaccess WHERE shopId = ? AND resourceType = 'udora_preview' ORDER BY id DESC LIMIT 1`,
      [A.shopId],
    );
    expect(paLog[0]).toMatchObject({
      actorType: 'platform_admin',
      resourceId: h1.id,
    });
    // Another shop's link is a 404 on the platform route too.
    await request(server())
      .post(`/platform-admin/shops/${B.shopId}/udora/links/${h1.id}/preview`)
      .set('Cookie', platformCookie)
      .set('X-CSRF-Token', platformCsrf)
      .expect(404);
  });

  // ------------------------------------------------------------ disconnect
  it('disconnect forgets the token, unlinks its shops and the URL becomes a 404; the other connection keeps working', async () => {
    await request(server())
      .post(`/udora/connections/${connH}/disconnect`)
      .set(auth(A))
      .expect(200);
    await deliver(pathH, { uuid: `uuid-disc-${runId}`, event: 'test' }).expect(
      404,
    );
    const row = await db.query<RowDataPacket[]>(
      `SELECT status, credentialsEnc, webhookTokenHash FROM udoraconnection WHERE id = ?`,
      [connH],
    );
    expect(row[0]).toMatchObject({
      status: 'disconnected',
      credentialsEnc: null,
      webhookTokenHash: null,
    });
    const v = await view(A);
    expect(v.connections.map((c) => c.id)).toEqual([connA]);
    const test = { uuid: `uuid-still-${runId}`, event: 'test' };
    await deliver(pathA, test, {
      'X-Webhook-Signature': sign(JSON.stringify(test)),
    }).expect(200);
    // UH1 is free again: another Requital shop may link it.
    const r = await request(server())
      .get(`/udora/connections/${connA}/shops`)
      .set(auth(A))
      .expect(200);
    expect(asBody<Choice[]>(r)).toHaveLength(1);
  });

  // ------------------------------------------------------------ migration
  it('migration: the old single connection becomes the first connection, same token and SAME webhook URL, no re-entry; read-only leftovers are fixed', async () => {
    await flag(M, true);
    // The previous release's rows, written as it wrote them.
    const now = new Date();
    const legacyUrlToken = newWebhookToken();
    const cc = await db.execute(
      `INSERT INTO channelconnection (shopId, outletId, provider, externalLocationId, credentials, webhookSecret, enabled, locationVerifiedAt, updatedAt)
       VALUES (?, ?, 'udora', ?, ?, NULL, 1, ?, ?)`,
      [
        M.shopId,
        M.outletId,
        String(UM),
        encrypt(JSON.stringify({ apiToken: TOKEN_M })),
        now,
        now,
      ],
    );
    const store = await db.execute(
      `INSERT INTO udorastore (shopId, connectionId, status, udoraShopId, udoraShopName, currency, webhookTokenHash, webhookTokenEnc,
         writeBackEnabled, connectedAt, nextPollAt, updatedAt)
       VALUES (?, ?, 'connected', ?, 'Legacy Shop', 'AED', ?, ?, 0, ?, ?, ?)`,
      [
        M.shopId,
        cc.insertId,
        UM,
        webhookTokenHash(legacyUrlToken),
        encrypt(legacyUrlToken),
        now,
        now,
        now,
      ],
    );
    const co = await db.execute(
      `INSERT INTO channelorder (shopId, connectionId, outletId, provider, externalOrderId, displayId, state, externalStatus, currency, payloadHash, receivedAt, updatedAt)
       VALUES (?, ?, ?, 'udora', ?, ?, 'pending_acceptance', 'New', 'AED', ?, ?, ?)`,
      [
        M.shopId,
        cc.insertId,
        M.outletId,
        `L${runId}`,
        `L${runId}`,
        'x'.repeat(64),
        now,
        now,
      ],
    );
    await db.execute(
      `INSERT INTO job (shopId, type, payload, idempotencyKey, status, updatedAt) VALUES (?, 'send_merchant_whatsapp_alert', ?, ?, 'pending', ?)`,
      [
        M.shopId,
        JSON.stringify({ to: null, body: 'x' }),
        `udora:co:${co.insertId}:new`,
        now,
      ],
    );
    // Re-run the data statements of the migration (each is idempotent).
    const sql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261216100000_udora_multishop/migration.sql',
      ),
      'utf8',
    )
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter((s) =>
        /^(INSERT INTO `udoraconnection`|INSERT INTO `udorashoplink`|UPDATE `channelorder`|UPDATE `job`)/.test(
          s,
        ),
      );
    expect(statements).toHaveLength(4);
    for (const s of statements) await db.execute(s);
    const conns = await db.query<RowDataPacket[]>(
      `SELECT * FROM udoraconnection WHERE legacyStoreId = ?`,
      [store.insertId],
    );
    expect(conns).toHaveLength(1);
    expect(conns[0]).toMatchObject({
      shopId: M.shopId,
      channelConnectionId: cc.insertId,
      status: 'active',
      webhookTokenHash: webhookTokenHash(legacyUrlToken),
    });
    const v = await view(M);
    expect(v.connections).toHaveLength(1);
    expect(v.connections[0].webhookPath).toBe(
      `/udora/webhook/${legacyUrlToken}`,
    );
    expect(v.connections[0].links).toEqual([
      expect.objectContaining({
        udoraShopId: UM,
        name: 'Legacy Shop',
        outletId: M.outletId,
        writeBackEnabled: false,
      }),
    ]);
    expect(
      (
        await db.query<RowDataPacket[]>(
          `SELECT state FROM channelorder WHERE id = ?`,
          [co.insertId],
        )
      )[0].state,
    ).toBe('imported');
    expect((await jobs(`udora:co:${co.insertId}:new`))[0].status).toBe(
      'dismissed',
    );
    // The SAME URL works and the stored token is used as is.
    const id = newOrderId();
    fake.orders.set(id, udoraOrder(id, UM));
    await deliver(`/udora/webhook/${legacyUrlToken}`, {
      uuid: `uuid-mig-${id}`,
      event: 'order.paid',
      shopId: UM,
      order: { id },
    }).expect(200);
    await settleInbox();
    const [o] = await orderFor(id);
    expect(o).toMatchObject({
      shopId: M.shopId,
      outletId: M.outletId,
      linkState: 'imported',
    });
    expect(fake.authed(TOKEN_M).length).toBeGreaterThan(0);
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
