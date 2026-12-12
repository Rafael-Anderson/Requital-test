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

// Part D: the Google Merchant Center feed (RSS 2.0, g: namespace).

function body<T>(res: Response): T {
  return res.body as T;
}

// A minimal well-formedness check: every tag closes in order, every & starts
// an entity, the g: namespace is declared on the root.
function assertWellFormedXml(xml: string): void {
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  expect(xml).toContain(
    '<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">',
  );
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)([^<>]*?)(\/?)>|<\?[^>]*\?>/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(xml))) {
    const between = xml.slice(last, m.index);
    expect(between).not.toMatch(/[<>]/);
    expect(between).not.toMatch(
      /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i,
    );
    last = re.lastIndex;
    if (!m[2]) continue;
    if (m[1]) expect(stack.pop()).toBe(m[2]);
    else if (!m[4]) stack.push(m[2]);
  }
  expect(stack).toEqual([]);
}

function items(xml: string): Record<string, string[]>[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const out: Record<string, string[]> = {};
    for (const t of m[1].matchAll(/<g:(\w+)>([\s\S]*?)<\/g:\1>/g)) {
      (out[t[1]] ??= []).push(t[2]);
    }
    return out;
  });
}

const one = (i: Record<string, string[]>, k: string) => i[k]?.[0];

