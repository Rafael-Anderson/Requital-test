import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import type { ReadyList, ReadyStepKey } from '../src/shop/get-ready.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

interface Created {
  id: number;
}

// The whole path a new owner takes, on the smallest input the screens ask for: no stock code,
// no collection, no map pin. Each step ticks the "Get ready to open" list by itself.
describe('Get ready to open (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const server = () => app.getHttpServer();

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

  async function signUp(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const res = await request(server())
      .post('/auth/signup')
      .send({
        name: 'Mariam',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: slug,
        subdomain: slug,
        country: 'United Arab Emirates',
      })
      .expect(201);
    const { accessToken, devVerificationLink } = res.body as {
      accessToken: string;
      devVerificationLink?: string;
    };
    const auth = { Authorization: `Bearer ${accessToken}` };
    const list = async () => {
      const answer = await request(server())
        .get('/shop/get-ready')
        .set(auth)
        .expect(200);
      return answer.body as ReadyList;
    };
    const doneKeys = async () =>
      (await list()).steps.filter((s) => s.done).map((s) => s.key);
    const outlets = await request(server()).get('/outlets').set(auth);
    const outletId = (outlets.body as Created[])[0].id;
    return {
      slug,
      auth,
      list,
      doneKeys,
      outletId,
      verify: () => verifySignupEmail(server(), devVerificationLink),
    };
  }

  const region = async (code: string) =>
    (
      await db.query<(Created & RowDataPacket)[]>(
        `SELECT id FROM region WHERE code = ?`,
        [code],
      )
    )[0].id;

  it('ticks itself off from sign-up to the first order, then never returns', async () => {
    const shop = await signUp('ready');
    const { auth, outletId } = shop;
    const ticked = async (...keys: ReadyStepKey[]) =>
      expect(await shop.doneKeys()).toEqual(keys);
    // Cash on delivery is on from the start, so there is a way to pay.
    await ticked('payment');

    // Another shop's work ticks nothing here.
    const other = await signUp('ready-other');
    const product = (auth: { Authorization: string }, name: string) =>
      request(server()).post('/products').set(auth).send({
        name,
        price: 120,
        thumbnail: 'https://example.com/z.jpg',
        collectionIds: [],
      });
    await product(other.auth, 'Not mine').expect(201);
    await ticked('payment');

    const made = await product(auth, 'Pink peonies').expect(201);
    const { id: productId, sku } = made.body as Created & { sku: string };
    expect(sku).toMatch(/^P-[0-9A-F]{8}$/);
    await product(auth, 'White roses').expect(201);
    const products = (await shop.list()).steps.find(
      (s) => s.key === 'products',
    );
    expect(products).toEqual({ key: 'products', done: true, count: 2 });

    // Delivery asks for an area, not for a radius and a map pin.
    const refused = await request(server())
      .patch(`/outlets/${outletId}`)
      .set(auth)
      .send({ deliveryEnabled: true })
      .expect(400);
    expect((refused.body as { message: string }).message).toMatch(
      /Add a delivery area first/,
    );
    const zone = await request(server())
      .post(`/outlets/${outletId}/delivery-zones`)
      .set(auth)
      .send({ name: 'Dubai', fee: 25, regionIds: [await region('AE-DU')] })
      .expect(201);
    await request(server())
      .patch(`/outlets/${outletId}`)
      .set(auth)
      .send({ deliveryEnabled: true })
      .expect(200);
    await ticked('products', 'delivery', 'payment');

    // The only area cannot go while delivery is on: it would mean "anywhere".
    const zoneUrl = `/outlets/${outletId}/delivery-zones/${(zone.body as Created).id}`;
    await request(server()).delete(zoneUrl).set(auth).expect(409);
    await request(server())
      .patch(zoneUrl)
      .set(auth)
      .send({ isActive: false })
      .expect(409);

    const theme = await request(server())
      .post('/themes')
      .set(auth)
      .send({ name: 'Bloom', fromTemplate: 'bloom' })
      .expect(201);
    await request(server())
      .post(`/themes/${(theme.body as Created).id}/publish`)
      .set(auth)
      .expect(201);
    for (const type of ['TERMS', 'PRIVACY'])
      await request(server())
        .patch(`/shop/policy-pages/${type}`)
        .set(auth)
        .send({ content: '<p>Our words</p>' })
        .expect(200);
    await ticked('products', 'delivery', 'payment', 'look');
    await request(server())
      .patch('/shop/policy-pages/REFUND')
      .set(auth)
      .send({ content: '<p>Our words</p>' })
      .expect(200);
    await ticked('products', 'delivery', 'payment', 'look', 'policies');

    await shop.verify();
    await request(server())
      .patch('/shop')
      .set(auth)
      .send({ published: true })
      .expect(200);

    const order = async (code: string) =>
      request(server())
        .post(`/public/${shop.slug}/orders`)
        .send({
          outletId,
          orderType: 'delivery',
          paymentMethod: 'cash_on_delivery',
          customerName: 'Test order',
          customerPhone: '+971501234567',
          customerAddress: 'Villa 1, Al Wasl Road',
          regionId: await region(code),
          items: [{ productId, quantity: 1 }],
        });
    // Outside the areas is refused, never delivered at a guessed fee.
    expect((await order('AE-AZ')).status).toBe(400);
    const placed = await order('AE-DU');
    expect(placed.status).toBe(201);
    const rows = await db.query<
      ({ deliveryFee: string; total: string } & RowDataPacket)[]
    >(`SELECT deliveryFee, total FROM \`order\` WHERE outletId = ?`, [
      outletId,
    ]);
    expect(rows.map((r) => [+r.deliveryFee, +r.total])).toEqual([[25, 145]]);

    const last = await shop.list();
    expect(last.active).toBe(true);
    expect(last.steps.every((s) => s.done)).toBe(true);
    expect(await shop.list()).toEqual({ active: false, steps: [] });
    // Undoing a step does not bring it back.
    await request(server())
      .patch('/shop')
      .set(auth)
      .send({ published: false })
      .expect(200);
    expect((await shop.list()).active).toBe(false);
  });

  it('never appears for a shop from before, and can be hidden for good', async () => {
    const shop = await signUp('ready-old');
    const basics = async () =>
      (
        (await request(server()).get('/shop/basics').set(shop.auth)).body as {
          gettingReady: boolean;
        }
      ).gettingReady;
    expect(await basics()).toBe(true);
    await request(server())
      .post('/shop/get-ready/hide')
      .set(shop.auth)
      .expect(200);
    expect(await basics()).toBe(false);
    expect((await shop.list()).active).toBe(false);

    await db.execute(
      `UPDATE shop SET getReadySince = NULL, getReadyDoneAt = NULL WHERE subdomain = ?`,
      [shop.slug],
    );
    expect(await basics()).toBe(false);
    expect((await shop.list()).active).toBe(false);
    // The two dates are ours, not part of the shop's settings.
    const settings = await request(server()).get('/shop').set(shop.auth);
    expect(settings.body).not.toHaveProperty('getReadySince');
  });
});
