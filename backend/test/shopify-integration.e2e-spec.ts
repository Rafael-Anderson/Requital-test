import 'dotenv/config';
import { createHash, createHmac } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import type { OrderRow } from '../src/db/types';
import { DatabaseService } from '../src/database/database.service';
import { ShopifyHttp, type FetchLike } from '../src/shopify/shopify-http';
import { ShopifyWritebackService, WRITEBACK_MAX_ATTEMPTS } from '../src/shopify/shopify-writeback.service';
import { ShopifyBackfillService } from '../src/shopify/shopify-backfill.service';
import { ShopifyStoreService } from '../src/shopify/shopify-store.service';
import { decrypt } from '../src/common/crypto';
import { verifySignupEmail } from './helpers/verify-signup-email';

jest.setTimeout(180000);

// Shopify integration, end to end against the real AppModule and DB. EVERY
// Shopify HTTP call goes to the in-process fake below (ShopifyHttp refuses to
// send anything under NODE_ENV=test without one): no test ever reaches a store.
const SECRET = 'test-shopify-app-secret';
const API_KEY = 'test-shopify-api-key';

interface Call { url: string; body: Record<string, unknown>; token?: string }

class FakeShopify {
  calls: Call[] = [];
  tokenSeq = 0;
  graphqlStatus = 200;
  failNext: { match: RegExp; status: number; times: number } | null = null;
  backfillPages: unknown[][] = [];
  lowCost = false;
  fulfillmentOrders: { id: string; status: string; supportedActions: { action: string }[] }[] = [
    { id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN', supportedActions: [{ action: 'CREATE_FULFILLMENT' }] },
  ];
  refreshRefused = false;
  exchangeRefused = false;
  domains: string[] = [];
  // Access tokens Shopify no longer accepts (expired before our stored expiry).
  rejectTokens = new Set<string>();
  // Shopify rotates the refresh token: a used one is refused, like the real API.
  usedRefreshTokens = new Set<string>();
  strictRotation = false;
  // Protected customer data not approved: customer fields withheld (ACCESS_DENIED).
  denyCustomerData = false;
  // Slows the refresh answer so two refreshes can overlap.
  refreshDelayMs = 0;

  fetch: FetchLike = (url, init) => {
    const wait = url.endsWith('/admin/oauth/access_token') && this.refreshDelayMs > 0 ? this.refreshDelayMs : 0;
    return new Promise((r) => setTimeout(() => r(this.answer(url, init)), wait));
  };

  private answer(url: string, init: { body?: string; headers?: Record<string, string> }) {
    const body: Record<string, unknown> = !init.body
      ? {}
      : init.body.trim().startsWith('{')
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : Object.fromEntries(new URLSearchParams(init.body));
    const token = init.headers?.['X-Shopify-Access-Token'];
    this.calls.push({ url, body, token });
    const res = (status: number, j: unknown) => ({
      status,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify(j)),
    });
    if (this.failNext && this.failNext.match.test(`${url} ${init.body ?? ''}`) && this.failNext.times > 0) {
      this.failNext.times -= 1;
      return res(this.failNext.status, { errors: 'boom' });
    }
    if (url.endsWith('/admin/oauth/access_token')) {
      if (body.grant_type === 'refresh_token' && this.refreshRefused) return res(400, { error: 'invalid_request' });
      if (body.grant_type === 'refresh_token' && this.strictRotation) {
        const rt = String(body.refresh_token);
        if (this.usedRefreshTokens.has(rt)) return res(400, { error: 'invalid_grant' });
        this.usedRefreshTokens.add(rt);
      }
      if (String(body.grant_type).includes('token-exchange') && this.exchangeRefused) return res(400, { error: 'invalid_subject_token' });
      this.tokenSeq += 1;
      return res(200, {
        access_token: `shpat_access_${this.tokenSeq}`,
        scope: 'write_orders,write_merchant_managed_fulfillment_orders',
        expires_in: 3600,
        refresh_token: `shprt_refresh_${this.tokenSeq}`,
        refresh_token_expires_in: 7776000,
      });
    }
    if (this.graphqlStatus !== 200) return res(this.graphqlStatus, {});
    if (token && this.rejectTokens.has(token)) return res(401, { errors: '[API] Invalid API key or access token' });
    const q = typeof body.query === 'string' ? body.query : '';
    const cost = { requestedQueryCost: 50, actualQueryCost: 20, throttleStatus: { currentlyAvailable: this.lowCost ? 60 : 1900, restoreRate: 100 } };
    if (q.includes('denyEverything')) {
      return res(200, { data: null, errors: [{ message: 'Access denied for shop field.', extensions: { code: 'ACCESS_DENIED' } }] });
    }
    if (q.includes('shop { name }')) return res(200, { data: { shop: { name: 'Fake Florist' } }, extensions: { cost } });
    if (q.includes('webhookSubscriptionCreate')) return res(200, { data: { webhookSubscriptionCreate: { webhookSubscription: { id: 'w' }, userErrors: [] } } });
    if (q.includes('query Backfill')) {
      // Pages are served only to this spec's own stores: e2e specs share one DB
      // (and run in parallel in CI), so a global tick may reach another spec's store.
      if (!this.domains.some((d) => url.startsWith(`https://${d}/`))) {
        return res(200, { data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } }, extensions: { cost } });
      }
      const page = this.backfillPages.shift() ?? [];
      if (this.denyCustomerData) {
        const nodes = page.map((n) => ({ ...(n as Record<string, unknown>), customer: null, shippingAddress: null, email: null, phone: null }));
        return res(200, {
          data: { orders: { pageInfo: { hasNextPage: this.backfillPages.length > 0, endCursor: `cursor-${this.backfillPages.length}` }, nodes } },
          errors: nodes.map((_, i) => ({
            message: 'This app is not approved to access the Customer object.',
            path: ['orders', 'nodes', i, 'customer'],
            extensions: { code: 'ACCESS_DENIED' },
          })),
          extensions: { cost },
        });
      }
      return res(200, {
        data: { orders: { pageInfo: { hasNextPage: this.backfillPages.length > 0, endCursor: `cursor-${this.backfillPages.length}` }, nodes: page } },
        extensions: { cost },
      });
    }
    if (q.includes('fulfillmentOrders')) {
      return res(200, { data: { order: { id: (body.variables as Record<string, unknown>).id, fulfillmentOrders: { nodes: this.fulfillmentOrders } } } });
    }
    if (q.includes('fulfillmentCreate')) return res(200, { data: { fulfillmentCreate: { fulfillment: { id: 'f1' }, userErrors: [] } } });
    if (q.includes('orderCancel')) return res(200, { data: { orderCancel: { job: { id: 'j', done: false }, orderCancelUserErrors: [] } } });
    return res(200, { data: {} });
  };

  graphqlCalls(fragment: string) {
    return this.calls.filter((c) => typeof c.body.query === 'string' && c.body.query.includes(fragment));
  }
}

function sign(raw: string, secret = SECRET) {
  return createHmac('sha256', secret).update(raw).digest('base64');
}

// An App Bridge ID token for `domain`, signed the way Shopify signs it (HS256
// with the app's client secret). Overrides make it invalid in one way at a time.
function idToken(domain: string, over: Record<string, unknown> = {}, secret = SECRET) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64({
    iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: API_KEY, sub: '42',
    exp: now + 60, nbf: now - 1, iat: now - 1, jti: `j-${Math.random()}`, sid: 'sid-1', ...over,
  });
  return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}
const bearer = (domain: string, over: Record<string, unknown> = {}, secret = SECRET) => `Bearer ${idToken(domain, over, secret)}`;

function queryHmac(params: Record<string, string>, secret = SECRET) {
  const msg = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return createHmac('sha256', secret).update(msg).digest('hex');
}

function restOrder(over: Partial<Record<string, unknown>> & { id: number }): Record<string, unknown> {
  return {
    admin_graphql_api_id: `gid://shopify/Order/${over.id}`,
    name: `#${1000 + (over.id % 1000)}`,
    currency: 'AED',
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
    cancelled_at: null,
    financial_status: 'paid',
    fulfillment_status: null,
    payment_gateway_names: ['shopify_payments'],
    note: 'Ring the bell',
    note_attributes: [{ name: 'Gift wrap', value: 'Yes' }],
    email: 'buyer@example.com',
    phone: null,
    customer: { id: 7000 + over.id, first_name: 'Layla', last_name: 'Buyer', email: 'buyer@example.com', phone: '+971500001111' },
    shipping_address: { first_name: 'Layla', last_name: 'Buyer', address1: 'Villa 9', city: 'Dubai', country: 'United Arab Emirates', phone: '+971500001111' },
    line_items: [
      { id: 1, title: 'Red Roses', variant_title: 'Large', sku: 'RR-L', quantity: 2, price: '45.50', total_discount: '0.00', tax_lines: [{ price: '4.33' }], product_id: 11, variant_id: 111 },
      { id: 2, title: 'Card', variant_title: null, sku: null, quantity: 1, price: '10.00', total_discount: '1.00', tax_lines: [], product_id: 12, variant_id: 121 },
    ],
    subtotal_price: '101.00',
    total_shipping_price_set: { shop_money: { amount: '25.00', currency_code: 'AED' } },
    total_tax: '4.33',
    total_discounts: '1.00',
    total_price: '125.00',
    ...over,
  };
}

