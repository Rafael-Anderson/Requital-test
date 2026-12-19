import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Guardrail: no public endpoint may send a money string with more decimals
// than its currency has. Every money column is DECIMAL(65,30), which mysql2
// returns as "499.000000000000000000000000000000"; the storefront search
// dropdown printed exactly that on a live shop because the search service
// returned `p.price` raw. Every response below is scanned deeply: any string
// that is a decimal number with 4+ fraction digits fails (outside the few
// keys that are not money, such as map coordinates), and any money-named key
// with more fraction digits than AED's two fails.

const LONG_DECIMAL = /^-?\d+\.\d{4,}$/;
const NOT_MONEY_KEY = /^(lat|lng|latitude|longitude|dropoffLatitude|dropoffLongitude|radiusKm|weight|exchangeRate|rating|average)$/i;
const MONEY_KEY = /price|amount|total|subtotal|fee|balance|discount|value|tax/i;
const AED_DECIMALS = 2;

export function moneyPrecisionProblems(value: unknown, path = '$', found: string[] = [], key = ''): string[] {
  if (Array.isArray(value)) {
    value.forEach((v, i) => moneyPrecisionProblems(v, `${path}[${i}]`, found, key));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      moneyPrecisionProblems(v, `${path}.${k}`, found, k);
    }
  } else if (typeof value === 'string' || typeof value === 'number') {
    const s = String(value);
    if (NOT_MONEY_KEY.test(key)) return found;
    if (typeof value === 'string' && LONG_DECIMAL.test(s)) found.push(`${path}=${s}`);
    else if (MONEY_KEY.test(key) && /^-?\d+\.\d+$/.test(s) && s.split('.')[1].length > AED_DECIMALS) {
      found.push(`${path}=${s}`);
    }
  }
  return found;
}

function body<T>(res: Response): T {
  return res.body as T;
}

jest.setTimeout(60000);

