import 'dotenv/config';
import { generateKeyPairSync } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { NoonHttp, type NoonFetchLike } from '../src/noon/noon-http';
import { NoonApiClient } from '../src/noon/noon-api.client';
import { NoonSweepService } from '../src/noon/noon-sweep.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

// noon.com marketplace (FBPI). Every noon call is answered by an in-process
// fake (NoonHttp.useFetch); nothing leaves the machine.

jest.setTimeout(120000);

const body = <T>(res: Response) => res.body as T;

type Call = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
};

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_PEM = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString();
const KEY_ID = 'KEYID-abcdefgh-1234';
const PROJECT = 'PRJ42';
const WH = `WH${Date.now()}`;
const keyFile = JSON.stringify({
  key_id: KEY_ID,
  private_key: PRIVATE_PEM,
  project_code: PROJECT,
  channel_identifier: 'svc-x',
});

class FakeNoon {
  calls: Call[] = [];
  loginStatus = 200;
  rateLimitNext = 0;
  orders = new Map<string, unknown>();
  stock = new Map<string, number>();

  fetch: NoonFetchLike = async (url, init) => {
    await Promise.resolve();
    const u = new URL(url);
    const path = u.pathname;
    const parsed = init.body ? (JSON.parse(init.body) as unknown) : null;
    this.calls.push({
      method: init.method,
      path,
      headers: init.headers,
      body: parsed,
    });
    const json = (
      status: number,
      data: unknown,
      headers: Record<string, string> = {},
    ) => ({
      status,
      headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
      text: () => Promise.resolve(JSON.stringify(data)),
    });
    if (path === '/identity/public/v1/api/login') {
      if (this.loginStatus !== 200)
        return json(this.loginStatus, {
          code: 'UNAUTHENTICATED',
          message: 'bad key',
        });
      return json(
        200,
        {},
        { 'set-cookie': 'session=abc123; Path=/; HttpOnly' },
      );
    }
    if (this.rateLimitNext > 0) {
      this.rateLimitNext--;
      return json(
        429,
        { code: 'RATE_LIMITED' },
        { 'x-ratelimit-retry-after': '1' },
      );
    }
    if (path === '/identity/v1/whoami')
      return json(200, { project_code: PROJECT });
    if (path === '/warehouse-platform/v1/warehouses/list') {
      return json(200, {
        warehouses: [
          { warehouse_code: WH, display_name: 'Requital', is_active: true },
        ],
      });
    }
    if (path === '/content/v1/product/upsert')
      return json(200, { sku_parent: 'Z123PARENT' });
    if (path === '/content/v1/product/content/get') {
      return json(200, {
        overall_status: 'OVERALL_STATUS_INACTIVE',
        qc: {
          status: 'QC_STATUS_REJECTED',
          rejection_reasons: ['Image is blurry'],
        },
      });
    }
    if (path === '/pricing/v1/pricing/upsert') return json(200, {});
    if (path === '/stock/v1/stock-update') {
      const items = (
        parsed as { items: { partner_sku: string; qty: number }[] }
      ).items;
      for (const i of items) this.stock.set(i.partner_sku, i.qty);
      return json(200, {
        items: items.map((i) => ({ partner_sku: i.partner_sku, status: 'OK' })),
      });
    }
    if (path === '/stock/v1/stock-list')
      return json(200, {
        items: [...this.stock].map(([k, v]) => ({ partner_sku: k, qty: v })),
      });
    const m =
      /^\/fbpi\/v1\/fbpi-order\/([^/]+)\/(get|customer-details\/get)$/.exec(
        path,
      );
    if (m) {
      if (m[2] === 'get')
        return this.orders.has(m[1])
          ? json(200, this.orders.get(m[1]))
          : json(404, { code: 'NOT_FOUND' });
      return json(200, {
        first_name: 'Layla',
        last_name: 'Haddad',
        city: 'Dubai',
        administrative_division: 'Dubai',
      });
    }
    if (path === '/fbpi/v1/fbpi-order/update') return json(200, {});
    if (path === '/fbpi/v1/shipment/noon-logistics-awbs/get')
      return json(200, { awb_nrs: ['NOONAWB0001'] });
    if (path === '/fbpi/v1/shipment/create') return json(200, {});
    if (path === '/fbpi/v1/shipment/cancel') return json(200, {});
    if (path === '/fbpi/v1/fbpi-order/invoice/upload') return json(200, {});
    return json(404, { code: 'UNKNOWN' });
  };