describe('Shopify integration (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const fake = new FakeShopify();
  const runId = Date.now();
  const saved: Record<string, string | undefined> = {};

  interface Shop { slug: string; shopId: number; token: string; outletId: number; productId: number; domain: string }
  let A: Shop;
  let B: Shop;

  const server = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });

  beforeAll(async () => {
    for (const k of ['SHOPIFY_API_KEY', 'SHOPIFY_API_SECRET', 'SHOPIFY_APP_URL', 'SHOPIFY_SCOPES']) saved[k] = process.env[k];
    process.env.SHOPIFY_API_KEY = API_KEY;
    process.env.SHOPIFY_API_SECRET = SECRET;
    process.env.SHOPIFY_APP_URL = 'https://api.example.test';
    delete process.env.SHOPIFY_SCOPES;
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    app.get(ShopifyHttp).useFetch(fake.fetch);
    A = await setupShop('shpa');
    B = await setupShop('shpb');
    fake.domains = [A.domain, B.domain];
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
  });

  async function setupShop(prefix: string): Promise<Shop> {
    const slug = `${prefix}-${runId}`;
    const signup = await request(server())
      .post('/auth/signup')
      .send({ name: 'Shopify Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    await verifySignupEmail(server(), (signup.body as { devVerificationLink?: string }).devVerificationLink);
    const token = (signup.body as { accessToken: string }).accessToken;
    const outlets = await request(server()).get('/outlets').set({ Authorization: `Bearer ${token}` }).expect(200);
    const outletId = (outlets.body as { id: number }[])[0].id;
    const collection = await request(server()).post('/collections').set({ Authorization: `Bearer ${token}` }).send({ name: 'General' }).expect(201);
    const product = await request(server())
      .post('/products')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: `Roses ${slug}`, price: 99, thumbnail: 'https://example.com/x.jpg', sku: `SHP-${slug}`, trackInventory: false, collectionIds: [(collection.body as { id: number }).id] })
      .expect(201);
    const rows = await db.query<RowDataPacket[]>(`SELECT id FROM shop WHERE subdomain = ?`, [slug]);
    return { slug, shopId: rows[0].id as number, token, outletId, productId: (product.body as { id: number }).id, domain: `${slug}.myshopify.com` };
  }

  async function flag(s: Shop, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'shopify_integration', ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [s.shopId, on ? 1 : 0],
    );
  }

  async function linkCode(s: Shop, headers = auth(s)): Promise<string> {
    const r = await request(server()).post('/shopify/link-code').set(headers).send({}).expect(201);
    return (r.body as { code: string }).code;
  }

  // The five per-store subscriptions Requital registers through the Admin API
  // after a link (the toml declares only the compliance topics), all to the
  // app's own webhook URL, on the store being linked.
  function expectOrderWebhooks(domain: string) {
    const calls = fake.graphqlCalls('webhookSubscriptionCreate').filter((c) => c.url.startsWith(`https://${domain}/`));
    const topics = calls.map((c) => (c.body.variables as { topic: string }).topic).sort();
    expect(topics).toEqual(['APP_UNINSTALLED', 'ORDERS_CANCELLED', 'ORDERS_CREATE', 'ORDERS_PAID', 'ORDERS_UPDATED']);
    for (const c of calls) expect((c.body.variables as { url: string }).url).toBe('https://api.example.test/shopify/webhooks');
  }

  // A legacy OAuth state (issued before the domain-typed connect was retired),
  // so the still-mounted callback keeps its checks under test.
  async function legacyState(s: Shop): Promise<string> {
    const state = createHash('sha256').update(`legacy-${s.slug}-${Math.random()}`).digest('hex');
    await db.execute(
      `INSERT INTO shopifyoauthstate (stateHash, shopId, userId, outletId, shopDomain, expiresAt)
       SELECT ?, ?, u.id, ?, ?, ? FROM user u WHERE u.shopId = ? AND u.role = 'admin' ORDER BY u.id LIMIT 1`,
      [createHash('sha256').update(state).digest('hex'), s.shopId, s.outletId, s.domain, new Date(Date.now() + 600_000), s.shopId],
    );
    return state;
  }

  async function webhook(s: Shop | string, topic: string, payload: unknown, opts: { id?: string; secret?: string; domain?: string } = {}) {
    const raw = JSON.stringify(payload);
    const domain = opts.domain ?? (typeof s === 'string' ? s : s.domain);
    const id = opts.id ?? `wh-${Math.random().toString(36).slice(2)}`;
    const res = await request(server())
      .post('/shopify/webhooks')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', topic)
      .set('X-Shopify-Shop-Domain', domain)
      .set('X-Shopify-Webhook-Id', id)
      .set('X-Shopify-Hmac-Sha256', sign(raw, opts.secret))
      .send(raw);
    // Processing runs right after the response; wait for this delivery to settle.
    for (let i = 0; i < 100; i++) {
      const r = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM channelinboundevent WHERE eventId = ? AND status IN ('received', 'processing')`,
        [id],
      );
      if (Number(r[0].n) === 0) break;
      await new Promise((x) => setTimeout(x, 50));
    }
    return { res, id };
  }

  async function orderFor(s: Shop, legacyId: number) {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT o.* FROM \`order\` o JOIN channelorder co ON co.orderId = o.id
        WHERE co.shopId = ? AND co.provider = 'shopify' AND co.externalOrderId = ?`,
      [s.shopId, String(legacyId)],
    );
    // undefined at runtime when not imported (asserted with toBeUndefined).
    return rows[0] as OrderRow & RowDataPacket;
  }

  // ---------------------------------------------------------------- flag / config
  it('is invisible and refuses a link code while the flag is off (default)', async () => {
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect(st.body).toEqual({ enabled: false, available: false, store: null });
    await request(server()).post('/shopify/link-code').set(auth(A)).send({}).expect(403);
  });

  it('answers 503 with a clear message when the platform config is missing', async () => {
    await flag(A, true);
    const key = process.env.SHOPIFY_API_SECRET;
    delete process.env.SHOPIFY_API_SECRET;
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect((st.body as { available: boolean }).available).toBe(false);
    const r = await request(server()).post('/shopify/link-code').set(auth(A)).send({}).expect(503);
    expect(String((r.body as { message: string }).message)).toMatch(/not available yet/i);
    await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(503);
    process.env.SHOPIFY_API_SECRET = key;
  });

  // ---------------------------------------------------------------- install / link
  it('the domain-typed connect is retired: 410, and nothing is called (App Store requirement 2.3.1)', async () => {
    const r = await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: A.domain }).expect(410);
    expect(String((r.body as { message: string }).message)).toMatch(/Shopify App Store/);
    expect(fake.calls.length).toBe(0);
  });

  it('only an admin may create a link code or disconnect', async () => {
    const email = `viewer-${runId}@test.com`;
    const created = await request(server()).post('/auth/branch-users').set(auth(A)).send({ name: 'V', email, password: 'password123', role: 'viewer' });
    expect([200, 201]).toContain(created.status);
    const login = await request(server()).post('/auth/login').send({ email, password: 'password123' });
    expect([200, 201]).toContain(login.status);
    const viewer = { Authorization: `Bearer ${(login.body as { accessToken: string }).accessToken}` };
    await request(server()).post('/shopify/link-code').set(viewer).send({}).expect(403);
    await request(server()).post('/shopify/disconnect').set(viewer).expect(403);
  });

  it('a link code is shown once, stored only as a hash, and an outlet of another shop is refused', async () => {
    const r = await request(server()).post('/shopify/link-code').set(auth(A)).send({}).expect(201);
    const code = (r.body as { code: string; expiresAt: string }).code;
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    const rows = await db.query<RowDataPacket[]>(`SELECT codeHash FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NULL`, [A.shopId]);
    expect(rows).toHaveLength(1);
    expect(String(rows[0].codeHash)).not.toContain(code.replace('-', ''));
    expect(String(rows[0].codeHash)).toBe(createHash('sha256').update(code.replace('-', '')).digest('hex'));
    await request(server()).post('/shopify/link-code').set(auth(A)).send({ outletId: B.outletId }).expect(400);
    // A new code replaces the unused one.
    await linkCode(A);
    const after = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NULL`, [A.shopId]);
    expect(Number(after[0].n)).toBe(1);
    const log = await db.query<RowDataPacket[]>("SELECT `after` FROM auditlog WHERE shopId = ? AND action = 'shopify.link_code_created'", [A.shopId]);
    expect(log.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain(code.replace('-', ''));
  });

  it('the legacy OAuth callback still refuses a bad HMAC, a different store, a reused or expired state', async () => {
    const state = await legacyState(A);
    const base = { code: 'abc', shop: A.domain, state, timestamp: '1' };
    const bad = await request(server()).get('/shopify/oauth/callback').query({ ...base, hmac: 'f'.repeat(64) }).expect(302);
    expect(bad.headers.location).toMatch(/shopify=invalid/);
    const other = { ...base, shop: B.domain };
    const wrong = await request(server()).get('/shopify/oauth/callback').query({ ...other, hmac: queryHmac(other) }).expect(302);
    expect(wrong.headers.location).toMatch(/shopify=invalid/);
    const evil = { ...base, shop: 'evil.com' };
    const ev = await request(server()).get('/shopify/oauth/callback').query({ ...evil, hmac: queryHmac(evil) }).expect(302);
    expect(ev.headers.location).toMatch(/shopify=invalid/);
    expect(fake.calls.length).toBe(0);
    await db.execute(`UPDATE shopifyoauthstate SET expiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 1000), A.shopId]);
    const exp = await request(server()).get('/shopify/oauth/callback').query({ ...base, hmac: queryHmac(base) }).expect(302);
    expect(exp.headers.location).toMatch(/shopify=expired/);
    expect(fake.calls.length).toBe(0);
  });

  it('links from the App Home: token exchange, token stored encrypted, webhooks registered, backfill started; code single use', async () => {
    const before = await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect(before.body).toMatchObject({ linked: false });
    expect(JSON.stringify(before.body)).not.toContain(A.slug);
    const code = await linkCode(A);
    // Lower case and spaces are accepted.
    const r = await request(server()).post('/shopify/app/link').set('Authorization', bearer(A.domain))
      .send({ code: ` ${code.toLowerCase().replace('-', ' ')} ` }).expect(200);
    expect(r.body).toMatchObject({ linked: true, requitalShopName: `${A.slug} Shop`, store: { status: 'connected' } });
    const exchange = fake.calls.find((c) => c.url.endsWith('/admin/oauth/access_token'));
    expect(exchange?.url).toBe(`https://${A.domain}/admin/oauth/access_token`);
    expect(exchange?.body).toMatchObject({
      client_id: API_KEY,
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
      expiring: '1',
    });
    const conn = await db.query<RowDataPacket[]>(`SELECT * FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]);
    expect(conn[0].enabled).toBeTruthy();
    expect(conn[0].routingKey).toBe(`shopify:${A.domain}`);
    expect(conn[0].outletId).toBe(A.outletId);
    expect(String(conn[0].credentials)).not.toContain('shpat_');
    expect(String(conn[0].credentials)).not.toContain('shprt_');
    expect(fake.graphqlCalls('webhookSubscriptionCreate')).toHaveLength(5);
    expectOrderWebhooks(A.domain);
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    const store = (st.body as { store: { status: string; shopName: string; backfill: { status: string } } }).store;
    expect(store.status).toBe('connected');
    expect(store.shopName).toBe('Fake Florist');
    expect(store.backfill.status).toBe('running');
    expect(JSON.stringify(st.body)).not.toMatch(/shpat_|shprt_/);
    expect(JSON.stringify(r.body)).not.toMatch(/shpat_|shprt_/);
    const audit = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM auditlog WHERE shopId = ? AND action = 'shopify.linked'`, [A.shopId]);
    expect(Number(audit[0].n)).toBe(1);
    // Single use.
    const again = await request(server()).post('/shopify/app/link').set('Authorization', bearer(A.domain)).send({ code }).expect(400);
    expect(String((again.body as { message: string }).message)).toMatch(/not valid or has expired/);
    // Stop the first backfill; a later test drives its own.
    await db.execute(`UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId = ?`, [A.shopId]);
  });

  it('never moves a linked store to another shop; the refused code is not consumed', async () => {
    await flag(B, true);
    const code = await linkCode(B);
    const calls = fake.calls.length;
    const r = await request(server()).post('/shopify/app/link').set('Authorization', bearer(A.domain)).send({ code }).expect(409);
    expect(String((r.body as { message: string }).message)).toMatch(/another Requital account/);
    expect(fake.calls.length).toBe(calls);
    const conn = await db.query<RowDataPacket[]>(`SELECT shopId FROM channelconnection WHERE routingKey = ?`, [`shopify:${A.domain}`]);
    expect(conn[0].shopId).toBe(A.shopId);
    const unused = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NULL`, [B.shopId]);
    expect(Number(unused[0].n)).toBe(1);
    // A's store still shows A only.
    const st = await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect((st.body as { requitalShopName: string }).requitalShopName).toBe(`${A.slug} Shop`);
    // B's own store links fine with the same code.
    const ok = await request(server()).post('/shopify/app/link').set('Authorization', bearer(B.domain)).send({ code }).expect(200);
    expect((ok.body as { requitalShopName: string }).requitalShopName).toBe(`${B.slug} Shop`);
    await db.execute(`UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId = ?`, [B.shopId]);
  });

  // ---------------------------------------------------------------- webhooks
  it('webhook: 401 for a missing or wrong HMAC, nothing written', async () => {
    const raw = JSON.stringify(restOrder({ id: 1 }));
    await request(server()).post('/shopify/webhooks').set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'orders/create').set('X-Shopify-Shop-Domain', A.domain).set('X-Shopify-Webhook-Id', 'x1')
      .send(raw).expect(401);
    const { res } = await webhook(A, 'orders/create', restOrder({ id: 1 }), { secret: 'wrong' });
    expect(res.status).toBe(401);
    const n = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM channelorder WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]);
    expect(Number(n[0].n)).toBe(0);
  });

  it('imports an order: source Shopify, amounts frozen exactly, customer matched/created in this shop only', async () => {
    // Same phone already exists in shop B: must NOT be used for shop A.
    await db.execute(`INSERT INTO customer (shopId, name, phone) VALUES (?, 'B person', '+971500001111')`, [B.shopId]);
    const { res } = await webhook(A, 'orders/create', restOrder({ id: 101 }));
    expect(res.status).toBe(200);
    const o = await orderFor(A, 101);
    expect(o.channel).toBe('shopify');
    expect(o.source).toBe('shopify');
    expect(o.total).toMatch(/^125(\.0+)?$/);
    expect(o.deliveryFee).toMatch(/^25(\.0+)?$/);
    expect(o.taxAmount).toMatch(/^4\.33/);
    expect(o.paymentStatus).toBe('paid');
    expect(o.paymentMethod).toBe('shopify');
    expect(o.status).toBe('pending');
    expect(o.customerAddress).toContain('Villa 9');
    expect(o.deliveryNotes).toBe('Ring the bell');
    expect(o.ingredientsConsumedAt).toBeNull();
    expect(o.consumptionRecordedAt).not.toBeNull();
    const items = await db.query<RowDataPacket[]>(`SELECT * FROM orderitem WHERE orderId = ? ORDER BY id`, [o.id]);
    expect(items.map((i) => [String(i.productName), (i.variantLabel as string | null) ?? null, Number(i.quantity)])).toEqual([['Red Roses', 'Large', 2], ['Card', null, 1]]);
    expect(items[0].priceAtPurchase).toMatch(/^45\.50*$/);
    const cust = await db.query<RowDataPacket[]>(`SELECT shopId, phone FROM customer WHERE id = ?`, [o.customerId]);
    expect(cust[0].shopId).toBe(A.shopId);
    // The order list shows it as Shopify.
    const list = await request(server()).get('/orders?sources=shopify').set(auth(A)).expect(200);
    expect((list.body as { data: { id: number; source: string }[] }).data.map((x) => x.id)).toContain(o.id);
    // Unmapped lines are queued but still on the order.
    const um = await request(server()).get('/channels/unmapped-items').set(auth(A)).expect(200);
    expect((um.body as { externalItemId: string }[]).map((x) => x.externalItemId).sort()).toEqual(['variant:111', 'variant:121']);
    // Nothing stock-related happened.
    const mv = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM orderstockconsumption WHERE orderId = ?`, [o.id]);
    expect(Number(mv[0].n)).toBe(0);
    // No customer notification job, no payment link.
    const jobs = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM job WHERE shopId = ? AND type = 'send_email' AND idempotencyKey NOT LIKE 'staff-%'`, [A.shopId]);
    expect(Number(jobs[0].n)).toBe(0);
    await request(server()).post(`/orders/${o.id}/payment-link`).set(auth(A)).send({}).then((r) => expect(r.status).toBeGreaterThanOrEqual(400));
  });

  it('dedupes on X-Shopify-Webhook-Id and is idempotent per Shopify order', async () => {
    const before = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`, [A.shopId]);
    const { id } = await webhook(A, 'orders/create', restOrder({ id: 102 }));
    await webhook(A, 'orders/create', restOrder({ id: 102 }), { id });
    await webhook(A, 'orders/create', restOrder({ id: 102 }));
    const after = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`, [A.shopId]);
    expect(Number(after[0].n) - Number(before[0].n)).toBe(1);
    const inbox = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM channelinboundevent WHERE eventId = ?`, [id]);
    expect(Number(inbox[0].n)).toBe(1);
  });

  it('stores no variant name that only repeats the product title or is "Default Title"', async () => {
    await webhook(A, 'orders/create', restOrder({
      id: 109,
      line_items: [
        { id: 1, title: 'Selling Plans Ski Wax', variant_title: 'Selling Plans Ski Wax', quantity: 1, price: '45.50', tax_lines: [{ price: '4.33' }], product_id: 31, variant_id: 311 },
        { id: 2, title: 'Card', variant_title: 'Default Title', quantity: 1, price: '10.00', tax_lines: [], product_id: 32, variant_id: 321 },
        { id: 3, title: 'Box', variant_title: ' box ', quantity: 1, price: '24.17', tax_lines: [], product_id: 33, variant_id: 331 },
        { id: 4, title: 'Red Roses', variant_title: 'Large', quantity: 1, price: '20.00', tax_lines: [], product_id: 34, variant_id: 341 },
      ],
    }));
    const o = await orderFor(A, 109);
    const items = await db.query<RowDataPacket[]>(`SELECT productName, variantLabel FROM orderitem WHERE orderId = ? ORDER BY id`, [o.id]);
    expect(items.map((i) => [String(i.productName), (i.variantLabel as string | null) ?? null])).toEqual([
      ['Selling Plans Ski Wax', null],
      ['Card', null],
      ['Box', null],
      ['Red Roses', 'Large'],
    ]);
    // An already-imported line that still carries the repeat reads right at display time.
    await db.execute(`UPDATE orderitem SET variantLabel = productName WHERE orderId = ? AND productName = 'Box'`, [o.id]);
    const token = (await db.query<RowDataPacket[]>(`SELECT trackingToken FROM \`order\` WHERE id = ?`, [o.id]))[0].trackingToken as string;
    const pub = await request(server()).get(`/public/orders/lookup?token=${token}`).expect(200);
    const box = (pub.body as { items: { productName: string; variantLabel: string | null }[] }).items.find((i) => i.productName === 'Box');
    expect(box?.variantLabel).toBeNull();
  });

  it('maps COD (pending), refunded and partially refunded payment statuses; KWD keeps 3 decimals', async () => {
    await webhook(A, 'orders/create', restOrder({ id: 103, financial_status: 'pending', payment_gateway_names: ['Cash on Delivery (COD)'] }));
    const cod = await orderFor(A, 103);
    expect([cod.paymentMethod, cod.paymentStatus]).toEqual(['cash_on_delivery', 'unpaid']);
    await webhook(A, 'orders/create', restOrder({ id: 104, financial_status: 'refunded' }));
    expect((await orderFor(A, 104)).paymentStatus).toBe('refunded');
    await webhook(A, 'orders/create', restOrder({ id: 105, financial_status: 'partially_refunded' }));
    expect((await orderFor(A, 105)).paymentStatus).toBe('paid');
    await webhook(A, 'orders/create', restOrder({ id: 106, currency: 'KWD', total_price: '33.091', subtotal_price: '33.091', total_tax: '0.000', total_shipping_price_set: { shop_money: { amount: '0.000' } }, line_items: [{ id: 1, title: 'Box', quantity: 3, price: '11.0303', tax_lines: [], product_id: 1, variant_id: 2 }] }));
    // 11.0303 has a 4th decimal KWD cannot hold: refused, never rounded.
    expect(await orderFor(A, 106)).toBeUndefined();
    await webhook(A, 'orders/create', restOrder({ id: 107, currency: 'KWD', total_price: '33.091', subtotal_price: '33.091', total_tax: '0.000', total_shipping_price_set: { shop_money: { amount: '0.000' } }, line_items: [{ id: 1, title: 'Box', quantity: 1, price: '33.091', tax_lines: [], product_id: 1, variant_id: 2 }] }));
    const kwd = await orderFor(A, 107);
    expect(kwd.currency).toBe('KWD');
    expect(kwd.total).toMatch(/^33\.091/);
  });

  it('routes only by the verified store domain: no cross-shop effect, unknown stores are a no-op', async () => {
    const bBefore = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`, [B.shopId]);
    await webhook(A, 'orders/create', restOrder({ id: 108 }));
    const { res } = await webhook('nobody-here.myshopify.com', 'orders/create', restOrder({ id: 109 }));
    expect(res.status).toBe(200);
    const bAfter = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`, [B.shopId]);
    expect(bAfter[0].n).toBe(bBefore[0].n);
    expect(await orderFor(B, 108)).toBeUndefined();
    // A forged non-myshopify domain header is refused.
    const bad = await webhook('evil.com', 'orders/create', restOrder({ id: 110 }));
    expect(bad.res.status).toBe(401);
  });

  it('orders/updated updates the imported fields; badge only once staff moved the order along; old events ignored', async () => {
    await webhook(A, 'orders/create', restOrder({ id: 120 }));
    const o = await orderFor(A, 120);
    await webhook(A, 'orders/updated', restOrder({ id: 120, updated_at: '2026-11-20T11:00:00Z', note: 'Leave at door' }));
    expect((await orderFor(A, 120)).deliveryNotes).toBe('Leave at door');
    let info = await db.query<RowDataPacket[]>(`SELECT updatedInShopifyAt FROM shopifyorderinfo WHERE orderId = ?`, [o.id]);
    expect(info[0].updatedInShopifyAt).toBeNull();
    await request(server()).patch(`/orders/${o.id}/status`).set(auth(A)).send({ status: 'confirmed' }).expect(200);
    await webhook(A, 'orders/updated', restOrder({ id: 120, updated_at: '2026-11-20T12:00:00Z', note: 'Call first' }));
    info = await db.query<RowDataPacket[]>(`SELECT updatedInShopifyAt FROM shopifyorderinfo WHERE orderId = ?`, [o.id]);
    expect(info[0].updatedInShopifyAt).not.toBeNull();
    // An older event changes nothing.
    await webhook(A, 'orders/updated', restOrder({ id: 120, updated_at: '2026-11-20T10:30:00Z', note: 'STALE' }));
    expect((await orderFor(A, 120)).deliveryNotes).toBe('Call first');
    // orders/paid moves payment forward and never back.
    await webhook(A, 'orders/create', restOrder({ id: 121, financial_status: 'pending' }));
    await webhook(A, 'orders/paid', restOrder({ id: 121, financial_status: 'paid', updated_at: '2026-11-20T10:05:00Z' }));
    expect((await orderFor(A, 121)).paymentStatus).toBe('paid');
    await webhook(A, 'orders/updated', restOrder({ id: 121, financial_status: 'pending', updated_at: '2026-11-20T10:06:00Z' }));
    expect((await orderFor(A, 121)).paymentStatus).toBe('paid');
  });

  it('locks items and delivery fee, keeps status steps open, reserves the channel name', async () => {
    const o = await orderFor(A, 120);
    await request(server()).patch(`/orders/${o.id}/items`).set(auth(A)).send({ items: [{ productId: A.productId, quantity: 1 }] }).expect(409);
    await request(server()).patch(`/orders/${o.id}/delivery-fee`).set(auth(A)).send({ deliveryFee: 1 }).expect(409);
    await request(server())
      .post('/orders')
      .set(auth(A))
      .send({ outletId: A.outletId, channel: ' Shopify ', orderType: 'pickup', customerName: 'X', customerPhone: '0500000098', customerAddress: '1 Test St', deliveryFee: 0, items: [{ productId: A.productId, quantity: 1 }] })
      .expect(400)
      .expect((r) => expect(String((r.body as { message: string }).message)).toMatch(/reserved/));
  });

  it('a Shopify-side cancel cancels the Requital order with no write-back', async () => {
    await webhook(A, 'orders/create', restOrder({ id: 130 }));
    await webhook(A, 'orders/cancelled', restOrder({ id: 130, cancelled_at: '2026-11-20T13:00:00Z', updated_at: '2026-11-20T13:00:00Z' }));
    const o = await orderFor(A, 130);
    expect(o.status).toBe('cancelled');
    const wb = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM shopifywriteback WHERE orderId = ?`, [o.id]);
    expect(Number(wb[0].n)).toBe(0);
  });

  // ---------------------------------------------------------------- write-back
  async function deliver(orderId: number) {
    for (const status of ['confirmed', 'preparing', 'out_for_delivery', 'delivered']) {
      const r = await request(server()).patch(`/orders/${orderId}/status`).set(auth(A)).send({ status });
      if (r.status !== 200 && status === 'confirmed') continue;
      if (r.status !== 200) throw new Error(`${status}: ${r.status} ${JSON.stringify(r.body)}`);
    }
  }

  it('delivered creates a Shopify fulfilment (notify per setting, tracking link), and an echo adds no badge', async () => {
    await webhook(A, 'orders/create', restOrder({ id: 140 }));
    const o = await orderFor(A, 140);
    await deliver(o.id as number);
    const wb = await db.query<RowDataPacket[]>(`SELECT * FROM shopifywriteback WHERE orderId = ?`, [o.id]);
    expect(wb.map((w) => [String(w.kind), String(w.status)])).toEqual([['fulfill', 'pending']]);
    fake.calls = [];
    await app.get(ShopifyWritebackService).process(wb[0].id as number);
    const create = fake.graphqlCalls('fulfillmentCreate')[0];
    const vars = (create.body.variables as { fulfillment: { notifyCustomer: boolean; trackingInfo?: { url: string }; lineItemsByFulfillmentOrder: unknown[] } }).fulfillment;
    expect(vars.notifyCustomer).toBe(false);
    expect(vars.lineItemsByFulfillmentOrder).toEqual([{ fulfillmentOrderId: 'gid://shopify/FulfillmentOrder/1' }]);
    const after = await db.query<RowDataPacket[]>(`SELECT status FROM shopifywriteback WHERE id = ?`, [Number(wb[0].id)]);
    expect(after[0].status).toBe('synced');
    // The echo (fulfilled in Shopify) is not a Shopify-side edit.
    await webhook(A, 'orders/updated', restOrder({ id: 140, fulfillment_status: 'fulfilled', updated_at: '2026-11-21T10:00:00Z' }));
    const info = await db.query<RowDataPacket[]>(`SELECT updatedInShopifyAt, fulfillmentStatus FROM shopifyorderinfo WHERE orderId = ?`, [o.id]);
    expect(info[0].updatedInShopifyAt).toBeNull();
    expect(info[0].fulfillmentStatus).toBe('fulfilled');
    // The notify setting is honoured.
    await request(server()).patch('/shopify/settings').set(auth(A)).send({ notifyCustomerOnFulfil: true }).expect(200);
    await webhook(A, 'orders/create', restOrder({ id: 141 }));
    const o2 = await orderFor(A, 141);
    await deliver(o2.id as number);
    const wb2 = await db.query<RowDataPacket[]>(`SELECT id FROM shopifywriteback WHERE orderId = ?`, [o2.id]);
    fake.calls = [];
    await app.get(ShopifyWritebackService).process(wb2[0].id as number);
    expect((fake.graphqlCalls('fulfillmentCreate')[0].body.variables as { fulfillment: { notifyCustomer: boolean } }).fulfillment.notifyCustomer).toBe(true);
    await request(server()).patch('/shopify/settings').set(auth(A)).send({ notifyCustomerOnFulfil: false }).expect(200);
  });

  it('cancel offers "also cancel in Shopify": off by default, no refund, restock; failures retry then show Not synced', async () => {
    await webhook(A, 'orders/create', restOrder({ id: 150 }));
    const plain = await orderFor(A, 150);
    await request(server()).post(`/orders/${plain.id}/cancel`).set(auth(A)).expect(201);
    expect((await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM shopifywriteback WHERE orderId = ?`, [plain.id]))[0].n).toBe(0);

    await webhook(A, 'orders/create', restOrder({ id: 151 }));
    const o = await orderFor(A, 151);
    fake.failNext = { match: /orderCancel/, status: 500, times: 100 };
    await request(server()).post(`/orders/${o.id}/cancel`).set(auth(A)).send({ alsoCancelInShopify: true }).expect(201);
    expect((await orderFor(A, 151)).status).toBe('cancelled');
    const row = (await db.query<RowDataPacket[]>(`SELECT * FROM shopifywriteback WHERE orderId = ?`, [o.id]))[0];
    expect(row.kind).toBe('cancel');
    const svc = app.get(ShopifyWritebackService);
    let last = '';
    for (let i = 0; i < WRITEBACK_MAX_ATTEMPTS; i++) {
      await db.execute(`UPDATE shopifywriteback SET nextAttemptAt = ? WHERE id = ?`, [new Date(Date.now() - 1000), Number(row.id)]);
      last = await svc.process(row.id as number);
    }
    expect(last).toBe('failed');
    const info = await request(server()).get(`/shopify/orders/${o.id}`).set(auth(A)).expect(200);
    expect((info.body as { writebacks: { status: string }[] }).writebacks[0].status).toBe('failed');
    // The Requital cancel stands.
    expect((await orderFor(A, 151)).status).toBe('cancelled');
    fake.failNext = null;
    fake.calls = [];
    const retry = await request(server()).post(`/shopify/orders/${o.id}/writeback/cancel/retry`).set(auth(A)).expect(201);
    expect((retry.body as { status: string }).status).toBe('synced');
    const vars = fake.graphqlCalls('orderCancel')[0].body.variables as Record<string, unknown>;
    expect(vars.restock).toBe(true);
    expect(vars.notifyCustomer).toBe(false);
    expect('refundMethod' in vars).toBe(false);
    // The echo from Shopify is a no-op.
    await webhook(A, 'orders/cancelled', restOrder({ id: 151, cancelled_at: '2026-11-22T10:00:00Z', updated_at: '2026-11-22T10:00:00Z' }));
    expect((await orderFor(A, 151)).status).toBe('cancelled');
  });

  it('"also cancel in Shopify" is refused for an order that did not come from Shopify', async () => {
    const res = await request(server())
      .post('/orders')
      .set(auth(A))
      .send({ outletId: A.outletId, orderType: 'pickup', customerName: 'Walk in', customerPhone: '0500000099', customerAddress: '1 Test St', deliveryFee: 0, items: [{ productId: A.productId, quantity: 1 }] });
    expect(res.status).toBe(201);
    const id = (res.body as { id: number }).id;
    await request(server()).post(`/orders/${id}/cancel`).set(auth(A)).send({ alsoCancelInShopify: true }).expect(400);
  });

  // ---------------------------------------------------------------- backfill
  function gqlOrder(id: number) {
    const m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'AED' } });
    return {
      id: `gid://shopify/Order/${id}`, legacyResourceId: String(id), name: `#B${id}`, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z',
      cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', paymentGatewayNames: ['manual'], note: null,
      customAttributes: [], email: null, phone: null, customer: null, shippingAddress: null,
      subtotalPriceSet: m('50.00'), totalShippingPriceSet: m('0.00'), totalTaxSet: m('0.00'), totalDiscountsSet: m('0.00'), totalPriceSet: m('50.00'),
      lineItems: { nodes: [{ id: `gid://shopify/LineItem/${id}`, title: 'Tulips', variantTitle: null, sku: null, quantity: 1, originalUnitPriceSet: { shopMoney: { amount: '50.00' } }, totalDiscountSet: { shopMoney: { amount: '0.00' } }, taxLines: [], image: { url: 'https://cdn.shopify.com/t.jpg' }, product: { id: 'gid://shopify/Product/5' }, variant: null }] },
    };
  }

  it('backfill: paginates, waits on throttling, resumes from its cursor, skips imported orders', async () => {
    const svc = app.get(ShopifyBackfillService);
    fake.backfillPages = [[gqlOrder(201), gqlOrder(202)], [gqlOrder(202), gqlOrder(203)], [gqlOrder(101)]];
    await request(server()).post('/shopify/sync').set(auth(A)).expect(201);
    fake.lowCost = true;
    expect(await svc.runPage(A.shopId)).toBe(false);
    let s = (await db.query<RowDataPacket[]>(`SELECT * FROM shopifystore WHERE shopId = ?`, [A.shopId]))[0];
    expect(s.backfillCursor).toBe('cursor-2');
    expect(s.backfillImported).toBe(2);
    expect((s.backfillNextAt as Date).getTime()).toBeGreaterThan(Date.now());
    // Not due yet: the tick does nothing for this store (other specs' stores may
    // be due in the shared DB, so assert on this store, not on a global count).
    const before = fake.calls.length;
    await svc.runDue();
    expect(fake.calls.slice(before).filter((c) => c.url.startsWith(`https://${A.domain}/`))).toHaveLength(0);
    const unchanged = (await db.query<RowDataPacket[]>(`SELECT backfillCursor FROM shopifystore WHERE shopId = ?`, [A.shopId]))[0];
    expect(unchanged.backfillCursor).toBe('cursor-2');
    fake.lowCost = false;
    await db.execute(`UPDATE shopifystore SET backfillNextAt = ? WHERE shopId = ?`, [new Date(Date.now() - 1000), A.shopId]);
    fake.calls = [];
    await svc.runPage(A.shopId);
    expect((fake.graphqlCalls('query Backfill')[0].body.variables as { after: string }).after).toBe('cursor-2');
    await svc.runPage(A.shopId);
    s = (await db.query<RowDataPacket[]>(`SELECT * FROM shopifystore WHERE shopId = ?`, [A.shopId]))[0];
    expect(s.backfillStatus).toBe('done');
    expect(s.backfillImported).toBe(3);
    expect(s.backfillSkipped).toBe(2);
    const info = await db.query<RowDataPacket[]>(
      `SELECT si.lineDetails FROM shopifyorderinfo si JOIN channelorder co ON co.id = si.channelOrderId WHERE co.externalOrderId = '201' AND co.shopId = ?`,
      [A.shopId],
    );
    expect(JSON.stringify(info[0].lineDetails)).toContain('https://cdn.shopify.com/t.jpg');
  });

  it('mapping an item relinks the placeholder lines of imported orders', async () => {
    const o = await orderFor(A, 101);
    await request(server()).post('/channels/mappings').set(auth(A)).send({ provider: 'shopify', externalItemId: 'variant:121', productId: A.productId }).expect(201);
    const items = await db.query<RowDataPacket[]>(`SELECT productId, productName FROM orderitem WHERE orderId = ? ORDER BY id`, [o.id]);
    expect(items[1]).toEqual({ productId: A.productId, productName: 'Card' });
    expect(items[0].productId).not.toBe(A.productId);
  });

  // ---------------------------------------------------------------- tokens
  it('refreshes an expiring token and stores the new pair; a 401 sets needs_reauth and alerts once per 24h', async () => {
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() + 60_000), A.shopId]);
    fake.calls = [];
    const stores = app.get(ShopifyStoreService);
    const before = (await db.query<RowDataPacket[]>(`SELECT credentials FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]))[0].credentials as string | null;
    await stores.graphql(A.shopId, '{ shop { name } }');
    const refresh = fake.calls.find((c) => c.body.grant_type === 'refresh_token');
    expect(refresh).toBeDefined();
    const after = (await db.query<RowDataPacket[]>(`SELECT credentials FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]))[0].credentials as string | null;
    expect(after).not.toBe(before);
    const exp = (await db.query<RowDataPacket[]>(`SELECT accessTokenExpiresAt FROM shopifystore WHERE shopId = ?`, [A.shopId]))[0].accessTokenExpiresAt as Date;
    expect(exp.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);

    fake.graphqlStatus = 401;
    await expect(stores.graphql(A.shopId, '{ shop { name } }')).rejects.toThrow();
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect((st.body as { store: { status: string } }).store.status).toBe('needs_reauth');
    await stores.markNeedsReauth(A.shopId, 'again');
    const alerts = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM job WHERE shopId = ? AND type = 'send_merchant_whatsapp_alert' AND idempotencyKey LIKE 'shopify:%:reauth:%'`,
      [A.shopId],
    );
    expect(Number(alerts[0].n)).toBeLessThanOrEqual(1);
    fake.graphqlStatus = 200;
    // Orders keep arriving while re-auth is pending (webhooks are app-signed).
    await webhook(A, 'orders/create', restOrder({ id: 160 }));
    expect(await orderFor(A, 160)).toBeDefined();
    // Opening the app in Shopify admin reconnects it: the App Home exchanges the
    // fresh ID token for a new token pair. No link code needed for the same shop.
    const opened = await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect(opened.body).toMatchObject({ linked: true, store: { status: 'connected' } });
    const healed = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect((healed.body as { store: { status: string } }).store.status).toBe('connected');
    await db.execute(`UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId = ?`, [A.shopId]);
  });

  // Token flapping (2026-11-30): a working store kept switching between
  // Connected and Needs reconnecting. Each of these is one way it could.
  async function storedTokens(s: Shop) {
    const st = await db.query<RowDataPacket[]>(`SELECT status, accessTokenExpiresAt, refreshClaimToken FROM shopifystore WHERE shopId = ?`, [s.shopId]);
    const conn = await db.query<RowDataPacket[]>(`SELECT credentials FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [s.shopId]);
    const creds = JSON.parse(decrypt(conn[0].credentials as string)) as { accessToken: string; refreshToken: string | null };
    return { status: st[0].status as string, exp: st[0].accessTokenExpiresAt as Date, claim: st[0].refreshClaimToken as string | null, ...creds };
  }

  it('tokens: a 401 on a token we believed valid refreshes and retries once, and the store stays connected', async () => {
    const stores = app.get(ShopifyStoreService);
    const before = await storedTokens(A);
    expect(before.status).toBe('connected');
    expect(before.exp.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000); // not due for a proactive refresh
    fake.rejectTokens.add(before.accessToken);
    fake.calls = [];
    const r = await stores.graphql<{ shop: { name: string } }>(A.shopId, '{ shop { name } }');
    expect(r.data.shop.name).toBe('Fake Florist');
    const refreshes = fake.calls.filter((c) => c.body.grant_type === 'refresh_token');
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0].body.refresh_token).toBe(before.refreshToken);
    const gql = fake.calls.filter((c) => typeof c.body.query === 'string');
    expect(gql.map((c) => c.token)).toEqual([before.accessToken, expect.not.stringMatching(new RegExp(`^${before.accessToken}$`))]);
    const after = await storedTokens(A);
    expect(after.status).toBe('connected');
    expect(after.accessToken).not.toBe(before.accessToken);
    // The ROTATED refresh token is what is stored now, and the lease is released.
    expect(after.refreshToken).not.toBe(before.refreshToken);
    expect(after.refreshToken).toMatch(/^shprt_refresh_/);
    expect(after.claim).toBeNull();
    fake.rejectTokens.clear();
  });

  it('tokens: an expired access token is refreshed before the call, with the rotated refresh token saved', async () => {
    const stores = app.get(ShopifyStoreService);
    fake.strictRotation = true;
    const before = await storedTokens(A);
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 60_000), A.shopId]);
    fake.calls = [];
    await stores.graphql(A.shopId, '{ shop { name } }');
    const mid = await storedTokens(A);
    expect(mid.refreshToken).not.toBe(before.refreshToken);
    expect(fake.calls.filter((c) => typeof c.body.query === 'string')[0].token).toBe(mid.accessToken);
    // The next expiry refreshes with the NEW refresh token; the old one would be refused.
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 60_000), A.shopId]);
    await stores.graphql(A.shopId, '{ shop { name } }');
    const last = await storedTokens(A);
    expect(last.status).toBe('connected');
    expect(fake.usedRefreshTokens.has(mid.refreshToken as string)).toBe(true);
    fake.strictRotation = false;
  });

  it('tokens: two concurrent refreshes make ONE refresh call and neither loses the token', async () => {
    const stores = app.get(ShopifyStoreService);
    fake.strictRotation = true;
    fake.refreshDelayMs = 400;
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 60_000), A.shopId]);
    fake.calls = [];
    const [a, b, c] = await Promise.all([
      stores.graphql(A.shopId, '{ shop { name } }'),
      stores.graphql(A.shopId, '{ shop { name } }'),
      stores.graphql(A.shopId, '{ shop { name } }'),
    ]);
    expect(a.data).toBeDefined();
    expect(b.data).toBeDefined();
    expect(c.data).toBeDefined();
    expect(fake.calls.filter((x) => x.body.grant_type === 'refresh_token')).toHaveLength(1);
    const after = await storedTokens(A);
    expect(after.status).toBe('connected');
    expect(after.claim).toBeNull();
    // The stored refresh token is the one Shopify issued last, so it still works.
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 60_000), A.shopId]);
    await stores.graphql(A.shopId, '{ shop { name } }');
    expect((await storedTokens(A)).status).toBe('connected');
    fake.refreshDelayMs = 0;
    fake.strictRotation = false;
  });

  it('tokens: needs_reauth only when a FRESHLY refreshed token is refused too, or the refresh itself is refused', async () => {
    const stores = app.get(ShopifyStoreService);
    // 401 on every token: refresh succeeds, the retry is refused -> needs_reauth.
    fake.graphqlStatus = 401;
    fake.calls = [];
    await expect(stores.graphql(A.shopId, '{ shop { name } }')).rejects.toThrow();
    expect(fake.calls.filter((c) => c.body.grant_type === 'refresh_token')).toHaveLength(1);
    expect(fake.calls.filter((c) => typeof c.body.query === 'string')).toHaveLength(2);
    expect((await storedTokens(A)).status).toBe('needs_reauth');
    fake.graphqlStatus = 200;
    await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect((await storedTokens(A)).status).toBe('connected');
    // The refresh itself refused -> needs_reauth.
    fake.refreshRefused = true;
    await db.execute(`UPDATE shopifystore SET accessTokenExpiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 60_000), A.shopId]);
    await expect(stores.graphql(A.shopId, '{ shop { name } }')).rejects.toThrow();
    expect((await storedTokens(A)).status).toBe('needs_reauth');
    fake.refreshRefused = false;
    await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect((await storedTokens(A)).status).toBe('connected');
  });

  it('protected customer data withheld (ACCESS_DENIED) never marks the store needs_reauth; the backfill still imports', async () => {
    const svc = app.get(ShopifyBackfillService);
    await db.execute(
      `UPDATE shopifystore SET backfillStatus = 'running', backfillCursor = NULL, backfillImported = 0, backfillSkipped = 0, backfillFailed = 0, backfillNextAt = NULL, backfillError = NULL WHERE shopId = ?`,
      [A.shopId],
    );
    fake.denyCustomerData = true;
    fake.backfillPages = [[gqlOrder(391), gqlOrder(392)]];
    await svc.runPage(A.shopId);
    fake.denyCustomerData = false;
    const st = await db.query<RowDataPacket[]>(`SELECT status, backfillStatus, backfillImported FROM shopifystore WHERE shopId = ?`, [A.shopId]);
    expect(st[0].status).toBe('connected');
    expect(st[0].backfillStatus).toBe('done');
    expect(Number(st[0].backfillImported)).toBe(2);
    expect(await orderFor(A, 391)).toBeDefined();
    // A refusal with no data at all is an error, but still not a token problem.
    const stores = app.get(ShopifyStoreService);
    await expect(stores.graphql(A.shopId, '{ denyEverything }')).rejects.toThrow(/denied access/);
    expect((await storedTokens(A)).status).toBe('connected');
  });

  it('reconnecting from the App Home (needs_reauth) re-registers the five order webhooks', async () => {
    await db.execute(`UPDATE shopifystore SET status = 'needs_reauth' WHERE shopId = ?`, [A.shopId]);
    fake.calls = [];
    const r = await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect(r.body).toMatchObject({ linked: true, store: { status: 'connected' } });
    expectOrderWebhooks(A.domain);
    // A connected store opening the app does NOT re-register (nothing to heal).
    fake.calls = [];
    await request(server()).get('/shopify/app/state').set('Authorization', bearer(A.domain)).expect(200);
    expect(fake.graphqlCalls('webhookSubscriptionCreate')).toHaveLength(0);
  });

  // ---------------------------------------------------------------- App Home orders
  interface AppOrder { orderId: number; shopifyOrderName: string | null; requitalOrderNumber: number | null; createdAt: string; total: string; currency: string; status: string; syncStatus: string; openUrl: string }

  it('App Home recent orders: only this store\'s orders in this shop, newest first, at most 20, no personal data', async () => {
    const r = await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain)).expect(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const orders = (r.body as { orders: AppOrder[] }).orders;
    expect(orders.length).toBeGreaterThan(0);
    expect(orders.length).toBeLessThanOrEqual(20);
    const ids = orders.map((o) => o.orderId);
    const owners = await db.query<RowDataPacket[]>(`SELECT id, shopId, channel FROM \`order\` WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    expect(owners.every((o) => o.shopId === A.shopId && o.channel === 'shopify')).toBe(true);
    for (let i = 1; i < orders.length; i++) {
      expect(new Date(orders[i - 1].createdAt).getTime()).toBeGreaterThanOrEqual(new Date(orders[i].createdAt).getTime());
    }
    expect(Object.keys(orders[0]).sort()).toEqual(['createdAt', 'currency', 'openUrl', 'orderId', 'requitalOrderNumber', 'shopifyOrderName', 'status', 'syncStatus', 'total']);
    expect(orders[0].openUrl).toMatch(new RegExp(`/orders/${orders[0].orderId}$`));
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/Layla|buyer@example\.com|\+971500001111|Villa 9/);
    // Store B sees only its own (none of A's).
    const rb = await request(server()).get('/shopify/app/orders').set('Authorization', bearer(B.domain)).expect(200);
    const bIds = (rb.body as { orders: AppOrder[] }).orders.map((o) => o.orderId);
    expect(bIds.some((id) => ids.includes(id))).toBe(false);
  });

  it('App Home recent orders: sync status follows the write-backs, an unlinked store gets 404, a bad token 401', async () => {
    const r = await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain)).expect(200);
    const target = (r.body as { orders: AppOrder[] }).orders[0];
    const status = async () =>
      ((await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain)).expect(200)).body as { orders: AppOrder[] }).orders.find((o) => o.orderId === target.orderId)?.syncStatus;
    // Rows inserted here are never due (nextAttemptAt a year ahead) and are
    // removed in finally: a global write-back run in another test must never
    // pick one up.
    const later = new Date(Date.now() + 365 * 86_400_000);
    await db.execute(`DELETE FROM shopifywriteback WHERE orderId = ?`, [target.orderId]);
    try {
      expect(await status()).toBe('none');
      await db.execute(`INSERT INTO shopifywriteback (shopId, orderId, kind, status, nextAttemptAt) VALUES (?, ?, 'fulfill', 'pending', ?)`, [A.shopId, target.orderId, later]);
      expect(await status()).toBe('pending');
      await db.execute(`UPDATE shopifywriteback SET status = 'synced' WHERE orderId = ?`, [target.orderId]);
      expect(await status()).toBe('synced');
      await db.execute(`INSERT INTO shopifywriteback (shopId, orderId, kind, status, nextAttemptAt) VALUES (?, ?, 'cancel', 'failed', ?)`, [A.shopId, target.orderId, later]);
      expect(await status()).toBe('not_synced');
    } finally {
      await db.execute(`DELETE FROM shopifywriteback WHERE orderId = ?`, [target.orderId]);
    }
    await request(server()).get('/shopify/app/orders').set('Authorization', bearer(`unlinked-${runId}.myshopify.com`)).expect(404);
    const bad = await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain, {}, 'wrong-secret')).expect(401);
    expect(bad.headers['x-shopify-retry-invalid-session-request']).toBe('1');
  });

  it('App Home recent orders: each view is written to the customer data access log for that shop, with the Shopify user; a refusal is not', async () => {
    const count = async (shopId: number) =>
      Number(((await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM customerdataaccess WHERE shopId = ? AND resourceType = 'shopify_app_orders'`, [shopId]))[0]).n);
    const beforeA = await count(A.shopId);
    const beforeB = await count(B.shopId);
    await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain, { sub: '777001' })).expect(200);
    expect(await count(A.shopId)).toBe(beforeA + 1);
    expect(await count(B.shopId)).toBe(beforeB);
    const [row] = await db.query<RowDataPacket[]>(
      `SELECT actorType, userId, externalUserId, resourceId, detail FROM customerdataaccess WHERE shopId = ? AND resourceType = 'shopify_app_orders' ORDER BY id DESC LIMIT 1`,
      [A.shopId],
    );
    expect(row).toMatchObject({ actorType: 'shopify_app', userId: null, externalUserId: '777001', resourceId: null, detail: null });
    await request(server()).get('/shopify/app/orders').set('Authorization', bearer(A.domain, {}, 'wrong-secret')).expect(401);
    await request(server()).get('/shopify/app/orders').set('Authorization', bearer(`unlinked-${runId}.myshopify.com`)).expect(404);
    expect(await count(A.shopId)).toBe(beforeA + 1);
  });

  it('the backfill reads the customer from defaultEmailAddress / defaultPhoneNumber', async () => {
    const svc = app.get(ShopifyBackfillService);
    await db.execute(
      `UPDATE shopifystore SET backfillStatus = 'running', backfillCursor = NULL, backfillNextAt = NULL, backfillError = NULL WHERE shopId = ?`,
      [A.shopId],
    );
    const o = gqlOrder(393) as Record<string, unknown>;
    o.customer = { id: 'gid://shopify/Customer/8393', firstName: 'Noor', lastName: 'Q', defaultEmailAddress: { emailAddress: 'noor@example.com' }, defaultPhoneNumber: { phoneNumber: '+971500008393' } };
    fake.backfillPages = [[o]];
    await svc.runPage(A.shopId);
    const imported = await orderFor(A, 393);
    expect(imported).toMatchObject({ customerEmail: 'noor@example.com', customerPhone: '+971500008393' });
    const q = fake.graphqlCalls('query Backfill').at(-1);
    expect(String(q?.body.query)).toContain('defaultEmailAddress { emailAddress }');
  });

  // ---------------------------------------------------------------- compliance
  // Privacy deletions keep the order and remove the personal data on it.
  const PERSONAL = ['customerName', 'customerPhone', 'customerEmail', 'customerAddress', 'area', 'deliveryNotes', 'receiverName', 'receiverPhone', 'receiverMessage'] as const;
  const KEPT = ['total', 'deliveryFee', 'taxAmount', 'discountAmount', 'status', 'paymentStatus', 'paymentMethod', 'shopOrderNumber', 'currency', 'createdAt', 'channel', 'source'] as const;
  async function orderRow(id: number): Promise<Record<string, unknown>> {
    const rows = await db.query<RowDataPacket[]>(`SELECT * FROM \`order\` WHERE id = ?`, [id]);
    return rows[0] as Record<string, unknown>;
  }
  async function itemsOf(id: number) {
    return (await db.query<RowDataPacket[]>(`SELECT productName, variantLabel, quantity, priceAtPurchase, taxAmount FROM orderitem WHERE orderId = ? ORDER BY id`, [id]))
      .map((r) => ({ ...r }));
  }
  function privacyOrder(id: number, customerId: number, phone: string) {
    return restOrder({
      id,
      note: 'Leave it with the guard',
      note_attributes: [{ name: 'Card message', value: 'Happy birthday Mona' }],
      email: `p${id}@example.com`,
      customer: { id: customerId, first_name: 'Mona', last_name: `P${customerId}`, email: `c${customerId}@example.com`, phone },
      shipping_address: { first_name: 'Sara', last_name: 'Receiver', address1: `Villa ${id}`, city: 'Dubai', country: 'United Arab Emirates', phone: '+971500003333' },
    });
  }

  it('customers/redact: exactly the personal fields on exactly that customer\'s Shopify orders; money, lines and other shops untouched; repeat is harmless', async () => {
    await db.execute(`UPDATE outlet SET whatsapp = '+971500009999' WHERE id = ?`, [A.outletId]);
    await webhook(A, 'orders/create', privacyOrder(301, 9301, '+971500003301'));
    await webhook(A, 'orders/create', privacyOrder(302, 9301, '+971500003301'));
    await webhook(A, 'orders/create', privacyOrder(303, 9303, '+971500003303')); // another Shopify customer
    await webhook(B, 'orders/create', privacyOrder(301, 9301, '+971500003301')); // same ids in ANOTHER shop
    const a301 = await orderFor(A, 301);
    const a302 = await orderFor(A, 302);
    const a303 = await orderFor(A, 303);
    const b301 = await orderFor(B, 301);
    expect(a301.receiverName).toBe('Sara Receiver');
    expect(a301.customerId).toBe(a302.customerId);
    const customerId = a301.customerId as number;
    // A website (staff) order in the same shop, other customer: never touched.
    const web = await request(server()).post('/orders').set(auth(A))
      .send({ outletId: A.outletId, orderType: 'delivery', customerName: 'Website Buyer', customerPhone: '0500003399', customerAddress: '2 Web St', deliveryFee: 5, deliveryNotes: 'web note', items: [{ productId: A.productId, quantity: 1 }] })
      .expect(201);
    const webId = (web.body as { id: number }).id;
    const webBefore = await orderRow(webId);
    await request(server()).post('/invoices').set(auth(A)).send({ orderId: a301.id, type: 'INVOICE' }).expect(201);

    // A driver's delivery photo on the order to be redacted, and one on another's.
    const proofKey = (o: Record<string, unknown>) => `delivery-proof/shop-${A.shopId}/${o.id as number}-x.jpg`;
    const driver = await db.execute(`INSERT INTO driver (shopId, outletId, name, phone, updatedAt) VALUES (?, ?, 'D', '0500000000', NOW())`, [A.shopId, A.outletId]);
    const run = await db.execute(`INSERT INTO deliveryrun (shopId, outletId, driverId, runDate, updatedAt) VALUES (?, ?, ?, CURDATE(), NOW())`, [A.shopId, A.outletId, driver.insertId]);
    for (const o of [a301, a303]) {
      await db.execute(`INSERT INTO deliveryrunstop (shopId, runId, orderId, position, status, proofPhotoKey, updatedAt) VALUES (?, ?, ?, ?, 'delivered', ?, NOW())`, [A.shopId, run.insertId, o.id, o.id, proofKey(o)]);
    }
    const photoKeyOf = async (id: unknown) => (await db.query<RowDataPacket[]>(`SELECT proofPhotoKey FROM deliveryrunstop WHERE orderId = ?`, [id as number]))[0].proofPhotoKey as string | null;

    const before301 = await orderRow(a301.id as number);
    const items301 = await itemsOf(a301.id as number);
    const name301 = String((await db.query<RowDataPacket[]>(`SELECT orderName FROM shopifyorderinfo WHERE orderId = ?`, [a301.id]))[0].orderName);
    const b301Before = await orderRow(b301.id as number);
    const a303Before = await orderRow(a303.id as number);

    // data_request: the alert names the orders by number only.
    await webhook(A, 'customers/data_request', { shop_id: 1, shop_domain: A.domain, orders_requested: [301], customer: { id: 9301 }, data_request: { id: 'REQ301' } });
    const dr = await db.query<RowDataPacket[]>(`SELECT \`after\` FROM auditlog WHERE shopId = ? AND action = 'shopify.customer_data_request' ORDER BY id DESC LIMIT 1`, [A.shopId]);
    const drAfter = (typeof dr[0].after === 'string' ? JSON.parse(dr[0].after) : dr[0].after) as { orderNumbers: number[] };
    expect(drAfter.orderNumbers).toEqual([Number(a301.shopOrderNumber), Number(a302.shopOrderNumber)].sort((x, y) => x - y));
    const job = await db.query<RowDataPacket[]>(`SELECT payload FROM job WHERE shopId = ? AND idempotencyKey LIKE 'shopify:%:data-request:REQ301'`, [A.shopId]);
    const rawPayload: unknown = job[0].payload;
    const parsedPayload = (typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload) as { body: string };
    const body = String(parsedPayload.body);
    expect(body).toContain(`#${a301.shopOrderNumber} (Shopify ${name301})`);
    expect(body).toContain(`#${a302.shopOrderNumber}`);
    for (const personal of ['Mona', '+971500003301', 'p301@example.com', 'Villa 301', 'Sara']) expect(body).not.toContain(personal);

    // The redact itself (302 is found through the Shopify customer id).
    await webhook(A, 'customers/redact', { shop_id: 1, shop_domain: A.domain, customer: { id: 9301, email: 'c9301@example.com' }, orders_to_redact: [301] });
    for (const o of [a301, a302]) {
      const r = await orderRow(o.id as number);
      expect(PERSONAL.map((k) => r[k])).toEqual(['', '', null, '', null, null, null, null, null]);
      expect([r.dropoffLatitude, r.dropoffLongitude]).toEqual([null, null]);
      const info = (await db.query<RowDataPacket[]>(`SELECT noteAttributes, shopifyCustomerId, customerDataRemovedAt, orderName FROM shopifyorderinfo WHERE orderId = ?`, [o.id]))[0];
      expect([info.noteAttributes, info.shopifyCustomerId]).toEqual([null, null]);
      expect(info.customerDataRemovedAt).not.toBeNull();
      expect(info.orderName).not.toBeNull();
    }
    const after301 = await orderRow(a301.id as number);
    expect(KEPT.map((k) => String(after301[k]))).toEqual(KEPT.map((k) => String(before301[k])));
    expect(await itemsOf(a301.id as number)).toEqual(items301);
    // The frozen invoice no longer carries the customer either; its money is unchanged.
    const inv = (await db.query<RowDataPacket[]>(`SELECT total, snapshotJson FROM invoice WHERE orderId = ? AND type = 'INVOICE'`, [a301.id]))[0];
    const snap = (typeof inv.snapshotJson === 'string' ? JSON.parse(inv.snapshotJson) : inv.snapshotJson) as Record<string, unknown>;
    expect([snap.customerName, snap.customerPhone, snap.customerEmail, snap.customerAddress, snap.receiverName, snap.receiverPhone, snap.area]).toEqual(['', '', null, '', null, null, null]);
    expect(JSON.stringify(snap)).not.toMatch(/Mona|Sara|p301@|\+971500003301/);
    // The customer existed only because of these imports: anonymised.
    const cust = (await db.query<RowDataPacket[]>(`SELECT name, phone, email FROM customer WHERE id = ?`, [customerId]))[0];
    expect(cust.name).toBe('Deleted User');
    expect(String(cust.phone)).toMatch(/^DELETED-/);
    // The admin order view says so.
    const panel = await request(server()).get(`/shopify/orders/${a301.id}`).set(auth(A)).expect(200);
    expect((panel.body as { customerDataRemovedAt: string | null }).customerDataRemovedAt).not.toBeNull();
    // The delivery photo goes too, its file through the queue; another order keeps its own.
    expect(await photoKeyOf(a301.id)).toBeNull();
    expect(await photoKeyOf(a303.id)).toBe(proofKey(a303));
    expect(await db.query<RowDataPacket[]>(`SELECT id FROM job WHERE idempotencyKey = ?`, [`proof-delete:${proofKey(a301)}`])).toHaveLength(1);
    // Untouched: another Shopify customer, the website order, the same ids in shop B.
    expect(await orderRow(a303.id as number)).toEqual(a303Before);
    expect(await orderRow(webId)).toEqual(webBefore);
    expect(await orderRow(b301.id as number)).toEqual(b301Before);
    const bInfo = (await db.query<RowDataPacket[]>(`SELECT customerDataRemovedAt FROM shopifyorderinfo WHERE orderId = ?`, [b301.id]))[0];
    expect(bInfo.customerDataRemovedAt).toBeNull();
    // The audit row holds counts and numbers, no personal values.
    const red = await db.query<RowDataPacket[]>(`SELECT \`after\` FROM auditlog WHERE shopId = ? AND action = 'shopify.customer_redacted' ORDER BY id DESC LIMIT 1`, [A.shopId]);
    expect(JSON.stringify(red[0].after)).not.toMatch(/Mona|Sara|@example|\+9715/);

    // A repeated request is harmless: nothing changes, the marker keeps its first time.
    const markedAt = (await db.query<RowDataPacket[]>(`SELECT customerDataRemovedAt FROM shopifyorderinfo WHERE orderId = ?`, [a301.id]))[0].customerDataRemovedAt as Date;
    const snapshotAfter = await orderRow(a301.id as number);
    await webhook(A, 'customers/redact', { shop_id: 1, shop_domain: A.domain, customer: { id: 9301 }, orders_to_redact: [301, 302] });
    expect(await orderRow(a301.id as number)).toEqual(snapshotAfter);
    const markedAgain = (await db.query<RowDataPacket[]>(`SELECT customerDataRemovedAt FROM shopifyorderinfo WHERE orderId = ?`, [a301.id]))[0].customerDataRemovedAt as Date;
    expect(markedAgain.getTime()).toBe(markedAt.getTime());
    expect(await orderRow(b301.id as number)).toEqual(b301Before);

    // A later orders/updated for a redacted order never writes the personal data back.
    await webhook(A, 'orders/updated', { ...privacyOrder(301, 9301, '+971500003301'), updated_at: '2026-11-25T10:00:00Z', total_price: '126.00' });
    const upd = await orderRow(a301.id as number);
    expect(PERSONAL.map((k) => upd[k])).toEqual(['', '', null, '', null, null, null, null, null]);
    const updInfo = (await db.query<RowDataPacket[]>(`SELECT noteAttributes FROM shopifyorderinfo WHERE orderId = ?`, [a301.id]))[0];
    expect(updInfo.noteAttributes).toBeNull();
  });

  it('customers/redact keeps the record of a customer who also ordered outside Shopify; only the Shopify order is anonymised', async () => {
    await webhook(A, 'orders/create', privacyOrder(304, 9304, '+971500003304'));
    const shop304 = await orderFor(A, 304);
    const customerId = shop304.customerId as number;
    // The same person then orders by a custom (staff) order: matched by phone.
    const custom = await request(server()).post('/orders').set(auth(A))
      .send({ outletId: A.outletId, orderType: 'delivery', customerName: 'Mona Mixed', customerPhone: '+971500003304', customerAddress: '4 Custom St', deliveryFee: 5, items: [{ productId: A.productId, quantity: 1 }] })
      .expect(201);
    const customId = (custom.body as { id: number }).id;
    expect((await orderRow(customId)).customerId).toBe(customerId);
    const customBefore = await orderRow(customId);
    const custBefore = (await db.query<RowDataPacket[]>(`SELECT name, phone, email FROM customer WHERE id = ?`, [customerId]))[0];

    await webhook(A, 'customers/redact', { shop_id: 1, shop_domain: A.domain, customer: { id: 9304 }, orders_to_redact: [304] });
    const r = await orderRow(shop304.id as number);
    expect(PERSONAL.map((k) => r[k])).toEqual(['', '', null, '', null, null, null, null, null]);
    expect(r.customerId).toBeNull(); // unlinked from the kept record
    expect((await db.query<RowDataPacket[]>(`SELECT name, phone, email FROM customer WHERE id = ?`, [customerId]))[0]).toEqual(custBefore);
    expect(await orderRow(customId)).toEqual(customBefore);
    const red = await db.query<RowDataPacket[]>(`SELECT \`after\` FROM auditlog WHERE shopId = ? AND action = 'shopify.customer_redacted' ORDER BY id DESC LIMIT 1`, [A.shopId]);
    const after = (typeof red[0].after === 'string' ? JSON.parse(red[0].after) : red[0].after) as { customersAnonymised: number; customersKept: number };
    expect([after.customersAnonymised, after.customersKept]).toEqual([0, 1]);
  });

  it('customers/data_request is logged and the merchant told; customers/redact scrubs that customer', async () => {
    await webhook(A, 'customers/data_request', { shop_id: 1, shop_domain: A.domain, orders_requested: [101], customer: { id: 7101 }, data_request: { id: 9 } });
    const audit = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM auditlog WHERE shopId = ? AND action = 'shopify.customer_data_request' AND JSON_UNQUOTE(JSON_EXTRACT(\`after\`, '$.requestId')) = '9'`, [A.shopId]);
    expect(Number(audit[0].n)).toBe(1);
    // A body naming another store than the header is refused.
    const mism = await webhook(A, 'customers/redact', { shop_domain: B.domain, customer: { id: 1 }, orders_to_redact: [] });
    expect(mism.res.status).toBe(401);

    const o = await orderFor(A, 102);
    await webhook(A, 'customers/redact', { shop_id: 1, shop_domain: A.domain, customer: { id: 7102, email: 'buyer@example.com' }, orders_to_redact: [102] });
    const r = await orderFor(A, 102);
    expect([r.customerName, r.customerPhone, r.customerAddress, r.customerEmail, r.deliveryNotes]).toEqual(['', '', '', null, null]);
    expect(r.total).toBe(o.total);
    const attrs = await db.query<RowDataPacket[]>(`SELECT noteAttributes FROM shopifyorderinfo WHERE orderId = ?`, [r.id]);
    expect(attrs[0].noteAttributes).toBeNull();
  });

  it('app/uninstalled disconnects and keeps the orders; shop/redact removes the connection data', async () => {
    const count = async () => Number((await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ? AND channel = 'shopify'`, [A.shopId]))[0].n);
    const before = await count();
    await webhook(A, 'app/uninstalled', { id: 1, domain: A.domain });
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect((st.body as { store: { status: string } }).store.status).toBe('disconnected');
    expect(await count()).toBe(before);
    // An order webhook after uninstall is acknowledged and ignored.
    const late = await webhook(A, 'orders/create', restOrder({ id: 170 }));
    expect(late.res.status).toBe(200);
    expect(await orderFor(A, 170)).toBeUndefined();
    const nonShopify = async () => db.query<RowDataPacket[]>(`SELECT * FROM \`order\` WHERE shopId = ? AND (channel IS NULL OR channel <> 'shopify') ORDER BY id`, [A.shopId]);
    const shopB = async () => db.query<RowDataPacket[]>(`SELECT * FROM \`order\` WHERE shopId = ? ORDER BY id`, [B.shopId]);
    const money = async () => db.query<RowDataPacket[]>(
      `SELECT o.id, o.total, o.deliveryFee, o.taxAmount, o.status, o.paymentStatus, o.shopOrderNumber, o.createdAt,
              (SELECT GROUP_CONCAT(CONCAT(productName, 'x', quantity, '@', priceAtPurchase) ORDER BY id) FROM orderitem WHERE orderId = o.id) AS itemLines
         FROM \`order\` o WHERE o.shopId = ? AND o.channel = 'shopify' ORDER BY o.id`,
      [A.shopId],
    );
    const nonShopifyBefore = await nonShopify();
    const shopBBefore = await shopB();
    const moneyBefore = await money();
    expect(nonShopifyBefore.length).toBeGreaterThan(0);
    await webhook(A, 'shop/redact', { shop_id: 1, shop_domain: A.domain });
    // EVERY order imported from that store lost its personal data and is marked; money and lines kept.
    const imported = await db.query<RowDataPacket[]>(
      `SELECT o.customerName, o.customerPhone, o.customerEmail, o.customerAddress, o.deliveryNotes, o.receiverName, o.receiverPhone, si.customerDataRemovedAt, si.noteAttributes
         FROM \`order\` o JOIN shopifyorderinfo si ON si.orderId = o.id WHERE o.shopId = ? AND o.channel = 'shopify'`,
      [A.shopId],
    );
    expect(imported.length).toBe(before);
    for (const r of imported) {
      expect([r.customerName, r.customerPhone, r.customerEmail, r.customerAddress, r.deliveryNotes, r.receiverName, r.receiverPhone, r.noteAttributes]).toEqual(['', '', null, '', null, null, null, null]);
      expect(r.customerDataRemovedAt).not.toBeNull();
    }
    expect(await money()).toEqual(moneyBefore);
    // Website and custom orders of A, and everything in B, are exactly as they were.
    expect(await nonShopify()).toEqual(nonShopifyBefore);
    expect(await shopB()).toEqual(shopBBefore);
    const audit = await db.query<RowDataPacket[]>(`SELECT \`after\` FROM auditlog WHERE shopId = ? AND action = 'shopify.shop_redacted' ORDER BY id DESC LIMIT 1`, [A.shopId]);
    expect(JSON.stringify(audit[0].after)).not.toMatch(/Layla|Mona|Sara|@example|\+9715/);
    // Repeated: harmless.
    const again = await money();
    await webhook(A, 'shop/redact', { shop_id: 1, shop_domain: A.domain });
    expect(await money()).toEqual(again);
    expect(await nonShopify()).toEqual(nonShopifyBefore);
    const conn = await db.query<RowDataPacket[]>(`SELECT credentials, enabled FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]);
    expect(conn[0].credentials).toBeNull();
    const store = await db.query<RowDataPacket[]>(`SELECT redactedAt, shopName, scopes FROM shopifystore WHERE shopId = ?`, [A.shopId]);
    expect(store[0].redactedAt).not.toBeNull();
    expect([store[0].shopName, store[0].scopes]).toEqual([null, null]);
    const payloads = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelinboundevent e JOIN channelconnection c ON c.id = e.connectionId
        WHERE c.shopId = ? AND c.provider = 'shopify' AND e.payload IS NOT NULL`,
      [A.shopId],
    );
    expect(Number(payloads[0].n)).toBe(0);
    expect(await count()).toBe(before);
    // Shop B is untouched by A's redact.
    const b = await db.query<RowDataPacket[]>(`SELECT status FROM shopifystore WHERE shopId = ?`, [B.shopId]);
    expect(b[0].status).toBe('connected');
  });

  it('never leaves Shopify rows on the marketplace desk or generic connection routes', async () => {
    const desk = await request(server()).get('/channels/orders').set(auth(B)).expect(200);
    expect((desk.body as { data: { provider: string }[] }).data.every((x) => x.provider !== 'shopify')).toBe(true);
    const conns = await request(server()).get('/channels/connections').set(auth(B));
    if (conns.status === 200) {
      expect((conns.body as { provider: string }[]).every((x) => x.provider !== 'shopify')).toBe(true);
    }
  });
});