describe('Public money strings never carry more decimals than the currency (e2e)', () => {
  let app: INestApplication<App>;
  const runId = Date.now();
  const shopSlug = `money-${runId}`;
  let adminToken: string;
  let outletId: number;
  let collectionSlug: string;
  let productId: number;
  let productSlug: string;
  let variantProductId: number;

  const http = () => app.getHttpServer();
  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  function expectClean(label: string, res: Response) {
    expect({ label, status: res.status }).toEqual({ label, status: res.status < 300 ? res.status : 200 });
    expect({ label, problems: moneyPrecisionProblems(res.body) }).toEqual({ label, problems: [] });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    const signup = await request(http())
      .post('/auth/signup')
      .send({ name: 'Money Admin', email: `${shopSlug}@test.com`, password: 'password123', shopName: `${shopSlug} Shop`, subdomain: shopSlug })
      .expect(201);
    adminToken = body<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(http(), body<{ devVerificationLink?: string }>(signup).devVerificationLink);

    const outlets = await request(http()).get('/outlets').set(auth()).expect(200);
    outletId = body<{ id: number }[]>(outlets)[0].id;
    await request(http()).patch(`/outlets/${outletId}`).set(auth()).send({ active: true, pickupEnabled: true }).expect(200);

    const collection = await request(http()).post('/collections').set(auth()).send({ name: 'Roses' }).expect(201);
    const collectionId = body<{ id: number }>(collection).id;
    collectionSlug = body<{ slug: string }>(collection).slug;

    const product = await request(http())
      .post('/products')
      .set(auth())
      .send({ name: 'Royal Red Roses', price: 499, compareAtPrice: 599, thumbnail: 'https://example.com/x.jpg', sku: `MP-${runId}`, collectionIds: [collectionId], isCheckoutAddon: true })
      .expect(201);
    productId = body<{ id: number }>(product).id;
    productSlug = body<{ slug: string }>(product).slug;

    const variantProduct = await request(http())
      .post('/products')
      .set(auth())
      .send({ name: 'Peach Roses Basket', price: 249.5, thumbnail: 'https://example.com/y.jpg', sku: `MPV-${runId}`, collectionIds: [collectionId] })
      .expect(201);
    variantProductId = body<{ id: number }>(variantProduct).id;
    await request(http())
      .put(`/products/${variantProductId}/options`)
      .set(auth())
      .send({ options: [{ name: 'Size', values: ['Small', 'Large'] }] })
      .expect(200);

    await request(http()).patch('/shop').set(auth()).send({ published: true }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('search returns trimmed prices (the live bug)', async () => {
    const res = await request(http()).get(`/public/${shopSlug}/search?q=roses`).expect(200);
    const results = body<{ results: { name: string; price: string }[] }>(res).results;
    expect(results.map((r) => r.name).sort()).toEqual(['Peach Roses Basket', 'Royal Red Roses']);
    expect(results.find((r) => r.name === 'Royal Red Roses')!.price).toBe('499');
    expect(results.find((r) => r.name === 'Peach Roses Basket')!.price).toBe('249.5');
    expectClean('search', res);
  });

  it('every public product-returning endpoint is clean', async () => {
    const q = `outletId=${outletId}`;
    const reads: [string, string][] = [
      ['shop', `/public/${shopSlug}`],
      ['collections', `/public/${shopSlug}/collections`],
      ['collection', `/public/${shopSlug}/collections/${collectionSlug}?${q}`],
      ['products', `/public/${shopSlug}/products?${q}`],
      ['products (no outlet)', `/public/${shopSlug}/products`],
      ['checkout add-ons', `/public/${shopSlug}/products?${q}&isCheckoutAddon=true`],
      ['product by slug', `/public/${shopSlug}/products/slug/${productSlug}?${q}`],
      ['related', `/public/${shopSlug}/products/slug/${productSlug}/related?${q}`],
      ['product by id', `/public/${shopSlug}/products/${productId}?${q}`],
      ['variant product', `/public/${shopSlug}/products/${variantProductId}?${q}`],
      ['homepage templates', `/public/${shopSlug}/homepage-templates?${q}`],
      ['auto discounts', `/public/${shopSlug}/discounts/auto`],
      ['search cursor', `/public/${shopSlug}/search?q=basket`],
    ];
    for (const [label, url] of reads) {
      const res = await request(http()).get(url);
      expect({ label, status: res.status }).toEqual({ label, status: 200 });
      expectClean(label, res);
    }
    const variant = await request(http()).get(`/public/${shopSlug}/products/${variantProductId}?${q}`);
    expect(body<{ variants: unknown[] }>(variant).variants).toHaveLength(2);
  });

  it('the checkout response and the order lookup are clean', async () => {
    const order = await request(http())
      .post(`/public/${shopSlug}/orders`)
      .send({
        outletId,
        orderType: 'pickup',
        paymentMethod: 'cash_on_pickup',
        customerName: 'Money Shopper',
        customerAddress: 'Pickup',
        customerPhone: `05078${runId % 100000}`,
        items: [{ productId, quantity: 3 }],
      });
    if (order.status !== 201) throw new Error(JSON.stringify(order.body));
    expectClean('checkout', order);
    const token = body<{ order: { trackingToken: string } }>(order).order.trackingToken;
    const lookup = await request(http()).get(`/public/orders/lookup?token=${token}`).expect(200);
    expectClean('order lookup', lookup);
  });

  it('the Google Merchant feed carries no long decimals', async () => {
    const res = await request(http()).get(`/public/${shopSlug}/feeds/google-merchant.xml`).buffer(true).parse((r, cb) => {
      let data = '';
      r.on('data', (c: Buffer) => (data += c.toString()));
      r.on('end', () => cb(null, data));
    });
    expect(res.status).toBe(200);
    const text = res.body as string;
    expect(text).toContain('499.00 AED');
    expect(text.match(/\d+\.\d{4,}/g) ?? []).toEqual([]);
  });

  it('the scanner itself flags the raw shape and ignores coordinates', () => {
    expect(moneyPrecisionProblems({ results: [{ price: '499.000000000000000000000000000000' }] })).toEqual([
      '$.results[0].price=499.000000000000000000000000000000',
    ]);
    expect(moneyPrecisionProblems({ total: '12.345' })).toEqual(['$.total=12.345']);
    expect(moneyPrecisionProblems({ latitude: '25.204849', price: '499', total: '10.5' })).toEqual([]);
  });
});
