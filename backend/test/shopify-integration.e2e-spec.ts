import 'dotenv/config';
import { createHmac } from 'crypto';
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
import { verifySignupEmail } from './helpers/verify-signup-email';

jest.setTimeout(180000);

// Shopify integration, end to end against the real AppModule and DB. EVERY
// Shopify HTTP call goes to the in-process fake below (ShopifyHttp refuses to
// send anything under NODE_ENV=test without one): no test ever reaches a store.
const SECRET = 'test-shopify-app-secret';
const API_KEY = 'test-shopify-api-key';

interface Call { url: string; body: Record<string, unknown> }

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

  fetch: FetchLike = (url, init) => Promise.resolve(this.answer(url, init));

  private answer(url: string, init: { body?: string }) {
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    this.calls.push({ url, body });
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
    const q = typeof body.query === 'string' ? body.query : '';
    const cost = { requestedQueryCost: 50, actualQueryCost: 20, throttleStatus: { currentlyAvailable: this.lowCost ? 60 : 1900, restoreRate: 100 } };
    if (q.includes('shop { name }')) return res(200, { data: { shop: { name: 'Fake Florist' } }, extensions: { cost } });
    if (q.includes('webhookSubscriptionCreate')) return res(200, { data: { webhookSubscriptionCreate: { webhookSubscription: { id: 'w' }, userErrors: [] } } });
    if (q.includes('query Backfill')) {
      const page = this.backfillPages.shift() ?? [];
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

  async function connect(s: Shop): Promise<string> {
    const res = await request(server()).post('/shopify/connect').set(auth(s)).send({ shopDomain: s.domain }).expect(201);
    const url = new URL((res.body as { authorizeUrl: string }).authorizeUrl);
    const state = url.searchParams.get('state')!;
    const params: Record<string, string> = { code: `code${runId}`, shop: s.domain, state, timestamp: '1700000000' };
    const cb = await request(server()).get('/shopify/oauth/callback').query({ ...params, hmac: queryHmac(params) }).expect(302);
    return cb.headers.location;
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
  it('is invisible and refuses to connect while the flag is off (default)', async () => {
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect(st.body).toEqual({ enabled: false, available: false, store: null });
    await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: A.domain }).expect(403);
  });

  it('answers 503 with a clear message when the platform config is missing', async () => {
    await flag(A, true);
    const key = process.env.SHOPIFY_API_SECRET;
    delete process.env.SHOPIFY_API_SECRET;
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    expect((st.body as { available: boolean }).available).toBe(false);
    const r = await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: A.domain }).expect(503);
    expect(String((r.body as { message: string }).message)).toMatch(/not available yet/i);
    process.env.SHOPIFY_API_SECRET = key;
  });

  // ---------------------------------------------------------------- OAuth
  it('rejects a store address that is not *.myshopify.com', async () => {
    for (const bad of ['https://evil.com', 'shop.example.com', 'a..myshopify.com', 'x.myshopify.com.evil.com', '']) {
      await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: bad }).expect(400);
    }
  });

  it('only an admin may start a connection', async () => {
    const email = `viewer-${runId}@test.com`;
    const created = await request(server()).post('/auth/branch-users').set(auth(A)).send({ name: 'V', email, password: 'password123', role: 'viewer' });
    expect([200, 201]).toContain(created.status);
    const login = await request(server()).post('/auth/login').send({ email, password: 'password123' });
    expect([200, 201]).toContain(login.status);
    const viewer = { Authorization: `Bearer ${(login.body as { accessToken: string }).accessToken}` };
    await request(server()).post('/shopify/connect').set(viewer).send({ shopDomain: A.domain }).expect(403);
    await request(server()).post('/shopify/disconnect').set(viewer).expect(403);
  });

  it('refuses a callback with a bad HMAC, a different store, a reused or expired state', async () => {
    const start = await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: A.domain }).expect(201);
    const url = new URL((start.body as { authorizeUrl: string }).authorizeUrl);
    expect(url.host).toBe(A.domain);
    expect(url.searchParams.get('client_id')).toBe(API_KEY);
    expect(url.searchParams.get('redirect_uri')).toBe('https://api.example.test/shopify/oauth/callback');
    expect(url.searchParams.get('scope')).toBe('write_orders,write_merchant_managed_fulfillment_orders');
    const state = url.searchParams.get('state')!;
    // Only the hash of the state is stored.
    const raw = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM shopifyoauthstate WHERE stateHash = ?`, [state]);
    expect(Number(raw[0].n)).toBe(0);

    const base = { code: 'abc', shop: A.domain, state, timestamp: '1' };
    const bad = await request(server()).get('/shopify/oauth/callback').query({ ...base, hmac: 'f'.repeat(64) }).expect(302);
    expect(bad.headers.location).toMatch(/shopify=invalid/);
    // Another store (signed correctly) with A's state.
    const other = { ...base, shop: B.domain };
    const wrong = await request(server()).get('/shopify/oauth/callback').query({ ...other, hmac: queryHmac(other) }).expect(302);
    expect(wrong.headers.location).toMatch(/shopify=invalid/);
    // A non-myshopify host, signed: still refused, and nothing was called.
    const evil = { ...base, shop: 'evil.com' };
    const ev = await request(server()).get('/shopify/oauth/callback').query({ ...evil, hmac: queryHmac(evil) }).expect(302);
    expect(ev.headers.location).toMatch(/shopify=invalid/);
    expect(fake.calls.length).toBe(0);
    // Expired.
    await db.execute(`UPDATE shopifyoauthstate SET expiresAt = ? WHERE shopId = ?`, [new Date(Date.now() - 1000), A.shopId]);
    const exp = await request(server()).get('/shopify/oauth/callback').query({ ...base, hmac: queryHmac(base) }).expect(302);
    expect(exp.headers.location).toMatch(/shopify=expired/);
    expect(fake.calls.length).toBe(0);
  });

  it('connects: token stored encrypted, webhooks registered, backfill started; state is single use', async () => {
    const start = await request(server()).post('/shopify/connect').set(auth(A)).send({ shopDomain: A.domain }).expect(201);
    const state = new URL((start.body as { authorizeUrl: string }).authorizeUrl).searchParams.get('state')!;
    const params = { code: 'goodcode', shop: A.domain, state, timestamp: '2' };
    const cb = await request(server()).get('/shopify/oauth/callback').query({ ...params, hmac: queryHmac(params) }).expect(302);
    expect(cb.headers.location).toMatch(/\/settings\/integrations\/sales-channels\?shopify=connected$/);
    const conn = await db.query<RowDataPacket[]>(`SELECT * FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`, [A.shopId]);
    expect(conn[0].enabled).toBeTruthy();
    expect(conn[0].routingKey).toBe(`shopify:${A.domain}`);
    expect(String(conn[0].credentials)).not.toContain('shpat_');
    expect(String(conn[0].credentials)).not.toContain('shprt_');
    expect(fake.graphqlCalls('webhookSubscriptionCreate')).toHaveLength(5);
    const st = await request(server()).get('/shopify/status').set(auth(A)).expect(200);
    const store = (st.body as { store: { status: string; shopName: string; backfill: { status: string } } }).store;
    expect(store.status).toBe('connected');
    expect(store.shopName).toBe('Fake Florist');
    expect(store.backfill.status).toBe('running');
    expect(JSON.stringify(st.body)).not.toMatch(/shpat_|shprt_/);
    const again = await request(server()).get('/shopify/oauth/callback').query({ ...params, hmac: queryHmac(params) }).expect(302);
    expect(again.headers.location).toMatch(/shopify=expired/);
    // Stop the first backfill; a later test drives its own.
    await db.execute(`UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId = ?`, [A.shopId]);
  });

  it('refuses to connect a store another Requital shop holds', async () => {
    await flag(B, true);
    const r = await request(server()).post('/shopify/connect').set(auth(B)).send({ shopDomain: A.domain }).expect(409);
    expect(String((r.body as { message: string }).message)).toMatch(/another Requital account/);
    expect(await connect(B)).toMatch(/shopify=connected/);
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
    expect(o.total).toMatch(/^125\.0+$/);
    expect(o.deliveryFee).toMatch(/^25\.0+$/);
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
    // Not due yet: the tick does nothing.
    expect(await svc.runDue()).toBe(0);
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
    // Reconnect restores it.
    expect(await connect(A)).toMatch(/shopify=connected/);
    await db.execute(`UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId = ?`, [A.shopId]);
  });

  // ---------------------------------------------------------------- compliance
  it('customers/data_request is logged and the merchant told; customers/redact scrubs that customer', async () => {
    await webhook(A, 'customers/data_request', { shop_id: 1, shop_domain: A.domain, orders_requested: [101], customer: { id: 7101 }, data_request: { id: 9 } });
    const audit = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM auditlog WHERE shopId = ? AND action = 'shopify.customer_data_request'`, [A.shopId]);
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
    await webhook(A, 'shop/redact', { shop_id: 1, shop_domain: A.domain });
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
