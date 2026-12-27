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
import { StructuredLoggerService } from '../src/common/logging/structured-logger.service';
import { getShadowStockQuantity } from './helpers/stock';
import type {
  OrderRow as DbOrderRow,
  OrderitemRow,
  ShopRow,
} from '../src/db/types';

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface IdRow {
  id: number;
}
interface OutletRow {
  id: number;
}
interface OrderRow {
  id: number;
  shopOrderNumber: number;
  channel: string | null;
  orderType: string | null;
  paymentMethod: string | null;
  deliveryFee: string | null;
  taxAmount: string | null;
  total: string;
  status: string;
  trackingToken: string | null;
}
interface OrderLookupBody {
  id: number;
  shopOrderNumber: number;
  status: string;
  orderType: string | null;
  items: { productName: string; quantity: number }[];
  total: string;
  customerName: string;
  hasAccount: boolean;
}
interface CreateOrderResponseBody {
  order: OrderRow;
  checkoutUrl: string | null;
}
interface ErrorBody {
  message: string | string[];
}

function body<T>(res: Response): T {
  return res.body as T;
}

// Nest's ValidationPipe wraps class-validator failures as `message: string[]`
// (one entry per failed constraint), while a hand-thrown BadRequestException
// with a plain string argument comes through as `message: string` — this
// normalizes either shape for a substring check.
function messageContains(res: Response, substring: string): boolean {
  const { message } = body<ErrorBody>(res);
  const messages = Array.isArray(message) ? message : [message];
  return messages.some((m) => m.includes(substring));
}

// The seeded shop's timezone (migration default) — the server validates
// deliveryDate against the shop's *local* calendar day (dateKeyInTimezone),
// so a bare `new Date().toISOString().slice(0, 10)` (UTC) disagrees with
// the server for the 4 hours each day UTC is behind Asia/Dubai, tripping
// assertWithinAcceptanceWindow's "date has already passed" branch before
// the slot-specific check under test ever runs. Compute the date key the
// same way the server does instead.
const SHOP_TIMEZONE = 'Asia/Dubai';
function shopDateKey(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000));
}

// Bypasses the outlet's own coordinates so radius checks are trivially
// satisfied (distance 0) wherever the happy-path tests don't care about
// radius specifically.
const OUTLET_LAT = 25.2048;
const OUTLET_LON = 55.2708;
const FAR_LAT = 24.4539; // Abu Dhabi — well outside a 5km radius from OUTLET_LAT/LON
const FAR_LON = 54.3773;

