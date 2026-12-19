import 'dotenv/config';
import { existsSync } from 'fs';
import { join } from 'path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { UPLOAD_ROOT } from '../src/storage/providers/local-storage.provider';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Product image file names follow the product handle (<handle>-<n>.<ext>, with
// matching _thumb/_medium), alt text defaults to the product name, and the
// "Rename image files" action keeps every old URL working.

jest.setTimeout(90000);

const body = <T>(res: Response) => res.body as T;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const onDisk = (url: string) => existsSync(join(UPLOAD_ROOT, ...url.replace(/^\/uploads\//, '').split('/')));
const variants = (url: string) => [url, url.replace(/(\.[a-z]+)$/, '_thumb$1'), url.replace(/(\.[a-z]+)$/, '_medium$1')];

type Product = { id: number; slug: string; thumbnail: string; images: { id: number; url: string; alt: string | null }[] };
type Shop = { token: string; id: number; slug: string; collectionId: number };

describe('Product image file names (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const server = () => app.getHttpServer();
  let A: Shop;
  let B: Shop;
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });
  let seq = 0;

  async function signup(slug: string): Promise<Shop> {
    const res = await request(server())
      .post('/auth/signup')
      .send({ name: 'Img Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    await verifySignupEmail(server(), body<{ devVerificationLink?: string }>(res).devVerificationLink);
    const token = body<{ accessToken: string }>(res).accessToken;
    const me = await request(server()).get('/shop').set({ Authorization: `Bearer ${token}` }).expect(200);
    const col = await request(server()).post('/collections').set({ Authorization: `Bearer ${token}` }).send({ name: 'All', slug: `all-${slug}` }).expect(201);
    return { token, id: body<{ id: number }>(me).id, slug, collectionId: body<{ id: number }>(col).id };
  }
  async function upload(s: Shop): Promise<string> {
    const res = await request(server()).post('/products/upload').set(auth(s)).attach('file', PNG, { filename: 'photo.png', contentType: 'image/png' }).expect(201);
    return body<{ url: string }>(res).url;
  }
  async function create(s: Shop, name: string, urls: string[], extra: Record<string, unknown> = {}): Promise<Product> {
    seq += 1;
    const res = await request(server())
      .post('/products')
      .set(auth(s))
      .send({
        name,
        price: 10,
        thumbnail: urls[0] ?? 'https://example.com/x.jpg',
        sku: `IMG-${runId}-${seq}`,
        collectionIds: [s.collectionId],
        images: urls.map((url, i) => ({ url, order: i })),
        ...extra,
      });
    expect(res.status).toBe(201);
    return body<Product>(res);
  }
  const get = async (s: Shop, id: number) => body<Product>(await request(server()).get(`/products/${id}`).set(auth(s)).expect(200));

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    A = await signup(`img-a-${runId}`);
    B = await signup(`img-b-${runId}`);
  });

  afterAll(async () => {
    await app.close();
  });

  it('names fresh uploads after the handle on first save, with matching variants', async () => {
    const urls = [await upload(A), await upload(A)];
    expect(urls[0]).toMatch(/\/[0-9a-f-]{36}\.png$/);
    const p = await create(A, `Red Roses Box ${runId}`, urls);
    const names = p.images.map((i) => i.url.slice(i.url.lastIndexOf('/') + 1));
    expect(names).toEqual([`${p.slug}-1.png`, `${p.slug}-2.png`]);
    expect(p.thumbnail).toBe(p.images[0].url);
    for (const url of p.images.flatMap((i) => variants(i.url))) expect(onDisk(url)).toBe(true);
    expect(p.images[0].url).toMatch(new RegExp(`^/uploads/products/${A.id}/`));
  });

  it('transliterates an Arabic name and keeps names ASCII', async () => {
    const p = await create(A, 'ورد أحمر', [await upload(A)], { slug: `wrd-ahmr-${runId}` });
    expect(p.images[0].url).toMatch(new RegExp(`/wrd-ahmr-${runId}-1\\.png$`));
    // eslint-disable-next-line no-control-regex
    expect(p.images[0].url).toMatch(/^[\x20-\x7e]+$/);
  });

  it('picks the next free number when a name is taken in the shop', async () => {
    const first = await create(A, 'Peony', [await upload(A)], { slug: `peony-${runId}` });
    // Move the first product to another handle: its file keeps the old name.
    await request(server()).patch(`/products/${first.id}`).set(auth(A)).send({ slug: `peony-old-${runId}`, createRedirect: false }).expect(200);
    const second = await create(A, 'Peony', [await upload(A)], { slug: `peony-${runId}` });
    expect(second.images[0].url).toMatch(new RegExp(`/peony-${runId}-2\\.png$`));
  });

  it('new uploads on an existing product are named; saved images are left alone', async () => {
    const p = await create(A, 'Tulip', [await upload(A)], { slug: `tulip-${runId}` });
    const fresh = await upload(A);
    const res = await request(server())
      .patch(`/products/${p.id}`)
      .set(auth(A))
      .send({ slug: `tulip-new-${runId}`, createRedirect: false, images: [{ url: p.images[0].url, order: 0 }, { url: fresh, order: 1 }] })
      .expect(200);
    const urls = body<Product>(res).images.map((i) => i.url);
    expect(urls[0]).toBe(p.images[0].url);
    expect(urls[1]).toMatch(new RegExp(`/tulip-new-${runId}-\\d+\\.png$`));
  });

  it('alt text defaults to the product name (stored as null) and can be set per image', async () => {
    const p = await create(A, 'Lily', [await upload(A)], { slug: `lily-${runId}` });
    expect(p.images[0].alt).toBeNull();
    await request(server())
      .patch(`/products/${p.id}`)
      .set(auth(A))
      .send({ images: [{ url: p.images[0].url, order: 0, alt: ' White lilies in a vase ' }] })
      .expect(200);
    expect((await get(A, p.id)).images[0].alt).toBe('White lilies in a vase');
    await request(server()).patch(`/products/${p.id}`).set(auth(A)).send({ images: [{ url: p.images[0].url, order: 0, alt: '' }] }).expect(200);
    expect((await get(A, p.id)).images[0].alt).toBeNull();
  });

  it('"Rename image files" renames to the current handle, keeps row ids and old files', async () => {
    const p = await create(A, 'Orchid', [await upload(A), await upload(A)], { slug: `orchid-${runId}` });
    await request(server()).patch(`/products/${p.id}`).set(auth(A)).send({ slug: `orchid-white-${runId}`, createRedirect: false }).expect(200);
    const res = await request(server()).post(`/products/${p.id}/rename-images`).set(auth(A)).expect(201);
    expect(body<{ renamed: number }>(res).renamed).toBe(2);
    const after = await get(A, p.id);
    expect(after.images.map((i) => i.id)).toEqual(p.images.map((i) => i.id));
    expect(after.images.map((i) => i.url.slice(i.url.lastIndexOf('/') + 1))).toEqual([`orchid-white-${runId}-1.png`, `orchid-white-${runId}-2.png`]);
    expect(after.thumbnail).toBe(after.images[0].url);
    // Old links keep working: the old files are still there.
    for (const old of p.images.flatMap((i) => variants(i.url))) expect(onDisk(old)).toBe(true);
    // Running it again changes nothing.
    const again = await request(server()).post(`/products/${p.id}/rename-images`).set(auth(A)).expect(201);
    expect(body<{ renamed: number }>(again).renamed).toBe(0);
  });

  it("never renames another shop's file", async () => {
    const foreign = await upload(A);
    const p = await create(B, 'Daisy', [foreign], { slug: `daisy-${runId}` });
    expect(p.images[0].url).toBe(foreign);
    await request(server()).post(`/products/${p.id}/rename-images`).set(auth(B)).expect(201);
    expect((await get(B, p.id)).images[0].url).toBe(foreign);
    // And shop B cannot run the action on shop A's product.
    const a = await create(A, 'Aster', [await upload(A)], { slug: `aster-${runId}` });
    await request(server()).post(`/products/${a.id}/rename-images`).set(auth(B)).expect(404);
  });

  it('the public product carries alt (null means the name)', async () => {
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [A.id]);
    const p = await create(A, 'Sunflower', [await upload(A)], { slug: `sunflower-${runId}`, status: 'Available' });
    const pub = await request(server()).get(`/public/${A.slug}/products/slug/sunflower-${runId}`).expect(200);
    const rows = await db.query<RowDataPacket[]>(`SELECT alt FROM productimage WHERE productId = ?`, [p.id]);
    expect(rows[0].alt).toBeNull();
    expect(body<{ images: { alt: string | null }[] }>(pub).images[0].alt).toBeNull();
  });
});
