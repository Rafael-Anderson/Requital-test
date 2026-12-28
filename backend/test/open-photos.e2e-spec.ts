import 'dotenv/config';
import request from 'supertest';
import type { App } from 'supertest/types';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { API_ROBOTS_TXT } from '../src/sitemap/api-robots.controller';
import { crawlersMayOpen } from '../src/sitemap/crawlable-photo';
import { mayOpen } from './helpers/robots-rules';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// Every photo address we hand to a shopping feed (Google, Meta and TikTok read the same
// one) or to a link preview must be open in robots.txt on the host it is on. A photo in
// a closed folder makes Google Merchant Center refuse the product, and a chat shows a
// link without its picture. This uploads through each screen an owner has, so a new
// upload folder that reaches a feed or a preview fails here until it is opened.
describe('photos in feeds and link previews are open to crawlers (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const slug = `openphoto-${Date.now()}`;
  let token = '';

  beforeAll(async () => {
    const m = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = m.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    db = app.get(DatabaseService);
    const res = await http()
      .post('/auth/signup')
      .send({
        name: 'Owner',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: slug,
        subdomain: slug,
      })
      .expect(201);
    token = (res.body as { accessToken: string }).accessToken;
    await db.execute('UPDATE shop SET published = 1 WHERE subdomain = ?', [
      slug,
    ]);
  });
  afterAll(() => app.close());

  const http = () => request(app.getHttpServer());
  const upload = async (path: string): Promise<string> => {
    const res = await http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', PNG, { filename: 'p.png', contentType: 'image/png' })
      .expect(201);
    return (res.body as { url: string }).url;
  };
  const send = async (method: 'post' | 'patch', path: string, data: object) =>
    (
      await http()
        [method](path)
        .set('Authorization', `Bearer ${token}`)
        .send(data)
        .expect((r) => {
          if (r.status > 201) throw new Error(`${path}: ${r.text}`);
        })
    ).body as { id: number };

  // Every address of a photo in an answer, whatever the field is called.
  const photosIn = (text: string) => [
    ...new Set(
      [...text.matchAll(/(?:https:\/\/[^"<\s]+)?\/uploads\/[^"<\s\\]+/g)].map(
        (x) => x[0],
      ),
    ),
  ];
  const expectOpen = (urls: string[], atLeast: number) => {
    expect(urls.length).toBeGreaterThanOrEqual(atLeast);
    for (const url of urls) {
      const path = new URL(url, 'https://api.requital.io').pathname;
      expect([url, mayOpen(API_ROBOTS_TXT, 'Googlebot-Image', path)]).toEqual([
        url,
        true,
      ]);
      expect(crawlersMayOpen(url)).toBe(true);
    }
  };

  it('feed, product, collection, brand and shop photos', async () => {
    const collection = await send('post', '/collections', {
      name: 'Roses',
      image: await upload('/collections/upload'),
      icon: await upload('/collections/upload'),
    });
    const brand = await send('post', '/brands', {
      name: 'Petal Co',
      imageUrl: await upload('/brands/upload'),
    });
    await send('post', '/products', {
      name: 'Red roses',
      price: 100,
      sku: `OP-${Date.now()}`,
      thumbnail: await upload('/products/upload'),
      images: [
        { url: await upload('/products/upload'), order: 0 },
        { url: await upload('/products/upload'), order: 1 },
      ],
      collectionIds: [collection.id],
      brandId: brand.id,
    });

    const feed = await http()
      .get(`/public/${slug}/feeds/google-merchant.xml`)
      .buffer(true)
      .expect(200);
    expectOpen(photosIn(feed.text ?? String(feed.body)), 2);
    const products = await http().get(`/public/${slug}/products`).expect(200);
    expectOpen(photosIn(products.text), 3);
    const collections = await http()
      .get(`/public/${slug}/collections`)
      .expect(200);
    expectOpen(photosIn(collections.text), 2);

    // The preview photo of the shop: its own, else the theme's banner or logo, else
    // the business logo. Each one in turn is what a shared link shows.
    const preview = async () =>
      (
        (await http().get(`/public/${slug}`).expect(200)).body as {
          ogImage: string;
        }
      ).ogImage;
    const seen: string[] = [];
    await send('patch', '/shop', { logoUrl: await upload('/shop/upload') });
    seen.push(await preview());
    await send('patch', '/theme', { logoUrl: await upload('/theme/upload') });
    seen.push(await preview());
    await send('patch', '/seo', { ogImage: await upload('/seo/upload') });
    seen.push(await preview());
    expect(new Set(seen).size).toBe(3);
    expectOpen(seen, 3);
  });

  it('says so when a feed photo sits in a closed folder', () => {
    expect(
      crawlersMayOpen('https://api.requital.io/uploads/scans/1/a.jpg'),
    ).toBe(false);
    expect(crawlersMayOpen('/uploads/a.jpg')).toBe(false);
    expect(crawlersMayOpen('https://cdn.example.com/uploads/a.jpg')).toBe(true);
  });
});