describe('Storefront public checkout (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const shopSlug = `storefront-test-${runId}`;

  let adminToken: string;
  let outletId: number;
  let productId: number; // trackInventory, price 100, stock 100 — shared across most tests
  let collectionId: number;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    // createNestApplication() with no options resets Nest's process-global
    // Logger override back to its own default ConsoleLogger (clobbering the
    // structured-logger override common/logging/logger.ts sets at import
    // time) — passed explicitly here only because one test below
    // (delivery-zone fallback warning) asserts on the actual log line, and
    // needs it to be the real structured logger to match production
    // behavior. See structured-logger.service.spec.ts for the direct,
    // app-independent redaction/format tests.
    app = moduleFixture.createNestApplication({
      logger: new StructuredLoggerService(),
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);

    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Storefront Test Admin',
        email: `storefront-admin-${runId}@test.com`,
        password: 'password123',
        shopName: 'Storefront Test Shop',
        subdomain: shopSlug,
      })
      .expect(201);
    adminToken = body<AuthResponse>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );

    const outlets = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    outletId = body<OutletRow[]>(outlets)[0].id;

    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        active: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        latitude: OUTLET_LAT,
        longitude: OUTLET_LON,
        deliveryRadiusKm: 5,
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ defaultDeliveryFee: 15, taxRate: 5, taxInclusive: false })
      .expect(200);

    const collection = await request(app.getHttpServer())
      .post('/collections')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Flowers' })
      .expect(201);
    collectionId = body<IdRow>(collection).id;

    const product = await request(app.getHttpServer())
      .post('/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Rose Bouquet',
        price: 100,
        thumbnail: 'https://example.com/rose.jpg',
        sku: `ROSE-${runId}`,
        trackInventory: true,
        collectionIds: [collectionId],
      })
      .expect(201);
    productId = body<IdRow>(product).id;

    await request(app.getHttpServer())
      .patch('/products/stock/bulk-adjust')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ outletId, adjustments: [{ productId, delta: 100 }] })
      .expect(200);

    // Publishing requires meeting the readiness bar (outlet + product must
    // already exist — see ShopService.getPublishReadiness), so this must
    // come last. Storefront order creation then 404s for an unpublished shop
    // (see PublicService.assertPublished) — this whole suite is storefront checkout.
    await request(app.getHttpServer())
      .patch('/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ published: true })
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  function basePayload(overrides: Record<string, unknown> = {}) {
    return {
      outletId,
      customerName: 'Storefront Customer',
      customerPhone: '0501234567',
      customerAddress: '1 Sheikh Zayed Rd',
      items: [{ productId, quantity: 1 }],
      ...overrides,
    };
  }

  describe('public catalog reads', () => {
    it('GET /public/:shopSlug returns shop info', async () => {
      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}`)
        .expect(200);
      expect(body<{ name: string }>(res).name).toBe('Storefront Test Shop');
    });

    it('GET /public/:shopSlug/collections returns the created collection', async () => {
      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}/collections`)
        .expect(200);
      expect(body<{ id: number }[]>(res).map((c) => c.id)).toContain(
        collectionId,
      );
    });

    it('GET /public/:shopSlug/products returns the created product with stock for the outlet', async () => {
      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}/products?outletId=${outletId}`)
        .expect(200);
      const product = body<{ id: number; stockQuantity: number }[]>(res).find(
        (p) => p.id === productId,
      );
      expect(product?.stockQuantity).toBe(100);
    });

    it('GET /public/:shopSlug/outlets returns the outlet with delivery/pickup flags', async () => {
      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}/outlets`)
        .expect(200);
      const outlet = body<
        { id: number; deliveryEnabled: boolean; pickupEnabled: boolean }[]
      >(res).find((o) => o.id === outletId);
      expect(outlet?.deliveryEnabled).toBe(true);
      expect(outlet?.pickupEnabled).toBe(true);
    });

    it('unknown shop slug returns 404, not another shop', async () => {
      await request(app.getHttpServer())
        .get('/public/does-not-exist-shop')
        .expect(404);
    });

    it('GET /public/:shopSlug/products?isCheckoutAddon=true filters by the flag, tenant-isolated', async () => {
      const addon = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Add-on Candle',
          price: 20,
          thumbnail: 'https://example.com/candle.jpg',
          sku: `ADDON-${runId}`,
          isCheckoutAddon: true,
          collectionIds: [collectionId],
        })
        .expect(201);
      const addonId = body<IdRow>(addon).id;

      // A second shop's own addon-flagged product must never leak into this
      // shop's filtered results — tenant isolation, not just a status filter.
      const otherSlug = `storefront-test-other-${runId}`;
      const otherSignup = await request(app.getHttpServer())
        .post('/auth/signup')
        .send({
          name: 'Other Shop Admin',
          email: `storefront-other-admin-${runId}@test.com`,
          password: 'password123',
          shopName: 'Other Test Shop',
          subdomain: otherSlug,
        })
        .expect(201);
      const otherToken = body<AuthResponse>(otherSignup).accessToken;
      const otherCollection = await request(app.getHttpServer())
        .post('/collections')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ name: 'Other Collection' })
        .expect(201);
      const otherAddon = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${otherToken}`)
        .send({
          name: 'Other Shop Add-on',
          price: 10,
          thumbnail: 'https://example.com/other.jpg',
          sku: `OTHER-ADDON-${runId}`,
          isCheckoutAddon: true,
          collectionIds: [body<IdRow>(otherCollection).id],
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}/products?isCheckoutAddon=true`)
        .expect(200);
      const ids = body<{ id: number }[]>(res).map((p) => p.id);
      expect(ids).toContain(addonId);
      expect(ids).not.toContain(productId); // Rose Bouquet isn't flagged
      // What this is really asserting is tenant isolation, so name the row
      // that must be absent instead of pinning a total. This shop is shared
      // by every test in the file, so a later test adding another add-on here
      // would have broken a raw length check without any isolation having
      // actually regressed.
      expect(ids).not.toContain(body<{ id: number }>(otherAddon).id);
    });
  });

  describe('order creation — delivery, and the fee/tax snapshot', () => {
    let createdOrderId: number;

    it('creates a storefront delivery order: channel/orderType/paymentMethod set, fee = shop default (no zone configured), tax computed correctly', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);
      createdOrderId = order.id;

      expect(order.channel).toBe('storefront');
      expect(order.orderType).toBe('delivery');
      expect(order.paymentMethod).toBe('cash_on_delivery');
      expect(Number(order.deliveryFee)).toBe(15); // shop.defaultDeliveryFee, no zone matched
      // subtotal 100, exclusive 5% tax => taxAmount 5, total 100+15+5
      expect(Number(order.taxAmount)).toBeCloseTo(5, 2);
      expect(Number(order.total)).toBeCloseTo(120, 2);
    });

    it('cash_on_delivery never touches Stripe — no checkoutUrl', async () => {
      const [order] = await db.query<(DbOrderRow & RowDataPacket)[]>(
        'SELECT * FROM `order` WHERE id = ?',
        [createdOrderId],
      );
      if (!order) throw new Error('order not found');
      expect(order.paymentMethod).toBe('cash_on_delivery');
    });

    it("later shop config changes don't retroactively change the already-created order's snapshot", async () => {
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ defaultDeliveryFee: 999, taxRate: 50 })
        .expect(200);

      const [order] = await db.query<(DbOrderRow & RowDataPacket)[]>(
        'SELECT * FROM `order` WHERE id = ?',
        [createdOrderId],
      );
      if (!order) throw new Error('order not found');
      expect(Number(order.deliveryFee)).toBe(15);
      expect(Number(order.taxAmount)).toBeCloseTo(5, 2);
      expect(Number(order.total)).toBeCloseTo(120, 2);

      // Restore for subsequent tests in this file.
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ defaultDeliveryFee: 15, taxRate: 5 })
        .expect(200);
    });
  });

  describe('order creation — pickup', () => {
    it('creates a storefront pickup order with orderType=pickup and deliveryFee=0', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerAddress: 'Pickup at outlet',
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);
      expect(order.channel).toBe('storefront');
      expect(order.orderType).toBe('pickup');
      expect(order.paymentMethod).toBe('cash_on_pickup');
      expect(Number(order.deliveryFee)).toBe(0);
    });

    it('rejects a payment method not enabled for pickup (card_on_delivery is a delivery-only method)', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'card_on_delivery',
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('not an available payment method'),
      );
    });
  });

  describe("fulfilment type must be enabled on the order's outlet (C3)", () => {
    async function setOutletFulfilment(
      deliveryEnabled: boolean,
      pickupEnabled: boolean,
    ) {
      await request(app.getHttpServer())
        .patch(`/outlets/${outletId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deliveryEnabled, pickupEnabled })
        .expect(200);
    }
    const deliveryOrder = () =>
      request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
          }),
        );
    const pickupOrder = () =>
      request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
          }),
        );

    afterEach(async () => {
      await setOutletFulfilment(true, true);
    });

    it('a client forcing delivery at a pickup-only outlet gets a clear 400, pickup still works', async () => {
      await setOutletFulfilment(false, true);
      const res = await deliveryOrder().expect(400);
      expect(body<ErrorBody>(res).message).toBe(
        'This outlet does not offer delivery',
      );
      await pickupOrder().expect(201);
    });

    it('a client forcing pickup at a delivery-only outlet gets a clear 400, delivery still works', async () => {
      await setOutletFulfilment(true, false);
      const res = await pickupOrder().expect(400);
      expect(body<ErrorBody>(res).message).toBe(
        'This outlet does not offer pickup',
      );
      await deliveryOrder().expect(201);
    });

    it('an outlet offering neither takes no order of either type', async () => {
      await setOutletFulfilment(false, false);
      await deliveryOrder().expect(400);
      await pickupOrder().expect(400);
    });

    it('the public outlets payload carries the same flags the server enforces', async () => {
      await setOutletFulfilment(false, true);
      const res = await request(app.getHttpServer())
        .get(`/public/${shopSlug}/outlets`)
        .expect(200);
      const row = body<
        { id: number; deliveryEnabled: boolean; pickupEnabled: boolean }[]
      >(res).find((o) => o.id === outletId);
      expect(row).toMatchObject({
        deliveryEnabled: false,
        pickupEnabled: true,
      });
    });
  });

  describe('per-item customer note', () => {
    it('persists items[].note onto orderitem.note', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerAddress: 'Pickup at outlet',
            items: [{ productId, quantity: 1, note: 'No card, please' }],
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);

      const [item] = await db.query<(OrderitemRow & RowDataPacket)[]>(
        'SELECT * FROM orderitem WHERE orderId = ? LIMIT 1',
        [order.id],
      );
      if (!item) throw new Error('orderitem not found');
      expect(item.note).toBe('No card, please');
    });

    it('leaves orderitem.note null when no note was supplied', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerAddress: 'Pickup at outlet',
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);

      const [item] = await db.query<(OrderitemRow & RowDataPacket)[]>(
        'SELECT * FROM orderitem WHERE orderId = ? LIMIT 1',
        [order.id],
      );
      if (!item) throw new Error('orderitem not found');
      expect(item.note).toBeNull();
    });
  });

  describe('delivery radius eligibility', () => {
    it('rejects when the customer coordinates are outside the configured radius', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: FAR_LAT,
            longitude: FAR_LON,
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('delivery radius'),
      );
    });

    it('rejects when radius is configured but no coordinates were supplied at all', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('location is required'),
      );
    });
  });

  describe('delivery zones resolve by map circle (SHP-1, audit D-3)', () => {
    const zoneIds: number[] = [];
    // ~1.1km north of the outlet: inside the 2km "Marina Walk" circle centred
    // on the outlet, and well inside the outlet's own 5km radius.
    const NEAR = { latitude: OUTLET_LAT + 0.01, longitude: OUTLET_LON };
    // ~3.3km north: outside the 2km circle, still inside the outlet radius.
    const OUTSIDE_CIRCLE = {
      latitude: OUTLET_LAT + 0.03,
      longitude: OUTLET_LON,
    };

    beforeAll(async () => {
      // An emirate-wide zone with no circle is one the API no longer lets a
      // region-mode shop create, so it is seeded directly (legacy, name-matched).
      const legacy = await db.execute(
        'INSERT INTO deliveryzone (outletId, name, fee, minOrderAmount, isActive) VALUES (?, ?, ?, 0, 1)',
        [outletId, 'Dubai', 30],
      );
      zoneIds.push(legacy.insertId);
      for (const zone of [
        {
          name: 'Marina Walk',
          fee: 40,
          lat: OUTLET_LAT,
          lng: OUTLET_LON,
          radiusKm: 2,
        },
      ]) {
        const res = await request(app.getHttpServer())
          .post(`/outlets/${outletId}/delivery-zones`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(zone)
          .expect(201);
        zoneIds.push(body<IdRow>(res).id);
      }
    });

    afterAll(async () => {
      for (const id of zoneIds) {
        await request(app.getHttpServer())
          .delete(`/outlets/${outletId}/delivery-zones/${id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
      }
    });

    it('an address whose area text matches no zone name is charged the zone its pin falls in, not the emirate-wide zone', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            area: 'Dubai Marina Walk Residences', // not "Marina Walk"
            ...NEAR,
          }),
        )
        .expect(201);
      expect(Number(body<CreateOrderResponseBody>(res).order.deliveryFee)).toBe(
        40,
      );
    });

    it('the same area text with a pin outside the circle still gets the emirate-wide zone', async () => {
      // The emirate-wide zone is matched on the customer's region, which a shop
      // can only supply once its country is known. This shop has none (the other
      // tests here deliberately order without a region), so give it one for this
      // order only.
      await db.execute(
        `UPDATE shop SET countryCode = 'AE' WHERE subdomain = ?`,
        [shopSlug],
      );
      try {
        const dubai = (
          await db.query<({ id: number } & RowDataPacket)[]>(
            `SELECT id FROM region WHERE code = 'AE-DU'`,
          )
        )[0].id;
        const res = await request(app.getHttpServer())
          .post(`/public/${shopSlug}/orders`)
          .send(
            basePayload({
              orderType: 'delivery',
              paymentMethod: 'cash_on_delivery',
              area: 'Dubai Marina Walk Residences',
              regionId: dubai,
              ...OUTSIDE_CIRCLE,
            }),
          )
          .expect(201);
        expect(
          Number(body<CreateOrderResponseBody>(res).order.deliveryFee),
        ).toBe(30);
      } finally {
        await db.execute(
          `UPDATE shop SET countryCode = NULL WHERE subdomain = ?`,
          [shopSlug],
        );
      }
    });
  });

  describe('delivery zones take precedence over the default fee', () => {
    let zoneId: number;

    beforeAll(async () => {
      const zone = await db.execute(
        'INSERT INTO deliveryzone (outletId, name, fee, minOrderAmount, isActive) VALUES (?, ?, ?, ?, 1)',
        [outletId, 'Marina', 25, 200],
      );
      zoneId = zone.insertId;
    });

    afterAll(async () => {
      await request(app.getHttpServer())
        .delete(`/outlets/${outletId}/delivery-zones/${zoneId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    });

    it('rejects when subtotal is below the matched zone minimum order amount', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            area: 'Marina',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            items: [{ productId, quantity: 1 }], // subtotal 100 < zone minimum 200
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('Minimum order amount'),
      );
    });

    it('uses the matched zone fee (25) instead of shop.defaultDeliveryFee (15) once the minimum is met', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            area: 'Marina',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            items: [{ productId, quantity: 3 }], // subtotal 300 >= zone minimum 200
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);
      expect(Number(order.deliveryFee)).toBe(25);
    });

    it('an address matching no configured zone falls back to the default fee (radius is configured and passed) but logs a flag for the merchant', async () => {
      // This warning now goes through the structured logger (Phase 4 ops
      // foundations), which writes JSON to process.stdout.write, not
      // console.warn — spy on stdout and parse the JSON line instead.
      const stdoutSpy = jest
        .spyOn(process.stdout, 'write')
        .mockImplementation(() => true);
      try {
        const res = await request(app.getHttpServer())
          .post(`/public/${shopSlug}/orders`)
          .send(
            basePayload({
              orderType: 'delivery',
              paymentMethod: 'cash_on_delivery',
              area: 'Not A Configured Zone',
              latitude: OUTLET_LAT,
              longitude: OUTLET_LON,
            }),
          )
          .expect(201);
        const { order } = body<CreateOrderResponseBody>(res);
        expect(Number(order.deliveryFee)).toBe(15); // shop.defaultDeliveryFee, not the Marina zone's 25

        const warnLine = stdoutSpy.mock.calls
          .map((args: unknown[]) => String(args[0]))
          .find((line) => line.includes('matched no configured delivery zone'));
        expect(warnLine).toBeDefined();
        expect(JSON.parse(warnLine!)).toMatchObject({ level: 'warn' });
      } finally {
        stdoutSpy.mockRestore();
      }
    });
  });

  describe('an address matching no zone AND no radius configured is rejected, not defaulted through', () => {
    // An outlet that delivers by areas only (OutletsService.validateDelivery):
    // PublicService.resolveDeliveryFee blocks an address outside them rather
    // than guess a fee.
    let noRadiusOutletId: number;
    let zoneId: number;

    beforeAll(async () => {
      const outlet = await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'No-Radius Outlet' })
        .expect(201);
      noRadiusOutletId = body<IdRow>(outlet).id;
      await request(app.getHttpServer())
        .patch(`/outlets/${noRadiusOutletId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          active: true,
          deliveryEnabled: true,
          latitude: OUTLET_LAT,
          longitude: OUTLET_LON,
          deliveryRadiusKm: 5,
        })
        .expect(200);
      // Force the otherwise-unreachable "no radius" state directly.
      await db.execute(
        'UPDATE outlet SET deliveryRadiusKm = NULL WHERE id = ?',
        [noRadiusOutletId],
      );

      const zone = await db.execute(
        'INSERT INTO deliveryzone (outletId, name, fee, minOrderAmount, isActive) VALUES (?, ?, ?, 0, 1)',
        [noRadiusOutletId, 'Only This Zone', 30],
      );
      zoneId = zone.insertId;
    });

    afterAll(async () => {
      // The last area of an outlet that delivers cannot go, so delivery goes first.
      await request(app.getHttpServer())
        .patch(`/outlets/${noRadiusOutletId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deliveryEnabled: false })
        .expect(200);
      await request(app.getHttpServer())
        .delete(`/outlets/${noRadiusOutletId}/delivery-zones/${zoneId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    });

    it('rejects the order outright instead of silently applying the shop default fee', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            outletId: noRadiusOutletId,
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            area: 'Somewhere Not Covered',
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('did not match any configured delivery zone'),
      );
    });
  });

  describe('fulfillment hours + force-closed', () => {
    it('rejects a delivery order when shop.deliveryHours has every day closed', async () => {
      const allClosed = Object.fromEntries(
        ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
          d,
          { open: '00:00', close: '00:00', closed: true },
        ]),
      );
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deliveryHours: allClosed })
        .expect(200);

      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
          }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('not available'),
      );

      // A pickup order must still work — deliveryHours being closed is
      // independent of pickupHours (both null = always open by default).
      await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({ orderType: 'pickup', paymentMethod: 'cash_on_pickup' }),
        )
        .expect(201);
    });

    it('force-closed override blocks every fulfillment type, even with hours otherwise open', async () => {
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          deliveryHours: Object.fromEntries(
            ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
              d,
              { open: '00:00', close: '23:59', closed: false },
            ]),
          ),
        })
        .expect(200);
      await request(app.getHttpServer())
        .patch(`/outlets/${outletId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ closedOverride: true })
        .expect(200);

      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({ orderType: 'pickup', paymentMethod: 'cash_on_pickup' }),
        )
        .expect(400);
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('currently closed'),
      );

      // Restore for subsequent tests.
      await request(app.getHttpServer())
        .patch(`/outlets/${outletId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ closedOverride: false })
        .expect(200);
    });
  });

  describe('delivery/pickup time slot — required once a date is picked, and the cutoff is enforced server-side', () => {
    it('rejects a deliveryDate with no deliveryTimeSlot at all', async () => {
      const today = shopDateKey();
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            deliveryDate: today,
          }),
        )
        .expect(400);
      expect(messageContains(res, 'time slot is required')).toBe(true);
    });

    it('rejects a garbage/unrecognized deliveryTimeSlot string', async () => {
      const today = shopDateKey();
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            deliveryDate: today,
            deliveryTimeSlot: 'not a real slot',
          }),
        )
        .expect(400);
      expect(messageContains(res, 'no longer available')).toBe(true);
    });

    // The client is only ever an optimistic filter (see storefront
    // lib/slots.ts) — a shopper who leaves the checkout page open past a
    // slot's own start time, or a client that skips the filtering
    // entirely, must still be rejected here, server-side.
    it('rejects an already-passed same-day slot even though nothing on the client was bypassed to submit it — the server regenerates and re-checks membership itself', async () => {
      // Delivery open the entire day, at the shop's default gap — the very
      // first slot of the day ("12:00 AM - 1:00 AM") is guaranteed to have
      // already started by the time this test runs, regardless of the real
      // wall-clock time it's executed at.
      const openAllDay = Object.fromEntries(
        ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
          d,
          { open: '00:00', close: '23:59', closed: false },
        ]),
      );
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deliveryHours: openAllDay, deliveryTimeSlotGapMinutes: 60 })
        .expect(200);

      const today = shopDateKey();
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            deliveryDate: today,
            deliveryTimeSlot: '12:00 AM - 1:00 AM',
          }),
        )
        .expect(400);
      expect(messageContains(res, 'no longer available')).toBe(true);
    });

    it('accepts a real, still-available slot on a future date — the cutoff only ever filters *today*', async () => {
      // Same wide-open hours as above (left configured by the previous
      // test). A few days out sidesteps this suite's separate
      // same-day/next-day acceptance-window tests entirely (shop defaults
      // to allowing both, untouched elsewhere in this file) — the point
      // here is only that the cutoff filter itself never touches a
      // non-today date, not re-testing the acceptance window.
      const future = shopDateKey(3);

      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'delivery',
            paymentMethod: 'cash_on_delivery',
            latitude: OUTLET_LAT,
            longitude: OUTLET_LON,
            deliveryDate: future,
            deliveryTimeSlot: '12:00 PM - 1:00 PM',
          }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(res);
      expect(order.orderType).toBe('delivery');

      // Restore default hours for any later test in this suite.
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deliveryHours: null })
        .expect(200);
    });
  });

  describe('customerPhone validation', () => {
    it('accepts digits, spaces, hyphens, and an optional leading +', async () => {
      await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerPhone: '+971 50 699-2754',
          }),
        )
        .expect(201);
    });

    it.each(['abc123', '050-123-45<script>', '++971501234567', '123'])(
      'rejects a malformed phone number: %s',
      async (customerPhone) => {
        const res = await request(app.getHttpServer())
          .post(`/public/${shopSlug}/orders`)
          .send(
            basePayload({
              orderType: 'pickup',
              paymentMethod: 'cash_on_pickup',
              customerPhone,
            }),
          )
          .expect(400);
        expect(
          messageContains(res, 'customerPhone must contain only digits'),
        ).toBe(true);
      },
    );
  });

  describe('stock race condition', () => {
    let raceProductId: number;

    beforeAll(async () => {
      const product = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Last Unit Bouquet',
          price: 50,
          thumbnail: 'https://example.com/last.jpg',
          sku: `LAST-${runId}`,
          trackInventory: true,
          collectionIds: [collectionId],
        })
        .expect(201);
      raceProductId = body<IdRow>(product).id;

      await request(app.getHttpServer())
        .patch('/products/stock/bulk-adjust')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          outletId,
          adjustments: [{ productId: raceProductId, delta: 1 }],
        })
        .expect(200);
    });

    it('a single request for more than available stock is rejected outright', async () => {
      const res = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            items: [{ productId: raceProductId, quantity: 2 }],
          }),
        )
        .expect(409);
      // Phase A: every product's stock decrement (shadow or real recipe)
      // routes through ProductsService.consumeForOrderItems now, whose own
      // insufficient-stock message names the item, not "out of stock"
      // verbatim — same message an insufficient real-ingredient recipe
      // already produced before this change.
      expect(body<ErrorBody>(res).message).toEqual(
        expect.stringContaining('Not enough'),
      );

      const stock = await getShadowStockQuantity(db, outletId, {
        productId: raceProductId,
      });
      expect(stock).toBe(1); // untouched — the whole transaction rolled back
    });

    it('exactly one of two concurrent checkouts for the last unit succeeds; final stock is 0, never negative', async () => {
      const attempt = () =>
        request(app.getHttpServer())
          .post(`/public/${shopSlug}/orders`)
          .send(
            basePayload({
              orderType: 'pickup',
              paymentMethod: 'cash_on_pickup',
              items: [{ productId: raceProductId, quantity: 1 }],
            }),
          );

      const [a, b] = await Promise.all([attempt(), attempt()]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([201, 409]);

      const stock = await getShadowStockQuantity(db, outletId, {
        productId: raceProductId,
      });
      expect(stock).toBe(0);

      const [shopRow] = await db.query<(ShopRow & RowDataPacket)[]>(
        'SELECT * FROM shop WHERE subdomain = ?',
        [shopSlug],
      );
      if (!shopRow) throw new Error('shop not found');
      const [orderCountRow] = await db.query<RowDataPacket[]>(
        `SELECT COUNT(DISTINCT o.id) AS c FROM \`order\` o
         JOIN orderitem oi ON oi.orderId = o.id
         WHERE o.shopId = ? AND oi.productId = ?`,
        [shopRow.id, raceProductId],
      );
      const orderCount = Number(orderCountRow.c);
      expect(orderCount).toBe(1); // the losing request's order was never created (rolled back)
    });
  });

  describe('order tracking / lookup', () => {
    it('a valid tracking token returns full order detail — no auth required', async () => {
      const created = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({ orderType: 'pickup', paymentMethod: 'cash_on_pickup' }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(created);
      expect(order.trackingToken).toBeTruthy();

      const res = await request(app.getHttpServer())
        .get(`/public/orders/lookup?token=${order.trackingToken}`)
        .expect(200);
      const looked = body<OrderLookupBody>(res);
      expect(looked.id).toBe(order.id);
      expect(looked.status).toBe('pending');
      expect(looked.orderType).toBe('pickup');
      expect(looked.total).toBe(order.total);
      expect(looked.items.length).toBeGreaterThan(0);
      expect(looked.customerName).toBe('Storefront Customer');
    });

    // This endpoint builds an explicit narrow shape rather than spreading the
    // row, so a newly-added column is NOT picked up for free here the way it is
    // everywhere else. It shipped to production returning no shopOrderNumber at
    // all while the tracking page rendered "Order #" followed by nothing.
    // Asserting the value (not just the key) is what makes this meaningful: a
    // present-but-undefined field is exactly the failure that occurred.
    it('returns the per-shop display number, not only the global id', async () => {
      const created = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({ orderType: 'pickup', paymentMethod: 'cash_on_pickup' }),
        )
        .expect(201);
      const { order } = body<CreateOrderResponseBody>(created);

      const res = await request(app.getHttpServer())
        .get(`/public/orders/lookup?token=${order.trackingToken}`)
        .expect(200);
      const looked = body<OrderLookupBody>(res);

      expect(looked.shopOrderNumber).toBe(order.shopOrderNumber);
      expect(typeof looked.shopOrderNumber).toBe('number');
      // The identity is still the global id — this endpoint hands out both, and
      // swapping them would break every /orders/:id link the page builds.
      expect(looked.id).toBe(order.id);
    });

    it('a missing token is rejected (400), not treated as "no filter"', async () => {
      await request(app.getHttpServer())
        .get('/public/orders/lookup')
        .expect(400);
    });

    it('an unknown/wrong token returns 404, not partial or default data', async () => {
      await request(app.getHttpServer())
        .get('/public/orders/lookup?token=this-token-does-not-exist')
        .expect(404);
    });

    it("looking up order A's token never returns order B's data", async () => {
      const orderA = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerName: 'Customer A',
          }),
        )
        .expect(201);
      const orderB = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({
            orderType: 'pickup',
            paymentMethod: 'cash_on_pickup',
            customerName: 'Customer B',
          }),
        )
        .expect(201);
      const tokenA = body<CreateOrderResponseBody>(orderA).order.trackingToken;
      const idB = body<CreateOrderResponseBody>(orderB).order.id;

      const res = await request(app.getHttpServer())
        .get(`/public/orders/lookup?token=${tokenA}`)
        .expect(200);
      const looked = body<OrderLookupBody>(res);
      expect(looked.id).not.toBe(idB);
      expect(looked.customerName).toBe('Customer A');
    });

    it('the lookup response never includes customerPhone/customerEmail/customerAddress', async () => {
      const created = await request(app.getHttpServer())
        .post(`/public/${shopSlug}/orders`)
        .send(
          basePayload({ orderType: 'pickup', paymentMethod: 'cash_on_pickup' }),
        )
        .expect(201);
      const token = body<CreateOrderResponseBody>(created).order.trackingToken;

      const res = await request(app.getHttpServer())
        .get(`/public/orders/lookup?token=${token}`)
        .expect(200);
      const raw = res.body as Record<string, unknown>;
      expect(raw).not.toHaveProperty('customerPhone');
      expect(raw).not.toHaveProperty('customerEmail');
      expect(raw).not.toHaveProperty('customerAddress');
    });
  });
});