  pathsSince(n: number) {
    return this.calls.slice(n).map((c) => c.path);
  }
}

describe('noon marketplace (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const fake = new FakeNoon();
  const runId = Date.now();
  const server = () => app.getHttpServer();
  type Shop = {
    token: string;
    shopId: number;
    outletId: number;
    productId: number;
    slug: string;
  };
  let A: Shop;
  let B: Shop;
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });

  async function makeShop(slug: string): Promise<Shop> {
    const signup = await request(server())
      .post('/auth/signup')
      .send({
        name: 'Noon Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    await verifySignupEmail(
      server(),
      body<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    const token = body<{ accessToken: string }>(signup).accessToken;
    const outlets = await request(server())
      .get('/outlets')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    const outletId = body<{ id: number }[]>(outlets)[0].id;
    const collection = await request(server())
      .post('/collections')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: 'General' })
      .expect(201);
    const product = await request(server())
      .post('/products')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        name: `Red Roses ${slug}`,
        price: 100,
        compareAtPrice: 120,
        thumbnail: 'https://example.com/x.jpg',
        sku: `NOON-${slug}`,
        trackInventory: true,
        collectionIds: [body<{ id: number }>(collection).id],
      })
      .expect(201);
    const productId = body<{ id: number }>(product).id;
    await request(server())
      .post('/products/stock/adjust')
      .set({ Authorization: `Bearer ${token}` })
      .send({ outletId, productId, delta: 10, reason: 'received' })
      .expect((r) => expect([200, 201]).toContain(r.status));
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    await db.execute(`UPDATE shop SET currency = 'AED' WHERE id = ?`, [
      Number(rows[0].id),
    ]);
    return { token, shopId: rows[0].id as number, outletId, productId, slug };
  }

  async function feature(s: Shop, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'noon_marketplace', ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [s.shopId, on ? 1 : 0],
    );
  }

  async function connect(s: Shop) {
    const res = await request(server())
      .put('/noon/key')
      .set(auth(s))
      .send({ keyFile, countries: ['ae'] })
      .expect(200);
    expect(body<{ ok: boolean }>(res).ok).toBe(true);
    await request(server())
      .put(`/noon/warehouses/${WH}`)
      .set(auth(s))
      .send({ outletId: s.outletId })
      .expect(200);
    const wh = await request(server())
      .post('/noon/webhook-credentials')
      .set(auth(s))
      .expect(201);
    return body<{ webhookPath: string; apiKey: string }>(wh);
  }

  function order(
    nr: string,
    sku: string,
    statuses: string[] = ['MP_ITEM_STATUS_CONFIRMED'],
  ) {
    return {
      fbpi_order_nr: nr,
      mp_code: 'noon',
      mp_order_nr: `N${nr}`,
      mp_country_code: 'ae',
      currency_code: 'AED',
      warehouse_code: WH,
      order_created_at: '2026-12-19T08:00:00Z',
      items: statuses.map((st, i) => ({
        mp_item_nr: `${nr}-${i + 1}`,
        partner_sku: sku,
        mp_status: st,
        integration_status: 'INTEGRATION_ITEM_STATUS_ACKNOWLEDGED',
        delivered_invoice_price: 110,
        estimated_shipping_date: '2026-12-20',
      })),
    };
  }

  const webhook = (path: string, apiKey: string | null, nr: string) =>
    request(server())
      .post(path)
      .set(apiKey ? { 'X-Api-Key': apiKey } : {})
      .send({
        event_schema_version: 1,
        event_type: 'FBPI::ORDER_SYNC',
        metadata: { message_id: `m-${nr}` },
        payload: { order_nr: nr },
      })
      .expect(200);

  beforeAll(async () => {
    process.env.NOON_MARKETPLACE_ENABLED = '1';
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
    app.get(NoonHttp).useFetch(fake.fetch);
    app.get(NoonApiClient).wait = async () => {};
    A = await makeShop(`noon-a-${runId}`);
    B = await makeShop(`noon-b-${runId}`);
    // The sweep runs over every connected shop; a long-lived local database can
    // hold connections from earlier runs, which would answer the fake too.
    await db.execute(
      `UPDATE noonconnection SET enabled = 0 WHERE shopId NOT IN (?, ?)`,
      [A.shopId, B.shopId],
    );
  });

  afterAll(async () => {
    delete process.env.NOON_MARKETPLACE_ENABLED;
    app.get(NoonHttp).useFetch(null);
    await app.close();
  });

  describe('switched off', () => {
    it('makes zero calls when the platform switch is off', async () => {
      await feature(A, true);
      process.env.NOON_MARKETPLACE_ENABLED = '0';
      try {
        const before = fake.calls.length;
        await request(server())
          .put('/noon/key')
          .set(auth(A))
          .send({ keyFile })
          .expect(404);
        await app.get(NoonSweepService).runOnce();
        expect(fake.calls.length).toBe(before);
      } finally {
        process.env.NOON_MARKETPLACE_ENABLED = '1';
      }
    });

    it('makes zero calls when the shop feature is off, even with a connection', async () => {
      await feature(A, true);
      const wh = await connect(A);
      await feature(A, false);
      try {
        const before = fake.calls.length;
        await request(server()).get('/noon/status').set(auth(A)).expect(200);
        await webhook(wh.webhookPath, wh.apiKey, 'OFF0001');
        await app.get(NoonSweepService).runOnce();
        expect(fake.calls.length).toBe(before);
        const rows = await db.query<RowDataPacket[]>(
          `SELECT id FROM noonorder WHERE shopId = ? AND orderNr = 'OFF0001'`,
          [A.shopId],
        );
        expect(rows).toHaveLength(0);
      } finally {
        await feature(A, true);
      }
    });
  });

  describe('connection and the key', () => {
    it('logs in with an RS256 JWT for the key and loads the warehouses', async () => {
      const n = fake.calls.length;
      const res = await request(server())
        .post('/noon/test')
        .set(auth(A))
        .expect(201);
      expect(body<{ ok: boolean }>(res).ok).toBe(true);
      const login = fake.calls
        .slice(n)
        .find((c) => c.path === '/identity/public/v1/api/login')!;
      const token = (
        login.body as { token: string; default_project_code: string }
      ).token;
      expect(
        (login.body as { default_project_code: string }).default_project_code,
      ).toBe(PROJECT);
      const [h, p] = token
        .split('.')
        .slice(0, 2)
        .map(
          (x) =>
            JSON.parse(Buffer.from(x, 'base64url').toString()) as Record<
              string,
              unknown
            >,
        );
      expect(h.alg).toBe('RS256');
      expect(p.sub).toBe(KEY_ID);
      expect(Math.abs(Number(p.iat) - Date.now() / 1000)).toBeLessThan(60);
      expect(login.headers['User-Agent']).toMatch(/Requital/);
      const after = fake.calls
        .slice(n)
        .find((c) => c.path === '/identity/v1/whoami')!;
      expect(after.headers.Cookie).toBe('session=abc123');
    });

    it('never returns, logs or stores the key in the clear (deep scan)', async () => {
      const responses = [
        await request(server()).get('/noon/status').set(auth(A)).expect(200),
        await request(server()).get('/noon/log').set(auth(A)).expect(200),
        await request(server()).post('/noon/test').set(auth(A)).expect(201),
      ];
      const audit = await db.query<RowDataPacket[]>(
        `SELECT * FROM auditlog WHERE shopId = ? AND action LIKE 'noon.%'`,
        [A.shopId],
      );
      const log = await db.query<RowDataPacket[]>(
        `SELECT * FROM noonsynclog WHERE shopId = ?`,
        [A.shopId],
      );
      const conn = await db.query<RowDataPacket[]>(
        `SELECT * FROM noonconnection WHERE shopId = ?`,
        [A.shopId],
      );
      const pemBody = PRIVATE_PEM.split('\n')[1];
      const haystack = JSON.stringify([
        responses.map((r): unknown => r.body),
        audit,
        log,
        conn,
      ]);
      expect(haystack).not.toContain(pemBody);
      expect(haystack).not.toContain('PRIVATE KEY');
      expect(haystack).not.toContain(KEY_ID);
      expect(body<{ keyIdLast4: string }>(responses[0]).keyIdLast4).toBe(
        '1234',
      );
    });

    it('trips the circuit breaker on a rejected key and calls nothing until a test succeeds', async () => {
      fake.loginStatus = 401;
      try {
        const res = await request(server())
          .post('/noon/test')
          .set(auth(A))
          .expect(201);
        expect(body<{ ok: boolean }>(res).ok).toBe(false);
        expect(
          body<{ status: string }>(
            await request(server())
              .get('/noon/status')
              .set(auth(A))
              .expect(200),
          ).status,
        ).toBe('credentials_rejected');
        const n = fake.calls.length;
        await app.get(NoonSweepService).runOnce();
        expect(fake.calls.length).toBe(n);
      } finally {
        fake.loginStatus = 200;
      }
      const ok = await request(server())
        .post('/noon/test')
        .set(auth(A))
        .expect(201);
      expect(body<{ ok: boolean }>(ok).ok).toBe(true);
    });

    it('backs off on 429 and pauses the shop when noon keeps limiting', async () => {
      fake.rateLimitNext = 1;
      const ok = await request(server())
        .post('/noon/test')
        .set(auth(A))
        .expect(201);
      expect(body<{ ok: boolean }>(ok).ok).toBe(true);
      fake.rateLimitNext = 10;
      const limited = await request(server())
        .post('/noon/test')
        .set(auth(A))
        .expect(201);
      expect(body<{ ok: boolean }>(limited).ok).toBe(false);
      const st = body<{ status: string; throttledUntil: string | null }>(
        await request(server()).get('/noon/status').set(auth(A)).expect(200),
      );
      expect(st.status).toBe('rate_limited');
      expect(st.throttledUntil).not.toBeNull();
      fake.rateLimitNext = 0;
      await request(server()).post('/noon/test').set(auth(A)).expect(201);
    });
  });

  describe('products, prices and stock', () => {
    it('saves the listing and sends the product payload', async () => {
      await request(server())
        .put(`/noon/products/${A.productId}`)
        .set(auth(A))
        .send({
          enabled: true,
          categoryCode: 'flowers_fresh',
          brand: 'Petals',
          attributes: { color: 'Red' },
          items: [{ variantId: null, partnerSku: `RR-${runId}` }],
        })
        .expect(200);
      const n = fake.calls.length;
      await request(server())
        .post(`/noon/products/${A.productId}/push`)
        .set(auth(A))
        .expect(201);
      const upsert = fake.calls
        .slice(n)
        .find((c) => c.path === '/content/v1/product/upsert')!;
      const b = upsert.body as {
        skus: { partner_sku: string }[];
        brand: string;
        category: string;
        attributes: Record<string, { values: { value: string }[] }>;
      };
      expect(b.skus[0].partner_sku).toBe(`RR-${runId}`);
      expect(b.brand).toBe('Petals');
      expect(b.category).toBe('flowers_fresh');
      expect(b.attributes.color.values[0].value).toBe('Red');
      const refreshed = await request(server())
        .post(`/noon/products/${A.productId}/refresh`)
        .set(auth(A))
        .expect(201);
      expect(
        body<{ reviewStatus: string; rejectionReasons: string[] }[]>(
          refreshed,
        )[0],
      ).toMatchObject({
        reviewStatus: 'rejected',
        rejectionReasons: ['Image is blurry'],
      });
    });

    it('prices: Requital price plus markup, compare-at as msrp, only changes resent', async () => {
      await request(server())
        .patch('/noon/settings')
        .set(auth(A))
        .send({ priceMarkup: { ae: 10 } })
        .expect(200);
      let n = fake.calls.length;
      await request(server())
        .post('/noon/sync/prices')
        .set(auth(A))
        .send({})
        .expect(201);
      const p = fake.calls
        .slice(n)
        .find((c) => c.path === '/pricing/v1/pricing/upsert')!;
      expect((p.body as { items: unknown[] }).items).toEqual([
        {
          partner_sku: `RR-${runId}`,
          country_code: 'ae',
          price: 110,
          msrp: 132,
          is_active: true,
        },
      ]);
      n = fake.calls.length;
      await request(server())
        .post('/noon/sync/prices')
        .set(auth(A))
        .send({})
        .expect(201);
      expect(fake.pathsSince(n)).not.toContain('/pricing/v1/pricing/upsert');
    });

    it('stock: the outlet quantity minus the buffer, absolute, only changes resent', async () => {
      await request(server())
        .patch('/noon/settings')
        .set(auth(A))
        .send({ stockBuffer: 2 })
        .expect(200);
      let n = fake.calls.length;
      await request(server())
        .post('/noon/sync/stock')
        .set(auth(A))
        .send({})
        .expect(201);
      const s = fake.calls
        .slice(n)
        .find((c) => c.path === '/stock/v1/stock-update')!;
      expect((s.body as { items: unknown[] }).items).toEqual([
        { warehouse_code: WH, partner_sku: `RR-${runId}`, qty: 8 },
      ]);
      n = fake.calls.length;
      await request(server())
        .post('/noon/sync/stock')
        .set(auth(A))
        .send({})
        .expect(201);
      expect(fake.pathsSince(n)).not.toContain('/stock/v1/stock-update');
    });
  });

  describe('orders', () => {
    let wh: { webhookPath: string; apiKey: string };
    beforeAll(async () => {
      const res = await request(server())
        .post('/noon/webhook-credentials')
        .set(auth(A))
        .expect(201);
      wh = body(res);
    });

    it('rejects a webhook without the right API key (same 200, nothing stored)', async () => {
      await webhook(wh.webhookPath, null, 'NOKEY1');
      await webhook(wh.webhookPath, 'wrong-key', 'NOKEY1');
      await webhook(
        '/noon/webhook/AAAAAAAAAAAAAAAAAAAAAAAA',
        wh.apiKey,
        'NOKEY1',
      );
      const rows = await db.query<RowDataPacket[]>(
        `SELECT id FROM noonorder WHERE orderNr = 'NOKEY1' AND shopId IN (?, ?)`,
        [A.shopId, B.shopId],
      );
      expect(rows).toHaveLength(0);
    });

    it('imports an order once however often noon sends it, holds stock and confirms it', async () => {
      fake.orders.set('ORD1001', order('ORD1001', `RR-${runId}`));
      await webhook(wh.webhookPath, wh.apiKey, 'ORD1001');
      await webhook(wh.webhookPath, wh.apiKey, 'ORD1001');
      await app.get(NoonSweepService).runOnce();
      await webhook(wh.webhookPath, wh.apiKey, 'ORD1001');
      await app.get(NoonSweepService).runOnce();
      const rows = await db.query<RowDataPacket[]>(
        `SELECT * FROM noonorder WHERE shopId = ? AND orderNr = 'ORD1001'`,
        [A.shopId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].state).toBe('imported');
      const orders = await db.query<RowDataPacket[]>(
        `SELECT * FROM \`order\` WHERE shopId = ? AND channel = 'noon'`,
        [A.shopId],
      );
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({
        source: 'noon',
        status: 'confirmed',
        customerName: 'Layla Haddad',
        customerPhone: '',
      });
      expect(Number(orders[0].total)).toBe(110);
      const stock = await db.query<RowDataPacket[]>(
        `SELECT ois.stockQuantity FROM outletingredientstock ois JOIN productingredient pi ON pi.ingredientId = ois.ingredientId
          WHERE pi.productId = ? AND ois.outletId = ?`,
        [A.productId, A.outletId],
      );
      expect(Number(stock[0].stockQuantity)).toBe(9);
    });

    it('shipment: a noon AWB, the shipment for the open items, the invoice PDF, then cancel', async () => {
      const ord = await db.query<RowDataPacket[]>(
        `SELECT orderId FROM noonorder WHERE shopId = ? AND orderNr = 'ORD1001'`,
        [A.shopId],
      );
      const orderId = ord[0].orderId as number;
      const n = fake.calls.length;
      const res = await request(server())
        .post(`/noon/order/${orderId}/shipment`)
        .set(auth(A))
        .send({ courier: 'noon' })
        .expect(201);
      const create = fake.calls
        .slice(n)
        .find((c) => c.path === '/fbpi/v1/shipment/create')!;
      expect(create.body).toMatchObject({
        warehouse_code: WH,
        fbpi_order_nr: 'ORD1001',
        awbs: [{ courier: 'noon', awb_nr: 'NOONAWB0001' }],
        items: [{ mp_item_nr: 'ORD1001-1' }],
      });
      expect(
        body<{ shipments: { status: string }[] }>(res).shipments[0].status,
      ).toBe('created');
      await request(server())
        .post(`/noon/order/${orderId}/shipment`)
        .set(auth(A))
        .send({ courier: 'noon' })
        .expect(409);
      const pdf = Buffer.from('%PDF-1.4\n% test\n').toString('base64');
      await request(server())
        .post(`/noon/order/${orderId}/invoice`)
        .set(auth(A))
        .send({ pdfBase64: pdf, invoiceNr: 'INV-0001', issuedAt: '2026-12-19' })
        .expect(201);
      const up = fake.calls.find(
        (c) => c.path === '/fbpi/v1/fbpi-order/invoice/upload',
      )!;
      expect(up.body).toMatchObject({
        fbpi_order_nr: 'ORD1001',
        invoice_nr: 'INV-0001',
        issued_at: '2026-12-19',
      });
      await request(server())
        .post(`/noon/order/${orderId}/invoice`)
        .set(auth(A))
        .send({
          pdfBase64: Buffer.from('<html>').toString('base64'),
          invoiceNr: 'INV-0002',
          issuedAt: '2026-12-19',
        })
        .expect(400);
      await request(server())
        .delete(`/noon/order/${orderId}/shipment`)
        .set(auth(A))
        .expect(200);
    });

    it('a staff cancel tells noon the open items are out of stock', async () => {
      fake.orders.set('ORD1002', order('ORD1002', `RR-${runId}`));
      await webhook(wh.webhookPath, wh.apiKey, 'ORD1002');
      await app.get(NoonSweepService).runOnce();
      const ord = await db.query<RowDataPacket[]>(
        `SELECT orderId FROM noonorder WHERE shopId = ? AND orderNr = 'ORD1002'`,
        [A.shopId],
      );
      await request(server())
        .post(`/orders/${ord[0].orderId}/cancel`)
        .set(auth(A))
        .send({})
        .expect((r) => expect([200, 201]).toContain(r.status));
      const n = fake.calls.length;
      await app.get(NoonSweepService).runOnce();
      const upd = fake.calls
        .slice(n)
        .find((c) => c.path === '/fbpi/v1/fbpi-order/update')!;
      expect(upd.body).toEqual({
        fbpi_order_nr: 'ORD1002',
        items: [
          {
            mp_item_nr: 'ORD1002-1',
            status: 'UPDATE_ORDER_REQUEST_ITEM_STATUS_OUT_OF_STOCK',
          },
        ],
      });
    });

    it('items and the delivery fee of a noon order are frozen', async () => {
      const ord = await db.query<RowDataPacket[]>(
        `SELECT orderId FROM noonorder WHERE shopId = ? AND orderNr = 'ORD1001'`,
        [A.shopId],
      );
      await request(server())
        .patch(`/orders/${ord[0].orderId}/delivery-fee`)
        .set(auth(A))
        .send({ deliveryFee: 5 })
        .expect(409);
    });
  });

  describe('tenant isolation', () => {
    it("shop B cannot read or act on shop A's noon order, product or outlet", async () => {
      await feature(B, true);
      await request(server())
        .put('/noon/key')
        .set(auth(B))
        .send({ keyFile, countries: ['ae'] })
        .expect(200);
      const ord = await db.query<RowDataPacket[]>(
        `SELECT orderId FROM noonorder WHERE shopId = ? AND orderNr = 'ORD1001'`,
        [A.shopId],
      );
      await request(server())
        .get(`/noon/order/${ord[0].orderId}`)
        .set(auth(B))
        .expect(404);
      await request(server())
        .post(`/noon/order/${ord[0].orderId}/shipment`)
        .set(auth(B))
        .send({ courier: 'noon' })
        .expect(404);
      await request(server())
        .get(`/noon/products/${A.productId}`)
        .set(auth(B))
        .expect(404);
      await request(server())
        .put(`/noon/products/${A.productId}`)
        .set(auth(B))
        .send({
          enabled: true,
          items: [{ variantId: null, partnerSku: 'STEAL-1' }],
        })
        .expect(404);
      await request(server())
        .put(`/noon/warehouses/${WH}`)
        .set(auth(B))
        .send({ outletId: A.outletId })
        .expect(404);
      const recent = body<{ orderNr: string }[]>(
        await request(server()).get('/noon/orders').set(auth(B)).expect(200),
      );
      expect(recent.map((r) => r.orderNr)).not.toContain('ORD1001');
    });

    it("a webhook with shop A's URL never lands in shop B, and B's key does not open A's URL", async () => {
      const whA = body<{ webhookPath: string; apiKey: string }>(
        await request(server())
          .post('/noon/webhook-credentials')
          .set(auth(A))
          .expect(201),
      );
      const whB = body<{ webhookPath: string; apiKey: string }>(
        await request(server())
          .post('/noon/webhook-credentials')
          .set(auth(B))
          .expect(201),
      );
      await webhook(whA.webhookPath, whB.apiKey, 'CROSS01');
      const rows = await db.query<RowDataPacket[]>(
        `SELECT shopId FROM noonorder WHERE orderNr = 'CROSS01' AND shopId IN (?, ?)`,
        [A.shopId, B.shopId],
      );
      expect(rows).toHaveLength(0);
      await webhook(whA.webhookPath, whA.apiKey, 'CROSS02');
      const own = await db.query<RowDataPacket[]>(
        `SELECT shopId FROM noonorder WHERE orderNr = 'CROSS02' AND shopId IN (?, ?)`,
        [A.shopId, B.shopId],
      );
      expect(own.map((r) => Number(r.shopId))).toEqual([A.shopId]);
    });
  });
});
