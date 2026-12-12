import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import type { RowDataPacket } from 'mysql2/promise';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Structural guardrail: no public (unauthenticated or shopper) endpoint that
// returns product, collection or order data may carry a cost-like key. The
// fixture product has a cost price, its variants' shadow ingredients and a
// recipe ingredient have a cost per unit, and the order line captures a unit
// cost, so a `...row` spread anywhere on these paths puts a key in the JSON
// and this test fails. Every response is scanned deeply, keys only.

const FORBIDDEN_KEY = /cost|margin|supplier|unitCost/i;

function forbiddenKeys(value: unknown, path = '$', found: string[] = []) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => forbiddenKeys(v, `${path}[${i}]`, found));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEY.test(k)) found.push(`${path}.${k}`);
      forbiddenKeys(v, `${path}.${k}`, found);
    }
  }
  return found;
}

function body<T>(res: Response): T {
  return res.body as T;
}

function cookiesOf(res: Response) {
  const out: Record<string, string> = {};
  for (const line of res.get('Set-Cookie') ?? []) {
    const pair = line.split(';')[0];
    const i = pair.indexOf('=');
    out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

jest.setTimeout(60000);

describe('Public endpoints never return cost data (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const shopSlug = `nocost-${runId}`;
  let adminToken: string;
  let outletId: number;
  let collectionSlug: string;
  let productId: number;
  let productSlug: string;
  let variantProductId: number;
  let templateSlug: string;
  let session: { cookie: string; csrf: string };

  const http = () => app.getHttpServer();
  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);

    const signup = await request(http())
      .post('/auth/signup')
      .send({
        name: 'Cost Admin',
        email: `${shopSlug}@test.com`,
        password: 'password123',
        shopName: `${shopSlug} Shop`,
        subdomain: shopSlug,
      })
      .expect(201);
    adminToken = body<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(
      http(),
      body<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );

    const outlets = await request(http())
      .get('/outlets')
      .set(auth())
      .expect(200);
    outletId = body<{ id: number }[]>(outlets)[0].id;
    await request(http())
      .patch(`/outlets/${outletId}`)
      .set(auth())
      .send({ active: true, pickupEnabled: true })
      .expect(200);

    const collection = await request(http())
      .post('/collections')
      .set(auth())
      .send({ name: 'Costly' })
      .expect(201);
    const collectionId = body<{ id: number }>(collection).id;
    collectionSlug = body<{ slug: string }>(collection).slug;

    const product = await request(http())
      .post('/products')
      .set(auth())
      .send({
        name: 'Cost Rose',
        price: 50,
        costPrice: 8,
        thumbnail: 'https://example.com/x.jpg',
        sku: `NC-${runId}`,
        collectionIds: [collectionId],
        isCheckoutAddon: true,
      })
      .expect(201);
    productId = body<{ id: number }>(product).id;
    productSlug = body<{ slug: string }>(product).slug;

    const variantProduct = await request(http())
      .post('/products')
      .set(auth())
      .send({
        name: 'Cost Tulip',
        price: 30,
        costPrice: 5,
        thumbnail: 'https://example.com/y.jpg',
        sku: `NCV-${runId}`,
        collectionIds: [collectionId],
      })
      .expect(201);
    variantProductId = body<{ id: number }>(variantProduct).id;
    await request(http())
      .put(`/products/${variantProductId}/options`)
      .set(auth())
      .send({ options: [{ name: 'Color', values: ['Red', 'Blue'] }] })
      .expect(200);

    // Every ingredient of this shop (the shadow ingredients behind the
    // product and its variants) gets a cost per unit too.
    await db.execute(
      `UPDATE ingredient SET costPerUnit = 3.25 WHERE shopId = (SELECT id FROM shop WHERE subdomain = ?)`,
      [shopSlug],
    );

    const template = await request(http())
      .post('/templates')
      .set(auth())
      .send({
        title: 'Cost Picks',
        type: 'RULE_BASED',
        rules: { collectionId },
        isActive: true,
      })
      .expect(201);
    templateSlug = body<{ slug: string }>(template).slug;

    await request(http())
      .patch('/shop')
      .set(auth())
      .send({ published: true })
      .expect(200);

    const reg = await request(http())
      .post(`/public/${shopSlug}/auth/register`)
      .send({
        name: 'Cost Shopper',
        phone: `05077${runId % 100000}`,
        email: `nocost-shopper-${runId}@t.com`,
        password: 'password123',
      })
      .expect(201);
    const c = cookiesOf(reg);
    session = {
      cookie: Object.entries(c)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      csrf: c[Object.keys(c).find((k) => k.startsWith('req-customer-csrf'))!],
    };
    await request(http())
      .post(`/public/${shopSlug}/account/wishlist`)
      .set('Cookie', session.cookie)
      .set('X-CSRF-Token', session.csrf)
      .send({ productId })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  function expectNoCostKeys(label: string, res: Response) {
    expect({ label, keys: forbiddenKeys(res.body) }).toEqual({
      label,
      keys: [],
    });
  }

  it('every public product, collection and template read is free of cost keys', async () => {
    const q = `outletId=${outletId}`;
    const reads: [string, string][] = [
      ['shop', `/public/${shopSlug}`],
      ['collections', `/public/${shopSlug}/collections`],
      [
        'collection detail',
        `/public/${shopSlug}/collections/${collectionSlug}?${q}`,
      ],
      ['products', `/public/${shopSlug}/products?${q}`],
      ['products (no outlet)', `/public/${shopSlug}/products`],
      [
        'checkout add-ons',
        `/public/${shopSlug}/products?${q}&isCheckoutAddon=true`,
      ],
      [
        'product by slug',
        `/public/${shopSlug}/products/slug/${productSlug}?${q}`,
      ],
      [
        'related',
        `/public/${shopSlug}/products/slug/${productSlug}/related?${q}`,
      ],
      ['product by id', `/public/${shopSlug}/products/${productId}?${q}`],
      [
        'variant product',
        `/public/${shopSlug}/products/${variantProductId}?${q}`,
      ],
      ['homepage templates', `/public/${shopSlug}/homepage-templates?${q}`],
      ['templates', `/public/${shopSlug}/templates`],
      ['template detail', `/public/${shopSlug}/templates/${templateSlug}?${q}`],
      ['menu', `/public/${shopSlug}/menu`],
      ['brands', `/public/${shopSlug}/brands`],
      ['outlets', `/public/${shopSlug}/outlets`],
      ['search', `/public/${shopSlug}/search?q=Cost`],
    ];
    for (const [label, url] of reads) {
      const res = await request(http()).get(url);
      expect({ label, status: res.status }).toEqual({ label, status: 200 });
      expectNoCostKeys(label, res);
    }

    // The fixture really reaches these endpoints (not an empty list that
    // trivially passes): the variant product has its variants.
    const variant = await request(http()).get(
      `/public/${shopSlug}/products/${variantProductId}?${q}`,
    );
    expect(body<{ variants: unknown[] }>(variant).variants).toHaveLength(2);
  });

  it('the shopper wishlist products are free of cost keys', async () => {
    const res = await request(http())
      .get(`/public/${shopSlug}/account/wishlist/products`)
      .set('Cookie', session.cookie)
      .set('X-CSRF-Token', session.csrf)
      .expect(200);
    expect(body<{ id: number }[]>(res).map((p) => p.id)).toEqual([productId]);
    expectNoCostKeys('wishlist products', res);
  });

  it('the checkout response and the shopper order views never carry the captured unit cost', async () => {
    const order = await request(http())
      .post(`/public/${shopSlug}/orders`)
      .set('Cookie', session.cookie)
      .set('X-CSRF-Token', session.csrf)
      .send({
        outletId,
        orderType: 'pickup',
        paymentMethod: 'cash_on_pickup',
        customerName: 'Cost Shopper',
        customerAddress: 'Pickup',
        customerPhone: `05077${runId % 100000}`,
        items: [{ productId, quantity: 2 }],
      });
    if (order.status !== 201) throw new Error(JSON.stringify(order.body));
    expectNoCostKeys('checkout response', order);
    const orderId = body<{ order: { id: number; trackingToken: string } }>(
      order,
    ).order.id;

    // The line really did capture a cost: this is what must not leak.
    const [line] = await db.query<RowDataPacket[]>(
      `SELECT unitCost FROM orderitem WHERE orderId = ?`,
      [orderId],
    );
    expect(Number(line.unitCost as string | null)).toBe(8);

    const token = body<{ order: { trackingToken: string } }>(order).order
      .trackingToken;
    const lookup = await request(http())
      .get(`/public/orders/lookup?token=${token}`)
      .expect(200);
    expectNoCostKeys('order lookup', lookup);

    for (const url of [
      `/public/${shopSlug}/account/orders`,
      `/public/${shopSlug}/account/orders/${orderId}`,
    ]) {
      const res = await request(http())
        .get(url)
        .set('Cookie', session.cookie)
        .set('X-CSRF-Token', session.csrf)
        .expect(200);
      expectNoCostKeys(url, res);
    }
  });

  it('the staff product endpoint still returns the cost price', async () => {
    const res = await request(http())
      .get(`/products/${productId}`)
      .set(auth())
      .expect(200);
    expect(Number(body<{ costPrice: string }>(res).costPrice)).toBe(8);
  });
});
