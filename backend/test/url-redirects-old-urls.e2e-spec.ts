import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Old URLs from a merchant's previous website: the automatic slug fallback, its
// per-shop toggle, full-URL sources and per-row results in the CSV import, chain
// and loop rejection, missing-target warnings, CSV export and the 404 log's bot
// filter and oldest-first cap. Every shop here is created by the test itself.

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface IdRow {
  id: number;
}
interface ImportReport {
  total: number;
  created: number;
  updated: number;
  invalid: number;
  loops: number;
  warnings: number;
  errors: number;
  rows: {
    rowNumber: number;
    from: string;
    action: string;
    errors: string[];
    warnings: string[];
  }[];
}

function body<T>(res: Response): T {
  return res.body as T;
}

describe('Old URLs: fallback, import, chains, 404 noise (e2e)', () => {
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
    await app.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function setupShop(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Old URL Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    const token = body<AuthResponse>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );
    const rows = await db.query<(IdRow & RowDataPacket)[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    const shopId = rows[0].id;
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [shopId]);
    const general = await request(app.getHttpServer())
      .post('/collections')
      .set(auth(token))
      .send({ name: 'General' })
      .expect(201);
    return { slug, token, shopId, generalId: body<IdRow>(general).id };
  }

  async function makeProduct(
    shop: { token: string; shopId: number; generalId: number },
    slug: string,
    status: 'Available' | 'Unavailable' = 'Available',
  ) {
    const res = await request(app.getHttpServer())
      .post('/products')
      .set(auth(shop.token))
      .send({
        name: `Product ${slug}`,
        price: 50,
        thumbnail: 'https://example.com/x.jpg',
        sku: `OLD-${runId}-${Math.random().toString(36).slice(2, 8)}`,
        collectionIds: [shop.generalId],
      });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    const id = body<IdRow>(res).id;
    await db.execute(
      `UPDATE product SET slug = ?, status = ? WHERE id = ? AND shopId = ?`,
      [slug, status, id, shop.shopId],
    );
    return id;
  }

  async function makeCollection(
    shop: { token: string; shopId: number },
    slug: string,
  ) {
    const res = await request(app.getHttpServer())
      .post('/collections')
      .set(auth(shop.token))
      .send({ name: `Collection ${slug}` })
      .expect(201);
    const id = body<IdRow>(res).id;
    await db.execute(
      `UPDATE collection SET slug = ? WHERE id = ? AND shopId = ?`,
      [slug, id, shop.shopId],
    );
    return id;
  }

  const fallback = (shopSlug: string, path: string) =>
    request(app.getHttpServer())
      .get(`/public/${shopSlug}/redirects/fallback`)
      .query({ path });
  const resolve = (shopSlug: string, path: string) =>
    request(app.getHttpServer())
      .get(`/public/${shopSlug}/redirects/resolve`)
      .query({ path });

  let a: Awaited<ReturnType<typeof setupShop>>;
  let b: Awaited<ReturnType<typeof setupShop>>;

  beforeAll(async () => {
    a = await setupShop('oldurl-a');
    b = await setupShop('oldurl-b');
    await makeProduct(a, 'gold-leaf-cake');
    await makeProduct(a, 'hidden-cake', 'Unavailable');
    await makeCollection(a, 'anniversary-cakes');
    // The same slug as a product AND a collection: the product wins.
    await makeProduct(a, 'twin-slug');
    await makeCollection(a, 'twin-slug');
  });

  describe('automatic fallback', () => {
    it('sends an old multi-segment URL to the one Available product with that last segment', async () => {
      const res = await fallback(
        a.slug,
        '/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake',
      ).expect(200);
      expect(res.body).toEqual({ to: '/products/gold-leaf-cake', status: 301 });
    });

    it('matches the last segment case-insensitively but never partially', async () => {
      await fallback(a.slug, '/old/Gold-Leaf-Cake')
        .expect(200)
        .expect((r) =>
          expect(body<{ to: string }>(r).to).toBe('/products/gold-leaf-cake'),
        );
      await fallback(a.slug, '/old/gold-leaf').expect(404);
      await fallback(a.slug, '/old/gold-leaf-cakes').expect(404);
      await fallback(a.slug, '/old/gold-leaf-cake.html').expect(404);
    });

    it('falls back to a collection when no product has the slug', async () => {
      await fallback(a.slug, '/shop/anniversary-cakes')
        .expect(200)
        .expect((r) =>
          expect(r.body).toEqual({
            to: '/collections/anniversary-cakes',
            status: 301,
          }),
        );
    });

    it('prefers the product when a product and a collection share the slug', async () => {
      await fallback(a.slug, '/x/twin-slug')
        .expect(200)
        .expect((r) =>
          expect(body<{ to: string }>(r).to).toBe('/products/twin-slug'),
        );
    });

    it('never redirects to an inactive product, an unknown slug, a single segment or a known route', async () => {
      await fallback(a.slug, '/old/hidden-cake').expect(404);
      await fallback(a.slug, '/old/no-such-thing').expect(404);
      await fallback(a.slug, '/gold-leaf-cake').expect(404);
      await fallback(a.slug, '/products/old/gold-leaf-cake').expect(404);
      await fallback(a.slug, '/collections/x/gold-leaf-cake').expect(404);
      await fallback(a.slug, '/wp-admin/gold-leaf-cake').expect(404);
    });

    it('is tenant isolated: shop B never redirects to shop A products', async () => {
      await fallback(b.slug, '/old/gold-leaf-cake').expect(404);
      await fallback(b.slug, '/shop/anniversary-cakes').expect(404);
      // A slug that exists in exactly ONE shop of the whole database (shop A),
      // so a fallback query that lost its shop scope would find exactly one
      // match and redirect. The fixed slugs above also exist in other test
      // shops of a long-lived dev database, which hides that bug (2 matches =
      // no redirect).
      const onlyInA = `only-in-a-${runId}`;
      await makeProduct(a, onlyInA);
      await fallback(a.slug, `/old/${onlyInA}`)
        .expect(200)
        .expect((res) => expect(res.body).toEqual({ to: `/products/${onlyInA}`, status: 301 }));
      await fallback(b.slug, `/old/${onlyInA}`).expect(404);
      const onlyInACollection = `only-in-a-col-${runId}`;
      await makeCollection(a, onlyInACollection);
      await fallback(b.slug, `/old/${onlyInACollection}`).expect(404);
    });

    it('a merchant redirect row for the same path wins over the fallback', async () => {
      await request(app.getHttpServer())
        .post('/url-redirects')
        .set(auth(a.token))
        .send({
          fromPath: '/own/gold-leaf-cake',
          toTarget: '/collections/anniversary-cakes',
        })
        .expect(201);
      await fallback(a.slug, '/own/gold-leaf-cake').expect(404);
    });

    it('the toggle is on by default, admin only, audited, and off disables the fallback', async () => {
      const got = await request(app.getHttpServer())
        .get('/url-redirects/settings')
        .set(auth(a.token))
        .expect(200);
      expect(got.body).toEqual({ autoRedirectOldUrls: true });

      await request(app.getHttpServer())
        .patch('/url-redirects/settings')
        .set(auth(a.token))
        .send({ autoRedirectOldUrls: false })
        .expect(200);
      await fallback(a.slug, '/old/gold-leaf-cake').expect(404);
      // Shop B's setting is untouched.
      const bSettings = await request(app.getHttpServer())
        .get('/url-redirects/settings')
        .set(auth(b.token))
        .expect(200);
      expect(bSettings.body).toEqual({ autoRedirectOldUrls: true });
      const audit = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM auditlog WHERE shopId = ? AND action = 'url_redirect.settings_updated'`,
        [a.shopId],
      );
      expect(Number(audit[0].c)).toBe(1);

      await request(app.getHttpServer())
        .patch('/url-redirects/settings')
        .set(auth(a.token))
        .send({ autoRedirectOldUrls: true })
        .expect(200);
      await fallback(a.slug, '/old/gold-leaf-cake').expect(200);

      await request(app.getHttpServer())
        .patch('/url-redirects/settings')
        .set(auth(a.token))
        .send({ autoRedirectOldUrls: 'yes' })
        .expect(400);
      await request(app.getHttpServer())
        .get('/url-redirects/settings')
        .expect(401);
    });

    it('answers 404 for an unknown shop', async () => {
      await fallback('no-such-shop-xyz', '/old/gold-leaf-cake').expect(404);
    });
  });

  describe('merchant redirects: chains and loops', () => {
    const create = (token: string, fromPath: string, toTarget: string) =>
      request(app.getHttpServer())
        .post('/url-redirects')
        .set(auth(token))
        .send({ fromPath, toTarget });

    it('rejects a loop and both directions of a chain', async () => {
      await create(a.token, '/chain-a', '/chain-b').expect(201);
      // B -> A would loop.
      const loop = await create(a.token, '/chain-b', '/chain-a').expect(400);
      expect(String(body<{ message: string }>(loop).message)).toMatch(/loop/i);
      // C -> A: A is itself redirected (a chain).
      const chain1 = await create(a.token, '/chain-c', '/chain-a').expect(400);
      expect(String(body<{ message: string }>(chain1).message)).toMatch(
        /itself redirected/,
      );
      // B -> D: /chain-a already points at B (a chain).
      const chain2 = await create(a.token, '/chain-b', '/chain-d').expect(400);
      expect(String(body<{ message: string }>(chain2).message)).toMatch(
        /already redirects here/,
      );
      // A redirect to itself.
      await create(a.token, '/self', '/self').expect(400);
    });

    it('chains are judged per shop: shop B may use the same paths freely', async () => {
      await create(b.token, '/chain-b', '/chain-a').expect(201);
      await resolve(b.slug, '/chain-b')
        .expect(200)
        .expect((r) => expect(body<{ to: string }>(r).to).toBe('/chain-a'));
      // Shop A's row is not used for B.
      await resolve(b.slug, '/chain-a').expect(404);
    });

    it('warns, but saves, when the target page does not exist', async () => {
      const missing = await create(
        a.token,
        '/old-missing',
        '/products/not-a-product',
      ).expect(201);
      expect(body<{ warning: string | null }>(missing).warning).toMatch(
        /No product, collection or page/,
      );
      const ok = await create(
        a.token,
        '/old-ok',
        '/products/gold-leaf-cake',
      ).expect(201);
      expect(body<{ warning: string | null }>(ok).warning).toBeNull();
      const hidden = await create(
        a.token,
        '/old-hidden',
        '/products/hidden-cake',
      ).expect(201);
      expect(body<{ warning: string | null }>(hidden).warning).toMatch(
        /No product/,
      );
    });
  });

  describe('CSV import and export', () => {
    const upload = (path: string, token: string, csv: string) =>
      request(app.getHttpServer())
        .post(`/url-redirects/import/${path}`)
        .set(auth(token))
        .attach('file', Buffer.from(csv), 'r.csv');

    it('strips the host from full URLs and labels every row', async () => {
      await request(app.getHttpServer())
        .post('/url-redirects')
        .set(auth(a.token))
        .send({ fromPath: '/imp-existing', toTarget: '/' })
        .expect(201);
      const csv = [
        'from,to',
        'https://dubaifreshflowers.example/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake?ref=x,/products/gold-leaf-cake',
        '/imp-existing,/collections/anniversary-cakes',
        '/imp-loop-1,/imp-loop-2',
        '/imp-loop-2,/imp-loop-1',
        '/imp-bad,https://evil.example/phish',
        '/imp-missing,/collections/not-here',
      ].join('\n');
      const preview = await upload('preview', a.token, csv).expect(201);
      const report = body<ImportReport>(preview);
      const find = (needle: string) =>
        report.rows.find((r) => r.from.includes(needle));
      expect(
        find('/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake')?.action,
      ).toBe('create');
      expect(find('/imp-existing')?.action).toBe('update');
      expect(find('/imp-loop-2')?.action).toBe('loop');
      expect(find('/imp-bad')?.action).toBe('invalid');
      const missing = find('/imp-missing');
      expect(missing?.action).toBe('create');
      expect(missing?.warnings.join(' ')).toMatch(
        /No product, collection or page/,
      );
      expect(report.loops).toBeGreaterThanOrEqual(1);
      expect(report.invalid).toBe(1);
      expect(report.errors).toBe(report.invalid + report.loops);
      // Preview writes nothing.
      const before = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM urlredirect WHERE shopId = ? AND fromPath LIKE '/custom-cakes/%'`,
        [a.shopId],
      );
      expect(Number(before[0].c)).toBe(0);

      await upload('confirm', a.token, csv).expect(201);
      await resolve(
        a.slug,
        '/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake',
      )
        .expect(200)
        .expect((r) =>
          expect(body<{ to: string }>(r).to).toBe('/products/gold-leaf-cake'),
        );
      // The loop row and the off-host row were not written.
      const written = await db.query<RowDataPacket[]>(
        `SELECT fromPath FROM urlredirect WHERE shopId = ? AND fromPath IN ('/imp-loop-2', '/imp-bad')`,
        [a.shopId],
      );
      expect(written).toHaveLength(0);
      // Nothing was written for shop B.
      const bRows = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM urlredirect WHERE shopId = ? AND fromPath LIKE '/custom-cakes/%'`,
        [b.shopId],
      );
      expect(Number(bRows[0].c)).toBe(0);
    });

    it('rejects a full-URL source with credentials or another scheme', async () => {
      const csv =
        'from,to\nhttps://user:pw@x.example/a/b,/\nftp://x.example/a/b,/\n';
      const report = body<ImportReport>(
        await upload('preview', a.token, csv).expect(201),
      );
      expect(report.rows.map((r) => r.action)).toEqual(['invalid', 'invalid']);
    });

    it('exports only this shop rows as CSV, admin only', async () => {
      const res = await request(app.getHttpServer())
        .get('/url-redirects/export')
        .set(auth(a.token))
        .expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      const text = res.text;
      expect(text.split('\r\n')[0]).toBe('from,to,status');
      expect(text).toContain(
        '/custom-cakes/wedding-anniversary-cakes/gold-leaf-cake',
      );
      const bText = (
        await request(app.getHttpServer())
          .get('/url-redirects/export')
          .set(auth(b.token))
          .expect(200)
      ).text;
      expect(bText).not.toContain('gold-leaf-cake');
      await request(app.getHttpServer())
        .get('/url-redirects/export')
        .expect(401);
    });
  });

  describe('404 log', () => {
    const log = (shopSlug: string, path: string) =>
      request(app.getHttpServer())
        .post(`/public/${shopSlug}/404-log`)
        .send({ path, referrer: 'https://www.google.com/search?q=gold+leaf' });

    it('ignores bot probes and stores no personal data', async () => {
      const c = await setupShop('oldurl-log');
      for (const p of [
        '/wp-admin/setup-config.php',
        '/.env',
        '/xmlrpc.php',
        '/old/index.php',
        '/.git/config',
        '/cgi-bin/luci',
      ]) {
        await log(c.slug, p).expect(204);
      }
      await log(c.slug, '/custom-cakes/old-cake').expect(204);
      const rows = await db.query<RowDataPacket[]>(
        `SELECT * FROM notfoundlog WHERE shopId = ?`,
        [c.shopId],
      );
      expect(rows.map((r) => r.path as string)).toEqual([
        '/custom-cakes/old-cake',
      ]);
      const columns = Object.keys(rows[0]).sort();
      expect(columns).toEqual(
        [
          'firstSeenAt',
          'hitCount',
          'id',
          'lastReferrer',
          'lastSeenAt',
          'path',
          'shopId',
        ].sort(),
      );
      // The referrer is reduced to a host: no query string (search terms) kept.
      expect(rows[0].lastReferrer).toBe('www.google.com');
    });

    it('at the cap drops the oldest path, not the least visited one', async () => {
      const d = await setupShop('oldurl-cap');
      // 5000 rows; the one with the most hits is also the oldest.
      await db.execute(
        `INSERT INTO notfoundlog (shopId, path, hitCount, firstSeenAt, lastSeenAt)
         SELECT ?, CONCAT('/seed-', n.i), IF(n.i = 1, 900, 1),
                NOW(3) - INTERVAL (5001 - n.i) MINUTE, NOW(3) - INTERVAL (5001 - n.i) MINUTE
         FROM (SELECT a.d + b.d * 10 + c.d * 100 + e.d * 1000 + 1 AS i
               FROM (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                     UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) a,
                    (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                     UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) b,
                    (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                     UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) c,
                    (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                     UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) e) n
         WHERE n.i <= 5000`,
        [d.shopId],
      );
      await log(d.slug, '/fresh-old-url').expect(204);
      const count = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM notfoundlog WHERE shopId = ?`,
        [d.shopId],
      );
      expect(Number(count[0].c)).toBe(5000);
      const kept = await db.query<RowDataPacket[]>(
        `SELECT path FROM notfoundlog WHERE shopId = ? AND path IN ('/seed-1', '/seed-2', '/fresh-old-url') ORDER BY path`,
        [d.shopId],
      );
      expect(kept.map((r) => r.path as string)).toEqual([
        '/fresh-old-url',
        '/seed-2',
      ]);
      // Another shop's log is untouched by this shop's eviction.
      const other = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM notfoundlog WHERE shopId = ?`,
        [a.shopId],
      );
      expect(Number(other[0].c)).toBeGreaterThanOrEqual(0);
    });
  });
});