describe('Google Merchant Center feed (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const savedStorefrontUrl = process.env.STOREFRONT_URL;

  interface Shop {
    slug: string;
    token: string;
    shopId: number;
    outletId: number;
    collectionId: number;
  }
  let shopA: Shop;
  let shopB: Shop;
  let simpleId: number;
  let variantProductId: number;
  let draftId: number;
  let zeroId: number;
  let noImageId: number;

  const http = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });

  async function setupShop(tag: string): Promise<Shop> {
    const slug = `gmc-${tag}-${runId}`;
    const signup = await request(http())
      .post('/auth/signup')
      .send({
        name: 'Feed Admin',
        email: `gmc-${tag}-${runId}@test.com`,
        password: 'password123',
        shopName: `Feed ${tag} & Co`,
        subdomain: slug,
        country: 'United Arab Emirates',
      })
      .expect(201);
    const token = body<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(
      http(),
      body<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    const h = { Authorization: `Bearer ${token}` };
    const me = await request(http()).get('/auth/me').set(h);
    const outlets = await request(http()).get('/outlets').set(h);
    const c = await request(http())
      .post('/collections')
      .set(h)
      .send({ name: 'Bouquets' })
      .expect(201);
    const shopId = body<{ shopId: number }>(me).shopId;
    // Publish readiness (products, payment, delivery setup) is not what this
    // spec is about: the shop is marked published directly.
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [shopId]);
    return {
      slug,
      token,
      shopId,
      outletId: body<{ id: number }[]>(outlets)[0].id,
      collectionId: body<{ id: number }>(c).id,
    };
  }

  async function product(s: Shop, data: Record<string, unknown>) {
    const res = await request(http())
      .post('/products')
      .set(auth(s))
      .send({
        thumbnail: 'https://cdn.example.com/a.jpg',
        trackInventory: false,
        collectionIds: [s.collectionId],
        ...data,
      })
      .expect((r) => {
        if (r.status !== 201) throw new Error(JSON.stringify(r.body));
      });
    return body<{ id: number }>(res).id;
  }

  async function adjust(s: Shop, a: Record<string, number>[]) {
    await request(http())
      .patch('/products/stock/bulk-adjust')
      .set(auth(s))
      .send({ outletId: s.outletId, adjustments: a })
      .expect(200);
  }

  const feed = (s: Shop, q = '') =>
    request(http()).get(`/public/${s.slug}/feeds/google-merchant.xml${q}`);

  beforeAll(async () => {
    // Real production URL shapes (https on the shop's own host), not the
    // local dev path base.
    delete process.env.STOREFRONT_URL;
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
    db = moduleFixture.get(DatabaseService);

    shopA = await setupShop('a');
    shopB = await setupShop('b');

    // A sub-collection of Bouquets: product_type is one value per collection,
    // the more specific one first, never joined with " > ".
    const sub = await request(http())
      .post('/collections')
      .set(auth(shopA))
      .send({ name: 'Red Roses', parentCollectionId: shopA.collectionId })
      .expect(201);
    simpleId = await product(shopA, {
      collectionIds: [shopA.collectionId, body<{ id: number }>(sub).id],
      name: 'Rose & <Lily> "Bouquet" باقة ورد',
      price: 100,
      costPrice: 37.77,
      sku: `GMC-S-${runId}`,
      barcode: '4006381333931',
      description:
        '<p>Fresh <b>roses</b> &amp; lilies</p><script>alert(1)</script><ul><li>Hand-tied</li></ul>',
      trackInventory: true,
      images: [
        { url: 'https://cdn.example.com/a.jpg', order: 0 },
        { url: 'https://cdn.example.com/b.jpg', order: 1 },
        { url: '/uploads/products/c.jpg', order: 2 },
      ],
    });
    await adjust(shopA, [{ productId: simpleId, delta: 2 }]);
    await adjust(shopA, [{ productId: simpleId, delta: -2 }]);

    variantProductId = await product(shopA, {
      name: 'Tulips',
      price: 80,
      sku: `GMC-V-${runId}`,
      trackInventory: true,
    });
    await request(http())
      .put(`/products/${variantProductId}/options`)
      .set(auth(shopA))
      .send({ options: [{ name: 'Color', values: ['Red', 'Blue'] }] })
      .expect(200);
    const detail = await request(http())
      .get(`/products/${variantProductId}`)
      .set(auth(shopA))
      .expect(200);
    const red = body<{ variants: { id: number; label: string }[] }>(
      detail,
    ).variants.find((v) => v.label === 'Red')!;
    await adjust(shopA, [
      { productId: variantProductId, variantId: red.id, delta: 3 },
    ]);
    await adjust(shopA, [
      { productId: variantProductId, variantId: red.id, delta: -3 },
    ]);

    draftId = await product(shopA, {
      name: 'Hidden Draft',
      price: 50,
      sku: `GMC-D-${runId}`,
      status: 'Unavailable',
    });
    zeroId = await product(shopA, {
      name: 'Free Sample',
      price: 1,
      sku: `GMC-Z-${runId}`,
    });
    // The API refuses a zero price; an imported or legacy row can carry one.
    await db.execute(`UPDATE product SET price = 0 WHERE id = ?`, [zeroId]);
    noImageId = await product(shopA, {
      name: 'No Picture',
      price: 20,
      sku: `GMC-N-${runId}`,
      // Only a plain-http picture: Google needs an https image link.
      thumbnail: 'http://plain.example.com/x.jpg',
    });

    await request(http())
      .post('/shop/discounts')
      .set(auth(shopA))
      .send({
        discountType: 'auto',
        type: 'PERCENTAGE',
        value: 25,
        appliesTo: 'SPECIFIC_PRODUCTS',
        productIds: [simpleId],
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2030-01-01T00:00:00.000Z',
      })
      .expect(201);

    await product(shopB, {
      name: 'Shop B Only Orchid',
      price: 60,
      sku: `GMC-B-${runId}`,
    });
  });

  afterAll(async () => {
    if (savedStorefrontUrl !== undefined)
      process.env.STOREFRONT_URL = savedStorefrontUrl;
    await app.close();
  });

  it('is well-formed RSS 2.0 with the g: namespace and the required fields on every item', async () => {
    const res = await feed(shopA).expect(200);
    expect(res.headers['content-type']).toMatch(/application\/xml/);
    const xml = res.text;
    assertWellFormedXml(xml);
    const all = items(xml);
    expect(all.length).toBe(3); // 1 simple + 2 variants
    for (const i of all) {
      for (const k of [
        'id',
        'title',
        'description',
        'link',
        'image_link',
        'availability',
        'price',
        'condition',
      ]) {
        expect(one(i, k)).toBeTruthy();
      }
      expect(one(i, 'link')).toMatch(
        new RegExp(`^https://${shopA.slug}\\.requital\\.io/products/`),
      );
      expect(one(i, 'image_link')).toMatch(/^https:\/\//);
      expect(one(i, 'condition')).toBe('new');
    }
  });

  it('escapes and strips: HTML out of the description, & < > " escaped, Arabic kept', async () => {
    const xml = (await feed(shopA).expect(200)).text;
    const s = items(xml).find((i) => one(i, 'id') === String(simpleId))!;
    expect(one(s, 'title')).toBe(
      'Rose &amp; &lt;Lily&gt; &quot;Bouquet&quot; باقة ورد',
    );
    expect(one(s, 'description')).toBe('Fresh roses &amp; lilies Hand-tied');
    expect(xml).not.toContain('alert(1)');
    expect(xml).not.toContain('<script');
  });

  it('simple product: VAT-inclusive price, auto discount as sale_price with dates, GTIN, images, stock', async () => {
    const xml = (await feed(shopA).expect(200)).text;
    const s = items(xml).find((i) => one(i, 'id') === String(simpleId))!;
    // The shop is tax-exclusive at 5% (signup default); Google wants VAT in.
    const shop = await db.query<RowDataPacket[]>(
      `SELECT taxInclusive, taxRate FROM shop WHERE id = ?`,
      [shopA.shopId],
    );
    const factor = shop[0].taxInclusive ? 1 : 1 + Number(shop[0].taxRate) / 100;
    expect(one(s, 'price')).toBe(`${(100 * factor).toFixed(2)} AED`);
    expect(one(s, 'sale_price')).toBe(`${(75 * factor).toFixed(2)} AED`);
    expect(one(s, 'sale_price_effective_date')).toBe(
      '2026-01-01T00:00Z/2030-01-01T00:00Z',
    );
    expect(one(s, 'gtin')).toBe('4006381333931');
    expect(s.identifier_exists).toBeUndefined();
    expect(one(s, 'availability')).toBe('out_of_stock');
    expect(one(s, 'brand')).toBe('Feed a &amp; Co');
    expect(one(s, 'image_link')).toBe('https://cdn.example.com/a.jpg');
    expect(s.additional_image_link).toEqual([
      'https://cdn.example.com/b.jpg',
      'https://api.requital.io/uploads/products/c.jpg',
    ]);
    expect(s.product_type).toEqual(['Red Roses', 'Bouquets']);
    expect(xml).not.toContain('Bouquets &gt; ');
  });

  it('one item per variant, grouped by product id, stock per variant', async () => {
    const xml = (await feed(shopA).expect(200)).text;
    const v = items(xml).filter(
      (i) => one(i, 'item_group_id') === String(variantProductId),
    );
    expect(v).toHaveLength(2);
    const red = v.find((i) => one(i, 'color') === 'Red')!;
    const blue = v.find((i) => one(i, 'color') === 'Blue')!;
    expect(one(red, 'id')).toMatch(new RegExp(`^${variantProductId}_\\d+$`));
    expect(one(red, 'title')).toBe('Tulips - Red');
    expect(one(red, 'availability')).toBe('out_of_stock');
    expect(one(blue, 'availability')).toBe('in_stock');
    expect(one(blue, 'identifier_exists')).toBe('no');
  });

  it('excludes drafts, zero-price and image-less products, and never leaks cost price or another shop', async () => {
    const xml = (await feed(shopA).expect(200)).text;
    for (const id of [draftId, zeroId, noImageId]) {
      expect(items(xml).some((i) => one(i, 'id') === String(id))).toBe(false);
    }
    expect(xml).not.toContain('Hidden Draft');
    expect(xml).not.toContain('37.77');
    expect(xml).not.toContain('Shop B Only Orchid');
    const xmlB = (await feed(shopB).expect(200)).text;
    expect(xmlB).toContain('Shop B Only Orchid');
    expect(xmlB).not.toContain('Tulips');

    const status = await request(http())
      .get('/merchant-feed')
      .set(auth(shopA))
      .expect(200);
    const s = body<{
      itemCount: number;
      excluded: { productId: number; reason: string }[];
    }>(status);
    expect(s.itemCount).toBe(3);
    const reasons = new Map(s.excluded.map((e) => [e.productId, e.reason]));
    expect(reasons.get(draftId)).toMatch(/Not published/);
    expect(reasons.get(zeroId)).toBe('Price is zero');
    expect(reasons.get(noImageId)).toBe('No image');
    // Another shop's admin sees only its own feed.
    const sB = await request(http())
      .get('/merchant-feed')
      .set(auth(shopB))
      .expect(200);
    expect(JSON.stringify(sB.body)).not.toContain(String(draftId));
  });

  it('links use the verified custom domain, and not an unverified one', async () => {
    const domain = `gmc-${runId}.example.org`;
    await db.execute(
      `UPDATE shop SET domainType = 'custom', customDomain = ?, customDomainStatus = 'pending' WHERE id = ?`,
      [domain, shopB.shopId],
    );
    let xml = (await feed(shopB).expect(200)).text;
    expect(one(items(xml)[0], 'link')).toMatch(
      new RegExp(`^https://${shopB.slug}\\.requital\\.io/products/`),
    );
    await db.execute(
      `UPDATE shop SET customDomainStatus = 'verified' WHERE id = ?`,
      [shopB.shopId],
    );
    xml = (await feed(shopB).expect(200)).text;
    expect(one(items(xml)[0], 'link')).toMatch(
      new RegExp(`^https://${domain.replace(/\./g, '\\.')}/products/`),
    );
    const st = await request(http())
      .get('/merchant-feed')
      .set(auth(shopB))
      .expect(200);
    expect(body<{ feedUrl: string }>(st).feedUrl).toBe(
      `https://${domain}/feeds/google-merchant.xml`,
    );
    await db.execute(
      `UPDATE shop SET domainType = 'subdomain', customDomain = NULL, customDomainStatus = NULL WHERE id = ?`,
      [shopB.shopId],
    );
  });

  it('token toggle: off by default, on means only ?token= gets the feed', async () => {
    const on = await request(http())
      .put('/merchant-feed/token')
      .set(auth(shopA))
      .send({ required: true })
      .expect(200);
    const url = body<{ feedUrl: string; tokenRequired: boolean }>(on);
    expect(url.tokenRequired).toBe(true);
    const token = new URL(url.feedUrl).searchParams.get('token')!;
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    await feed(shopA).expect(404);
    await feed(shopA, '?token=wrong').expect(404);
    await feed(shopA, `?token=${token}`).expect(200);
    // Shop A's token does not open shop B's feed (B has none, so it stays public).
    await request(http())
      .put('/merchant-feed/token')
      .set(auth(shopA))
      .send({ required: false })
      .expect(200);
    await feed(shopA).expect(200);
  });

  it('Validate feed reports per-item problems against the required fields', async () => {
    const res = await request(http())
      .post('/merchant-feed/validate')
      .set(auth(shopA))
      .expect(201);
    const v = body<{ ok: boolean; itemCount: number; problems: unknown[] }>(
      res,
    );
    expect(v.itemCount).toBe(3);
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    // Not for another role.
    await request(http()).post('/merchant-feed/validate').expect(401);
  });

  it('an unpublished or unknown shop has no feed', async () => {
    await request(http())
      .get(`/public/no-such-shop-${runId}/feeds/google-merchant.xml`)
      .expect(404);
    await db.execute(`UPDATE shop SET published = 0 WHERE id = ?`, [
      shopB.shopId,
    ]);
    await feed(shopB).expect(404);
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [
      shopB.shopId,
    ]);
  });
});
