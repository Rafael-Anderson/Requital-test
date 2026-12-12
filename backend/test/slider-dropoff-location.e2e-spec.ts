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

// Part A: a Slider dropoff that a full-text lookup cannot find. Every outbound
// call (Nominatim, Slider) is answered by the global.fetch mock below; nothing
// leaves the process.

function body<T>(res: Response): T {
  return res.body as T;
}

function jsonRes(status: number, data: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
  };
}

const INTL_CITY = { lat: '25.1650', lon: '55.4100' };
const REPORTED_ADDRESS =
  'Motiwala Warehouse 12, International City, dubai, Dubai';

describe('Slider dropoff location: tiers and map pin (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const realFetch = global.fetch;
  let nominatimQueries: string[] = [];
  // Which queries Nominatim "knows": a function of the q parameter.
  let knows: (q: string) => boolean = () => false;
  let lastFareBody: {
    delivery: { latitude: number; longitude: number };
  } | null = null;

  interface Shop {
    slug: string;
    token: string;
    shopId: number;
    outletId: number;
    productId: number;
  }
  let shopA: Shop;
  let shopB: Shop;

  async function setupShop(tag: string): Promise<Shop> {
    const slug = `slider-dropoff-${tag}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Dropoff Admin',
        email: `dropoff-${tag}-${runId}@test.com`,
        password: 'password123',
        shopName: `Dropoff ${tag}`,
        subdomain: slug,
        country: 'United Arab Emirates',
      })
      .expect(201);
    const token = body<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
    const me = await auth(request(app.getHttpServer()).get('/auth/me'));
    const shopId = body<{ shopId: number }>(me).shopId;
    const outlets = await auth(request(app.getHttpServer()).get('/outlets'));
    const outletId = body<{ id: number }[]>(outlets)[0].id;
    await auth(request(app.getHttpServer()).patch(`/outlets/${outletId}`))
      .send({
        active: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        latitude: 25.2048,
        longitude: 55.2708,
        deliveryRadiusKm: 50,
        phone: '0521234567',
      })
      .expect(200);
    const collection = await auth(
      request(app.getHttpServer()).post('/collections'),
    )
      .send({ name: 'General' })
      .expect(201);
    const product = await auth(request(app.getHttpServer()).post('/products'))
      .send({
        name: 'Dropoff Product',
        price: 50,
        thumbnail: 'https://example.com/x.jpg',
        sku: `DROP-${tag}-${runId}`,
        trackInventory: false,
        collectionIds: [body<{ id: number }>(collection).id],
      })
      .expect(201);
    await auth(request(app.getHttpServer()).patch('/shop'))
      .send({ published: true })
      .expect(200);
    // Slider on for the shop with a customer account (the platform admin's
    // write, done directly here).
    await db.execute(
      `UPDATE shop SET sliderEnabled = 1, sliderAccountId = ?, countryCode = 'AE' WHERE id = ?`,
      [`acct_${tag}`, shopId],
    );
    return {
      slug,
      token,
      shopId,
      outletId,
      productId: body<{ id: number }>(product).id,
    };
  }

  // A delivery order placed with a typed address and no map pin, like the
  // reported one (marked "Address not verified on a map").
  async function unverifiedOrder(shop: Shop, address: string) {
    const regions = await request(app.getHttpServer())
      .get(`/public/${shop.slug}/regions`)
      .expect(200);
    const dubai = body<{ regions: { id: number; nameEn: string }[] }>(
      regions,
    ).regions.find((r) => r.nameEn === 'Dubai');
    const res = await request(app.getHttpServer())
      .post(`/public/${shop.slug}/orders`)
      .send({
        outletId: shop.outletId,
        customerName: 'Dropoff Customer',
        customerPhone: '0501234567',
        customerAddress: address,
        regionId: dubai?.id,
        orderType: 'delivery',
        paymentMethod: 'cash_on_delivery',
        latitude: 25.2,
        longitude: 55.3,
        items: [{ productId: shop.productId, quantity: 1 }],
      })
      .expect((r) => {
        if (r.status !== 201) throw new Error(JSON.stringify(r.body));
      });
    const orderId = body<{ order: { id: number } }>(res).order.id;
    // The storefront stored the shopper's pin; this order is the "no pin, not
    // verified" case, so both are cleared here.
    await db.execute(
      `UPDATE \`order\` SET dropoffLatitude = NULL, dropoffLongitude = NULL, addressUnverified = 1 WHERE id = ?`,
      [orderId],
    );
    return orderId;
  }

  const quote = (shop: Shop, orderId: number) =>
    request(app.getHttpServer())
      .post(`/orders/${orderId}/slider-delivery/quote`)
      .set('Authorization', `Bearer ${shop.token}`);

  beforeAll(async () => {
    process.env.SLIDER_API_KEY = 'sk_test_platform';
    process.env.SLIDER_ENVIRONMENT = 'sandbox';
    process.env.SLIDER_WEBHOOK_TOKEN = 'whsec_test_token';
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

    global.fetch = jest.fn((input: string, init?: RequestInit) => {
      const url = input;
      if (url.includes('nominatim.openstreetmap.org/search')) {
        const q = new URL(url).searchParams.get('q') ?? '';
        nominatimQueries.push(q);
        return jsonRes(
          200,
          knows(q)
            ? [{ ...INTL_CITY, display_name: 'International City' }]
            : [],
        );
      }
      if (url.includes('/deliveries/fare')) {
        lastFareBody = JSON.parse(init?.body as string) as typeof lastFareBody;
        return jsonRes(200, {
          distance_km: 9,
          duration_minutes: 20,
          vehicles: [
            {
              vehicle_type: 'bike',
              delivery_fee: 12,
              is_available: true,
              unavailable_reason: null,
            },
          ],
        });
      }
      throw new Error(`Unhandled fetch in slider-dropoff spec: ${url}`);
    }) as unknown as typeof fetch;

    shopA = await setupShop('a');
    shopB = await setupShop('b');
  });

  beforeEach(() => {
    nominatimQueries = [];
    lastFareBody = null;
    knows = () => false;
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await app.close();
  });

  it('reproduces the report: the full address alone is not found, the simpler area tier is', async () => {
    knows = (q) => q.startsWith('International City');
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    const res = await quote(shopA, orderId).expect(201);
    expect(body<{ distanceKm: number }>(res).distanceKm).toBe(9);
    // Tier order: the full address first, then the area with the city.
    expect(nominatimQueries).toEqual([
      'Motiwala Warehouse 12, International City, dubai, UAE',
      'International City, Dubai, UAE',
    ]);
    expect(lastFareBody?.delivery.latitude).toBeCloseTo(25.165, 4);
  });

  it('every tier failing is a 404 with a stable code the admin opens the picker on, not a crash', async () => {
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    const res = await quote(shopA, orderId).expect(404);
    expect(body<{ message: string; code: string }>(res)).toMatchObject({
      message: "We couldn't find this address on the map",
      code: 'dropoff_location_not_found',
    });
    expect(nominatimQueries).toHaveLength(3);
    // Only the UAE is searched.
    expect(lastFareBody).toBeNull();
  });

  it('a saved pin is used by every later quote and the text search is skipped', async () => {
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    await request(app.getHttpServer())
      .put(`/orders/${orderId}/slider-delivery/dropoff-pin`)
      .set('Authorization', `Bearer ${shopA.token}`)
      .send({ latitude: 25.1661, longitude: 55.4093 })
      .expect(200);
    const rows = await db.query<
      ({
        dropoffLatitude: number;
        dropoffLongitude: number;
        addressUnverified: number;
      } & RowDataPacket)[]
    >(
      `SELECT dropoffLatitude, dropoffLongitude, addressUnverified FROM \`order\` WHERE id = ?`,
      [orderId],
    );
    expect(rows[0].dropoffLatitude).toBeCloseTo(25.1661, 6);
    expect(Number(rows[0].addressUnverified)).toBe(0);

    for (let i = 0; i < 2; i++) {
      await quote(shopA, orderId).expect(201);
      expect(lastFareBody?.delivery).toMatchObject({
        latitude: 25.1661,
        longitude: 55.4093,
      });
    }
    expect(nominatimQueries).toEqual([]);

    // The order response says the address is verified now, and never carries
    // the coordinates themselves.
    const detail = await request(app.getHttpServer())
      .get(`/orders/${orderId}`)
      .set('Authorization', `Bearer ${shopA.token}`)
      .expect(200);
    expect(body<{ addressUnverified: boolean }>(detail).addressUnverified).toBe(
      false,
    );
    expect(detail.body).not.toHaveProperty('dropoffLatitude');
  });

  it('refuses an unusable pin', async () => {
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    await request(app.getHttpServer())
      .put(`/orders/${orderId}/slider-delivery/dropoff-pin`)
      .set('Authorization', `Bearer ${shopA.token}`)
      .send({ latitude: 0, longitude: 0 })
      .expect(400);
    await request(app.getHttpServer())
      .put(`/orders/${orderId}/slider-delivery/dropoff-pin`)
      .set('Authorization', `Bearer ${shopA.token}`)
      .send({ latitude: 95, longitude: 55 })
      .expect(400);
  });

  it('another shop can neither save a pin on, search for, nor quote this order', async () => {
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    await request(app.getHttpServer())
      .put(`/orders/${orderId}/slider-delivery/dropoff-pin`)
      .set('Authorization', `Bearer ${shopB.token}`)
      .send({ latitude: 25.1, longitude: 55.1 })
      .expect(404);
    await request(app.getHttpServer())
      .get(
        `/orders/${orderId}/slider-delivery/dropoff-search?q=International%20City`,
      )
      .set('Authorization', `Bearer ${shopB.token}`)
      .expect(404);
    await quote(shopB, orderId).expect(404);
    const rows = await db.query<
      ({ dropoffLatitude: number | null } & RowDataPacket)[]
    >(`SELECT dropoffLatitude FROM \`order\` WHERE id = ?`, [orderId]);
    expect(rows[0].dropoffLatitude).toBeNull();
  });

  it('the picker search returns UAE points only', async () => {
    knows = (q) => q === 'International City';
    const orderId = await unverifiedOrder(shopA, REPORTED_ADDRESS);
    const res = await request(app.getHttpServer())
      .get(
        `/orders/${orderId}/slider-delivery/dropoff-search?q=International%20City`,
      )
      .set('Authorization', `Bearer ${shopA.token}`)
      .expect(200);
    expect(body<{ latitude: number }[]>(res)).toEqual([
      { latitude: 25.165, longitude: 55.41, displayName: 'International City' },
    ]);
    await request(app.getHttpServer())
      .get(`/orders/${orderId}/slider-delivery/dropoff-search?q=%20`)
      .set('Authorization', `Bearer ${shopA.token}`)
      .expect(400);
  });
});
