import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface IdRow {
  id: number;
}
interface ProductBody {
  id: number;
  description: string | null;
  shortSummary: string | null;
  longSummary: string | null;
}
function body<T>(res: Response): T {
  return res.body as T;
}

// >191 chars — the exact length that used to overflow the old VARCHAR(191)
// description/shortSummary/longSummary columns (P2000 "value too long").
const LONG_TEXT =
  'A'.repeat(220) +
  ' — this text is deliberately longer than the old 191-character VARCHAR limit those three product columns used to have, to prove the TEXT widen actually took effect and this round-trips instead of erroring.';

describe('Platform (e2e)', () => {
  let app: INestApplication<App>;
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
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(slugPrefix: string) {
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Platform Admin',
        email: `${slugPrefix}-${runId}@test.com`,
        password: 'password123',
        shopName: `${slugPrefix} Shop`,
        subdomain: `${slugPrefix}-${runId}`,
      })
      .expect(201);
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );
    return {
      adminToken: body<AuthResponse>(signup).accessToken,
      slug: `${slugPrefix}-${runId}`,
    };
  }

  describe('product.description / shortSummary / longSummary column width', () => {
    it('a description well over the old 191-char VARCHAR limit saves and round-trips correctly', async () => {
      expect(LONG_TEXT.length).toBeGreaterThan(191);

      const shop = await setupShop('longtext');
      const collection = await request(app.getHttpServer())
        .post('/collections')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ name: 'Flowers' })
        .expect(201);
      const collectionId = body<IdRow>(collection).id;

      const created = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({
          name: 'Long Text Product',
          price: 10,
          thumbnail: 'https://example.com/x.jpg',
          sku: `LONGTEXT-${runId}`,
          collectionIds: [collectionId],
          description: LONG_TEXT,
          shortSummary: LONG_TEXT,
          longSummary: LONG_TEXT,
        })
        .expect(201);
      const productId = body<IdRow>(created).id;

      const fetched = await request(app.getHttpServer())
        .get(`/products/${productId}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const product = body<ProductBody>(fetched);
      expect(product.description).toBe(LONG_TEXT);
      expect(product.shortSummary).toBe(LONG_TEXT);
      expect(product.longSummary).toBe(LONG_TEXT);
    });
  });

  // The platform-wide list of every published shop is gone (it served every
  // shop slug to anyone). Each shop has only its own sitemap now
  // (backend/src/sitemap, test/shop-sitemap.e2e-spec.ts).
  describe('GET /public/shops/sitemap (removed)', () => {
    it('answers 404 and names no shop', async () => {
      const shop = await setupShop('sitemap-gone');
      await app
        .get(DatabaseService)
        .execute(`UPDATE shop SET published = 1 WHERE subdomain = ?`, [
          shop.slug,
        ]);
      const res = await request(app.getHttpServer()).get(
        '/public/shops/sitemap',
      );
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(shop.slug);
    });
  });
});
