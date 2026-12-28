import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { verifySignupEmail } from './helpers/verify-signup-email';
import { assertSitemapSchema } from './helpers/sitemap-schema';
import { API_ROBOTS_TXT } from '../src/sitemap/api-robots.controller';
import { shopRobotsTxt } from '../src/sitemap/robots-txt';
import { mayOpen } from './helpers/robots-rules';

// Per-shop sitemap and robots.txt (backend/src/sitemap). The storefront relays
// these bytes on the shop's own hosts, so this is where visibility, the
// canonical host, scoping, splitting and caching are decided and tested.

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface Created {
  id: number;
  slug: string;
}

function body<T>(res: Response): T {
  return res.body as T;
}
function text(res: Response): string {
  return typeof res.text === 'string' ? res.text : '';
}

describe('Shop sitemap and robots.txt (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();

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
  });

  afterAll(async () => {
    delete process.env.SITEMAP_TEST_MAX_URLS;
    await app.close();
  });

  const http = () => app.getHttpServer();

  async function setupShop(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const signup = await request(http())
      .post('/auth/signup')
      .send({
        name: 'Sitemap Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    const token = body<AuthResponse>(signup).accessToken;
    await verifySignupEmail(
      http(),
      body<AuthResponse>(signup).devVerificationLink,
    );
    await db.execute(`UPDATE shop SET published = 1 WHERE subdomain = ?`, [
      slug,
    ]);
    const collection = body<Created>(
      await request(http())
        .post('/collections')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `${prefix} Roses` })
        .expect(201),
    );
    return { token, slug, collection };
  }

  async function product(
    token: string,
    collectionId: number,
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<Created> {
    const res = await request(http())
      .post('/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name,
        price: 10,
        thumbnail: '/uploads/products/t.jpg',
        sku: `SM-${runId}-${Math.random().toString(36).slice(2, 8)}`,
        collectionIds: [collectionId],
        ...extra,
      })
      .expect(201);
    return body<Created>(res);
  }

  const get = (slug: string, file: string) =>
    request(http()).get(`/public/${slug}/sitemap/${file}`);

  it('lists only public pages, collections and products on the subdomain host, valid against the schema', async () => {
    const { token, slug, collection } = await setupShop('smvis');
    const visible = await product(token, collection.id, 'Visible Rose', {
      images: [{ url: 'https://cdn.example.com/rose.jpg?w=1&h=2', order: 0 }],
    });
    const hidden = await product(token, collection.id, 'Hidden Tulip', {
      status: 'Unavailable',
    });
    const archived = await product(token, collection.id, 'Archived Lily', {
      status: 'Archived',
    });
    const brand = body<Created>(
      await request(http())
        .post('/brands')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Petal Co' })
        .expect(201),
    );
    await request(http())
      .patch(`/products/${visible.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ brandId: brand.id })
      .expect(200);
    await request(http())
      .patch('/shop/policy-pages/TERMS')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: '<p>Terms</p>' })
      .expect(200);

    const origin = `https://${slug}.requital.io`;
    const index = await get(slug, 'index').expect(200);
    expect(index.headers['content-type']).toMatch(/^application\/xml/);
    expect(assertSitemapSchema(text(index))).toEqual({
      kind: 'sitemapindex',
      locs: [
        `${origin}/sitemap-pages.xml`,
        `${origin}/sitemap-collections.xml`,
        `${origin}/sitemap-products-1.xml`,
      ],
    });

    const pages = assertSitemapSchema(
      text(await get(slug, 'pages').expect(200)),
    );
    expect(pages.locs).toEqual([
      `${origin}/`,
      `${origin}/policies/terms`,
      `${origin}/brands/${brand.id}`,
    ]);
    const pagesXml = text(await get(slug, 'pages'));
    // lastmod only where a real updatedAt exists (policy page, brand), never home.
    expect(pagesXml).toMatch(new RegExp(`<loc>${origin}/</loc></url>`));
    expect(pagesXml).toMatch(
      /policies\/terms<\/loc><lastmod>\d{4}-\d{2}-\d{2}T/,
    );

    const collections = assertSitemapSchema(
      text(await get(slug, 'collections').expect(200)),
    );
    expect(collections.locs).toEqual([
      `${origin}/collections/${collection.slug}`,
    ]);

    const productsXml = text(await get(slug, 'products-1').expect(200));
    const products = assertSitemapSchema(productsXml);
    expect(products.locs).toEqual([`${origin}/products/${visible.slug}`]);
    expect(productsXml).not.toContain(hidden.slug);
    expect(productsXml).not.toContain(archived.slug);
    // Products and collections have no modification time: no lastmod at all.
    expect(productsXml).not.toContain('<lastmod>');
    // The main image when it is absolute, XML-escaped.
    expect(productsXml).toContain(
      '<image:loc>https://cdn.example.com/rose.jpg?w=1&amp;h=2</image:loc>',
    );
  });

  it('uses the verified custom domain as the canonical host, and the subdomain while it is unverified', async () => {
    const { token, slug, collection } = await setupShop('smdom');
    const p = await product(token, collection.id, 'Domain Rose');
    const domain = `shop-${runId}.example.com`;
    await db.execute(
      `UPDATE shop SET domainType = 'custom', customDomain = ?, customDomainStatus = 'pending' WHERE subdomain = ?`,
      [domain, slug],
    );
    expect(text(await get(slug, 'products-1'))).toContain(
      `https://${slug}.requital.io/products/${p.slug}`,
    );
    expect(text(await request(http()).get(`/public/${slug}/robots`))).toContain(
      `Sitemap: https://${slug}.requital.io/sitemap.xml`,
    );

    await db.execute(
      `UPDATE shop SET customDomainStatus = 'verified' WHERE subdomain = ?`,
      [slug],
    );
    const index = assertSitemapSchema(
      text(await get(slug, 'index').expect(200)),
    );
    expect(index.locs.every((l) => l.startsWith(`https://${domain}/`))).toBe(
      true,
    );
    const products = assertSitemapSchema(text(await get(slug, 'products-1')));
    expect(products.locs).toEqual([`https://${domain}/products/${p.slug}`]);
    // robots.txt is the same on every host and always names the canonical one.
    expect(text(await request(http()).get(`/public/${slug}/robots`))).toContain(
      `Sitemap: https://${domain}/sitemap.xml`,
    );
  });

  it("never lists another shop's URLs", async () => {
    const a = await setupShop('smxa');
    const b = await setupShop('smxb');
    const pa = await product(a.token, a.collection.id, 'Alpha Rose');
    const pb = await product(b.token, b.collection.id, 'Bravo Orchid');
    const all = ['index', 'pages', 'collections', 'products-1'].map(async (f) =>
      text(await get(a.slug, f).expect(200)),
    );
    const xml = (await Promise.all(all)).join('\n');
    expect(xml).toContain(pa.slug);
    expect(xml).not.toContain(pb.slug);
    expect(xml).not.toContain(b.collection.slug);
    expect(xml).not.toContain(b.slug);
  });

  it('splits products into numbered files at the size limit', async () => {
    const { token, slug, collection } = await setupShop('smsplit');
    for (let i = 0; i < 5; i += 1)
      await product(token, collection.id, `Split Rose ${i}`);
    process.env.SITEMAP_TEST_MAX_URLS = '2';
    try {
      const origin = `https://${slug}.requital.io`;
      const index = assertSitemapSchema(
        text(await get(slug, 'index').expect(200)),
      );
      expect(index.locs.filter((l) => l.includes('sitemap-products-'))).toEqual(
        [
          `${origin}/sitemap-products-1.xml`,
          `${origin}/sitemap-products-2.xml`,
          `${origin}/sitemap-products-3.xml`,
        ],
      );
      const counts: number[] = [];
      for (const n of [1, 2, 3]) {
        counts.push(
          assertSitemapSchema(
            text(await get(slug, `products-${n}`).expect(200)),
          ).locs.length,
        );
      }
      expect(counts).toEqual([2, 2, 1]);
      await get(slug, 'products-4').expect(404);
    } finally {
      delete process.env.SITEMAP_TEST_MAX_URLS;
    }
  });

  it('robots.txt allows crawling, disallows private paths and names the sitemap', async () => {
    const { slug, token } = await setupShop('smrob');
    const res = await request(http()).get(`/public/${slug}/robots`).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    const lines = text(res).split('\n');
    expect(lines).toContain('User-agent: *');
    expect(lines).toContain('Allow: /');
    for (const p of [
      '/cart',
      '/checkout',
      '/account',
      '/search',
      '/orders',
      '/pay',
      '/reminders',
      '/api/',
    ]) {
      expect(lines).toContain(`Disallow: ${p}`);
    }
    expect(lines).toContain(`Sitemap: https://${slug}.requital.io/sitemap.xml`);

    // The Arabic pages are named only once the shop has them.
    expect(lines).not.toContain('Disallow: /ar/cart');
    // AI services read the shop until the owner says no; Google keeps its own rules.
    const robots = text(res);
    expect(mayOpen(robots, 'GPTBot', '/products/rose')).toBe(true);
    await request(http())
      .patch('/seo')
      .set('Authorization', `Bearer ${token}`)
      .send({ aiReadersBlocked: true })
      .expect(200);
    await db.execute(`UPDATE shop SET arabicEnabled = 1 WHERE subdomain = ?`, [
      slug,
    ]);
    const after = text(
      await request(http()).get(`/public/${slug}/robots`).expect(200),
    );
    expect(mayOpen(after, 'GPTBot', '/products/rose')).toBe(false);
    for (const lang of ['', '/ar']) {
      for (const open of [
        '/',
        '/products/rose',
        '/collections/a',
        '/policies/b',
      ])
        expect(mayOpen(after, 'Googlebot', lang + open)).toBe(true);
      for (const shut of ['/cart', '/reminders/tok', '/orders/tok'])
        expect(mayOpen(after, 'Googlebot', lang + shut)).toBe(false);
    }
    expect(mayOpen(after, 'Googlebot', `/api/public/${slug}/menu`)).toBe(true);
    expect(mayOpen(after, 'Googlebot', '/_next/image')).toBe(true);
    expect(
      mayOpen(after, 'Googlebot', '/_photos/products/1/a.jpg.w640.webp'),
    ).toBe(true);
    expect(mayOpen(after, 'Googlebot', `/api/public/${slug}/orders/t`)).toBe(
      false,
    );

    // Not published yet: nothing to index, and no sitemap.
    await db.execute(`UPDATE shop SET published = 0 WHERE subdomain = ?`, [
      slug,
    ]);
    expect(
      text(await request(http()).get(`/public/${slug}/robots`).expect(200)),
    ).toBe('User-agent: *\nDisallow: /\n');
    await get(slug, 'index').expect(404);
  });

  it('a suspended or unknown shop, or an unknown file, is a 404', async () => {
    const { slug } = await setupShop('smsus');
    await get(slug, 'index').expect(200);
    await get(slug, 'nope').expect(404);
    await get(slug, 'products-1').expect(404); // no products: no products file
    await db.execute(
      `UPDATE shop SET suspendedAt = NOW() WHERE subdomain = ?`,
      [slug],
    );
    await get(slug, 'index').expect(404);
    // Closed, not missing: a missing robots.txt means "read everything".
    expect(
      text(await request(http()).get(`/public/${slug}/robots`).expect(200)),
    ).toBe('User-agent: *\nDisallow: /\n');
    await get(`no-such-shop-${runId}`, 'index').expect(404);
  });

  it('answers 304 for an unchanged file and rebuilds after a product change', async () => {
    const { token, slug, collection } = await setupShop('smcache');
    const p = await product(token, collection.id, 'Cache Rose');
    const first = await get(slug, 'products-1').expect(200);
    const etag = String(first.headers.etag);
    expect(etag).toMatch(/^".+"$/);
    expect(text(first)).toContain(p.slug);
    await get(slug, 'products-1').set('If-None-Match', etag).expect(304);

    await request(http())
      .patch(`/products/${p.id}/availability`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Unavailable' })
      .expect(200);
    const second = await get(slug, 'products-1').set('If-None-Match', etag);
    // The only product is now hidden: no products file any more.
    expect(second.status).toBe(404);
    expect(text(await get(slug, 'index'))).not.toContain(
      'sitemap-products-1.xml',
    );

    const p2 = await product(token, collection.id, 'Cache Tulip');
    const third = await get(slug, 'products-1')
      .set('If-None-Match', etag)
      .expect(200);
    expect(String(third.headers.etag)).not.toBe(etag);
    expect(text(third)).toContain(p2.slug);
    expect(text(third)).not.toContain(`/products/${p.slug}<`);
  });

  describe('per host type', () => {
    const shopRobots = (origin: string, slug: string) =>
      shopRobotsTxt({
        origin,
        slug,
        arabic: false,
        aiReadersBlocked: false,
      });

    it('API host: robots.txt allows only the public photos and there is no /sitemap.xml', async () => {
      const r = await request(http()).get('/robots.txt').expect(200);
      expect(r.headers['content-type']).toMatch(/^text\/plain/);
      expect(API_ROBOTS_TXT).toBe(text(r));
      const lines = text(r).trim().split('\n');
      expect(lines[0]).toBe('User-agent: *');
      expect(lines.at(-1)).toBe('Disallow: /');
      // Google Merchant Center opens the product photos on this host.
      expect(lines).toContain('Allow: /uploads/products/');
      // Never the whole folder: not every upload is for the public.
      for (const line of lines.slice(1, -1)) {
        expect(line).toMatch(
          /^Allow: \/uploads\/(products|collections|brands|shop|theme|templates|seo)\/$/,
        );
      }
      await request(http()).get('/sitemap.xml').expect(404);
      // The old platform-wide list of every shop is gone.
      await request(http()).get('/public/shops/sitemap').expect(404);
    });

    it('platform root, www, admin, api, unknown and unverified hosts resolve to no shop (the storefront 404s them)', async () => {
      const { slug } = await setupShop('smhost');
      const domain = `unverified-${runId}.example.com`;
      await db.execute(
        `UPDATE shop SET domainType = 'custom', customDomain = ?, customDomainStatus = 'pending' WHERE subdomain = ?`,
        [domain, slug],
      );
      for (const host of [
        'requital.io',
        'www.requital.io',
        'admin.requital.io',
        'api.requital.io',
        `nosuchshop-${runId}.requital.io`,
        domain,
      ]) {
        const r = await request(http()).get(
          `/domains/resolve?host=${encodeURIComponent(host)}`,
        );
        expect({ host, status: r.status }).toEqual({ host, status: 404 });
        expect(JSON.stringify(r.body)).not.toContain(slug);
      }
      await request(http())
        .get(
          `/domains/resolve?host=${encodeURIComponent(`${slug}.requital.io`)}`,
        )
        .expect(200);
    });

    it('subdomain and verified custom domain: exact robots.txt, every URL on the one canonical host, no other shop anywhere', async () => {
      const a = await setupShop('smha');
      const b = await setupShop('smhb');
      const c = await setupShop('smhc');
      await product(a.token, a.collection.id, 'Host Rose');
      await product(b.token, b.collection.id, 'Other Orchid');
      await product(c.token, c.collection.id, 'Third Lily');
      const others = [b.slug, c.slug, b.collection.slug, c.collection.slug];

      const collect = async () => {
        const out: string[] = [];
        for (const f of ['index', 'pages', 'collections', 'products-1']) {
          out.push(text(await get(a.slug, f).expect(200)));
        }
        out.push(
          text(
            await request(http()).get(`/public/${a.slug}/robots`).expect(200),
          ),
        );
        out.push(text(await request(http()).get('/robots.txt').expect(200)));
        return out;
      };
      const locsOf = (xml: string[]) =>
        xml.slice(0, 4).flatMap((x) => assertSitemapSchema(x).locs);

      // Subdomain host.
      const sub = `https://${a.slug}.requital.io`;
      let out = await collect();
      expect(out[4]).toBe(shopRobots(sub, a.slug));
      expect(locsOf(out).every((l) => l.startsWith(`${sub}/`))).toBe(true);
      for (const o of others) expect(out.join('\n')).not.toContain(o);

      // Verified custom domain: the canonical host everywhere, the subdomain gone.
      const domain = `a-${runId}.example.com`;
      await db.execute(
        `UPDATE shop SET domainType = 'custom', customDomain = ?, customDomainStatus = 'verified' WHERE subdomain = ?`,
        [domain, a.slug],
      );
      await request(http())
        .get(`/domains/resolve?host=${encodeURIComponent(domain)}`)
        .expect(200);
      out = await collect();
      expect(out[4]).toBe(shopRobots(`https://${domain}`, a.slug));
      expect(locsOf(out).every((l) => l.startsWith(`https://${domain}/`))).toBe(
        true,
      );
      expect(out.slice(0, 5).join('\n')).not.toContain(`${a.slug}.requital.io`);
      for (const o of others) expect(out.join('\n')).not.toContain(o);
    });
  });
});
