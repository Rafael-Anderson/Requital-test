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

// Search engine listing (product handle, page title, meta description on
// products, collections and policy pages) and product tags.

jest.setTimeout(90000);

let seq = 0;
const uniq = () => `${Date.now().toString(36)}${(seq += 1)}`;

function body<T>(res: Response): T {
  return res.body as T;
}

type Shop = { token: string; slug: string; id: number; collectionId: number };
type Product = {
  id: number;
  slug: string;
  tags: string[];
  metaTitle: string | null;
  redirectCreated?: boolean;
};

describe('SEO listing and tags (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const http = () => app.getHttpServer();
  let a: Shop;
  let b: Shop;

  async function signup(slug: string): Promise<Shop> {
    const res = await request(http())
      .post('/auth/signup')
      .send({ name: 'Seo Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    await verifySignupEmail(http(), body<{ devVerificationLink?: string }>(res).devVerificationLink);
    const token = body<{ accessToken: string }>(res).accessToken;
    const me = await request(http()).get('/shop').set('Authorization', `Bearer ${token}`).expect(200);
    const col = await request(http())
      .post('/collections')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'All', slug: `all-${slug}` })
      .expect(201);
    return { token, slug, id: body<{ id: number }>(me).id, collectionId: body<{ id: number }>(col).id };
  }
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });
  async function createProduct(s: Shop, extra: Record<string, unknown> = {}): Promise<Product> {
    const res = await request(http())
      .post('/products')
      .set(auth(s))
      .send({ name: `Rose Box ${uniq()}`, price: 100, thumbnail: 'https://example.com/x.jpg', sku: `SEO-${uniq()}`, collectionIds: [s.collectionId], status: 'Available', ...extra });
    expect(res.status).toBe(201);
    return body<Product>(res);
  }
  const update = (s: Shop, id: number, dto: Record<string, unknown>) =>
    request(http()).patch(`/products/${id}`).set(auth(s)).send(dto);
  type RedirectRow = { fromPath: string; toTarget: string; statusCode: number; active: boolean };
  async function redirectsFor(shopId: number): Promise<RedirectRow[]> {
    return db.query<(RedirectRow & RowDataPacket)[]>(
      `SELECT fromPath, toTarget, statusCode, active FROM urlredirect WHERE shopId = ? ORDER BY fromPath`,
      [shopId],
    );
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    a = await signup(`seo-a-${runId}`);
    b = await signup(`seo-b-${runId}`);
    // Public reads need a published shop; set directly (readiness is not what this spec tests).
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [a.id]);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('handles', () => {
    it('transliterates an Arabic name into an ASCII handle', async () => {
      const res = await request(http())
        .post('/products')
        .set(auth(a))
        .send({ name: 'ورد أحمر', price: 50, thumbnail: 'https://example.com/x.jpg', sku: `SEO-${uniq()}`, collectionIds: [a.collectionId] })
        .expect(201);
      expect(body<Product>(res).slug).toBe('wrd-ahmr');
    });

    it('suggests -2 when a handle is taken, and ignores the product itself', async () => {
      const p = await createProduct(a, { slug: `taken-${runId}` });
      const taken = await request(http())
        .get(`/products/slug-check?slug=Taken ${runId}`)
        .set(auth(a))
        .expect(200);
      expect(body(taken)).toEqual({ slug: `taken-${runId}`, available: false, suggestion: `taken-${runId}-2` });
      const own = await request(http())
        .get(`/products/slug-check?slug=taken-${runId}&excludeId=${p.id}`)
        .set(auth(a))
        .expect(200);
      expect(body(own)).toMatchObject({ available: true });
      // Another shop's handle never counts.
      const other = await request(http()).get(`/products/slug-check?slug=taken-${runId}`).set(auth(b)).expect(200);
      expect(body(other)).toMatchObject({ available: true });
    });

    it('rejects a handle another product of the shop already has', async () => {
      await createProduct(a, { slug: `dup-${runId}` });
      const p = await createProduct(a);
      const res = await update(a, p.id, { slug: `dup-${runId}` });
      expect(res.status).toBe(409);
    });
  });

  describe('redirect on handle change', () => {
    it('adds a 301 from the old handle of a published product', async () => {
      const p = await createProduct(a, { slug: `old-${runId}` });
      const res = await update(a, p.id, { slug: `new-${runId}` }).expect(200);
      expect(body<Product>(res).redirectCreated).toBe(true);
      const rows = await redirectsFor(a.id);
      expect(rows).toContainEqual(
        expect.objectContaining({ fromPath: `/products/old-${runId}`, toTarget: `/products/new-${runId}`, statusCode: 301, active: true }),
      );
      // The storefront resolves it.
      const resolved = await request(http())
        .get(`/public/${a.slug}/redirects/resolve?path=/products/old-${runId}`)
        .expect(200);
      expect(JSON.stringify(body(resolved))).toContain(`/products/new-${runId}`);
    });

    it('keeps one hop when the handle changes twice, and never loops back', async () => {
      const p = await createProduct(a, { slug: `h1-${runId}` });
      await update(a, p.id, { slug: `h2-${runId}` }).expect(200);
      await update(a, p.id, { slug: `h3-${runId}` }).expect(200);
      let rows = await redirectsFor(a.id);
      const mine = rows.filter((r) => r.fromPath.includes(`-${runId}`) && /\/h\d-/.test(r.fromPath));
      expect(mine).toEqual([
        expect.objectContaining({ fromPath: `/products/h1-${runId}`, toTarget: `/products/h3-${runId}` }),
        expect.objectContaining({ fromPath: `/products/h2-${runId}`, toTarget: `/products/h3-${runId}` }),
      ]);
      // Back to an old handle: the redirect FROM it goes (it is a page again).
      await update(a, p.id, { slug: `h1-${runId}` }).expect(200);
      rows = await redirectsFor(a.id);
      const after = rows.filter((r) => /\/h\d-/.test(r.fromPath) && r.fromPath.includes(`-${runId}`));
      expect(after.map((r) => r.fromPath)).not.toContain(`/products/h1-${runId}`);
      for (const r of after) expect(r.toTarget).toBe(`/products/h1-${runId}`);
    });

    it('adds none when the box is unticked', async () => {
      const p = await createProduct(a, { slug: `keep-${runId}` });
      const res = await update(a, p.id, { slug: `keep2-${runId}`, createRedirect: false }).expect(200);
      expect(body<Product>(res).redirectCreated).toBe(false);
      const rows = await redirectsFor(a.id);
      expect(rows.map((r) => r.fromPath)).not.toContain(`/products/keep-${runId}`);
    });

    it('adds none for a draft (unpublished) product', async () => {
      const p = await createProduct(a, { slug: `draft-${runId}`, status: 'Unavailable' });
      await update(a, p.id, { slug: `draft2-${runId}` }).expect(200);
      const rows = await redirectsFor(a.id);
      expect(rows.map((r) => r.fromPath)).not.toContain(`/products/draft-${runId}`);
    });
  });

  describe('meta fields', () => {
    it('serves the product page title and description on the public product', async () => {
      const p = await createProduct(a, { slug: `meta-${runId}`, metaTitle: 'Red roses in a box', metaDescription: 'Fresh red roses, same day.' });
      const res = await request(http()).get(`/public/${a.slug}/products/slug/meta-${runId}`).expect(200);
      expect(body(res)).toMatchObject({ id: p.id, metaTitle: 'Red roses in a box', metaDescription: 'Fresh red roses, same day.' });
    });

    it('saves and serves collection meta fields; a blank clears them', async () => {
      const created = await request(http())
        .post('/collections')
        .set(auth(a))
        .send({ name: 'Roses', slug: `roses-${runId}`, metaTitle: 'Roses delivered', metaDescription: 'All our roses.' })
        .expect(201);
      const id = body<{ id: number }>(created).id;
      const pub = await request(http()).get(`/public/${a.slug}/collections/roses-${runId}`).expect(200);
      expect(body(pub)).toMatchObject({ metaTitle: 'Roses delivered', metaDescription: 'All our roses.' });
      await request(http()).patch(`/collections/${id}`).set(auth(a)).send({ metaTitle: '  ' }).expect(200);
      const pub2 = await request(http()).get(`/public/${a.slug}/collections/roses-${runId}`).expect(200);
      expect(body(pub2)).toMatchObject({ metaTitle: null, metaDescription: 'All our roses.' });
    });

    it('saves policy page meta fields; omitting them keeps them', async () => {
      await request(http())
        .patch('/shop/policy-pages/TERMS')
        .set(auth(a))
        .send({ content: '<p>Terms</p>', metaTitle: 'Our terms', metaDescription: 'How we work.' })
        .expect(200);
      await request(http()).patch('/shop/policy-pages/TERMS').set(auth(a)).send({ content: '<p>Terms v2</p>' }).expect(200);
      const list = await request(http()).get('/shop/policy-pages').set(auth(a)).expect(200);
      expect(body<{ type: string }[]>(list).find((p) => p.type === 'TERMS')).toMatchObject({
        content: '<p>Terms v2</p>',
        metaTitle: 'Our terms',
        metaDescription: 'How we work.',
      });
    });
  });

  describe('tags', () => {
    it('dedupes case-insensitively and keeps the first spelling', async () => {
      const p = await createProduct(a, { tags: ['Roses', 'roses', ' ROSES ', 'Gift  box', ''] });
      const full = await request(http()).get(`/products/${p.id}`).set(auth(a)).expect(200);
      expect(body<Product>(full).tags.sort()).toEqual(['Gift box', 'Roses']);
    });

    it('does not rename an existing tag when another product spells it differently', async () => {
      await createProduct(a, { tags: [`Peony${runId}`] });
      await createProduct(a, { tags: [`PEONY${runId}`] });
      const tags = await request(http()).get('/products/tags').set(auth(a)).expect(200);
      const peony = body<{ name: string; productCount: number }[]>(tags).filter(
        (t) => t.name.toLowerCase() === `peony${runId}`,
      );
      expect(peony).toEqual([{ name: `Peony${runId}`, productCount: 2 }]);
    });

    it('refuses more than 50 tags and a tag over 191 characters', async () => {
      const many = Array.from({ length: 51 }, (_, i) => `t${i}`);
      await request(http()).post('/products').set(auth(a)).send({ name: 'Too many', price: 1, thumbnail: 'https://example.com/x.jpg', sku: `SEO-${uniq()}`, collectionIds: [a.collectionId], tags: many }).expect(400);
      await request(http())
        .post('/products')
        .set(auth(a))
        .send({ name: 'Too long', price: 1, thumbnail: 'https://example.com/x.jpg', sku: `SEO-${uniq()}`, collectionIds: [a.collectionId], tags: ['x'.repeat(192)] })
        .expect(400);
    });

    it('lists only this shop tags and filters the admin list by tag', async () => {
      const tagged = await createProduct(a, { tags: [`lilies-${runId}`] });
      await createProduct(a);
      await createProduct(b, { tags: [`secret-${runId}`] });
      const tagsA = body<{ name: string }[]>(await request(http()).get('/products/tags').set(auth(a)).expect(200));
      expect(tagsA.map((t) => t.name)).toContain(`lilies-${runId}`);
      expect(tagsA.map((t) => t.name)).not.toContain(`secret-${runId}`);

      const list = await request(http())
        .get(`/products?page=1&pageSize=50&tag=LILIES-${runId}`)
        .set(auth(a))
        .expect(200);
      expect(body<{ data: { id: number }[] }>(list).data.map((p) => p.id)).toEqual([tagged.id]);
      // Another shop's tag matches nothing here.
      const none = await request(http())
        .get(`/products?page=1&pageSize=50&tag=secret-${runId}`)
        .set(auth(a))
        .expect(200);
      expect(body<{ total: number }>(none).total).toBe(0);
    });

    it('storefront search finds a product by its tag', async () => {
      const p = await createProduct(a, { name: `Plain name ${runId}`, tags: [`zinnia${runId}`] });
      const res = await request(http()).get(`/public/${a.slug}/search?q=zinnia${runId}`).expect(200);
      const ids = JSON.stringify(body(res));
      expect(ids).toContain(`"id":${p.id}`);
    });
  });
});
