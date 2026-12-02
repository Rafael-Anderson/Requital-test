import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { JobsWorkerService } from '../src/jobs/jobs.worker.service';
import { SliderPollService } from '../src/delivery-providers/slider-poll.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Slider status tracking (2026-12): webhook outcomes, every documented status,
// unknown statuses parked, the polling fallback, and the order-side
// consequences (out for delivery, delivered exactly once with COD recorded,
// failed/cancelled back to preparing with one merchant alert). Every Slider
// HTTP call is mocked; the polling fallback is asserted to send GETs only.

const TOKEN = 'whsec_tracking_token';

interface Sent {
  method: string;
  url: string;
}
let sent: Sent[] = [];
let orderCounter = Date.now();
// What the mocked GET /deliveries/{n} answers, per Slider order number.
const remote = new Map<
  number,
  { status: string; driver?: Record<string, unknown> | null; fail?: number }
>();

function jsonRes(status: number, data: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
  };
}

function b<T>(res: Response): T {
  return res.body as T;
}

describe('Slider tracking (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let jobs: JobsWorkerService;
  let poll: SliderPollService;
  const runId = Date.now();
  const slug = `slider-track-${runId}`;
  let shopId: number;
  let token: string;
  let outletId: number;
  let productId: number;

  beforeAll(async () => {
    process.env.SLIDER_API_KEY = 'sk_test_platform';
    process.env.SLIDER_ENVIRONMENT = 'sandbox';
    process.env.SLIDER_WEBHOOK_TOKEN = TOKEN;
    const mod: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = mod.get(DatabaseService);
    jobs = mod.get(JobsWorkerService);
    poll = mod.get(SliderPollService);

    global.fetch = jest.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      sent.push({ method, url: input });
      if (input.includes('nominatim.openstreetmap.org')) {
        return jsonRes(200, [
          { lat: '25.10', lon: '55.20', display_name: 'x' },
        ]);
      }
      if (input.includes('/deliveries/fare')) {
        return jsonRes(200, {
          distance_km: 5,
          duration_minutes: 18,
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
      if (method === 'POST' && input.endsWith('/deliveries')) {
        orderCounter += 1;
        return jsonRes(201, {
          order_number: orderCounter,
          status: 'searching_rider',
          fare: 12,
          currency: 'AED',
          distance_km: 5,
          tracking_url: `https://slider-app.com/t/${orderCounter}`,
          created_at: new Date().toISOString(),
        });
      }
      const m = /\/deliveries\/(\d+)$/.exec(input);
      if (m && method === 'GET') {
        const r = remote.get(Number(m[1]));
        if (!r) return jsonRes(404, { message: 'not found' });
        if (r.fail) {
          r.fail -= 1;
          return jsonRes(503, { message: 'down' });
        }
        return jsonRes(200, {
          order_number: Number(m[1]),
          status: r.status,
          tracking_url: `https://slider-app.com/t/${m[1]}`,
          driver: r.driver ?? null,
        });
      }
      if (m && method === 'DELETE') return jsonRes(204, undefined);
      throw new Error(`Unhandled fetch: ${method} ${input}`);
    }) as unknown as typeof fetch;

    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Track Admin',
        email: `slider-track-${runId}@test.com`,
        password: 'password123',
        shopName: 'Track Shop',
        subdomain: slug,
      })
      .expect(201);
    token = b<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      b<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    shopId = b<{ shopId: number }>(
      await auth(request(app.getHttpServer()).get('/auth/me')).expect(200),
    ).shopId;
    outletId = b<{ id: number }[]>(
      await auth(request(app.getHttpServer()).get('/outlets')).expect(200),
    )[0].id;
    await auth(request(app.getHttpServer()).patch(`/outlets/${outletId}`))
      .send({
        active: true,
        deliveryEnabled: true,
        latitude: 25.2048,
        longitude: 55.2708,
        deliveryRadiusKm: 20,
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
        name: 'Roses',
        price: 50,
        thumbnail: 'https://example.com/x.jpg',
        sku: `TRK-${runId}`,
        trackInventory: true,
        collectionIds: [b<{ id: number }>(collection).id],
      })
      .expect(201);
    productId = b<{ id: number }>(product).id;
    await auth(
      request(app.getHttpServer()).patch('/products/stock/bulk-adjust'),
    )
      .send({ outletId, adjustments: [{ productId, delta: 1000 }] })
      .expect(200);
    await auth(request(app.getHttpServer()).patch('/shop'))
      .send({ published: true })
      .expect(200);
    await auth(request(app.getHttpServer()).patch('/slider-settings'))
      .send({ enabled: true })
      .expect(200);
    await db.execute(
      `UPDATE shop SET sliderAccountId = 'acct_test' WHERE id = ?`,
      [shopId],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  function auth(r: request.Test) {
    return r.set('Authorization', `Bearer ${token}`);
  }

  async function newOrder(
    paymentMethod = 'cash_on_delivery',
    advanceTo?: string,
  ): Promise<number> {
    const res = await request(app.getHttpServer())
      .post(`/public/${slug}/orders`)
      .send({
        outletId,
        customerName: 'Track Customer',
        customerPhone: '0501234567',
        customerAddress: '1 Sheikh Zayed Rd',
        orderType: 'delivery',
        paymentMethod,
        latitude: 25.2048,
        longitude: 55.2708,
        items: [{ productId, quantity: 1 }],
      });
    if (res.status !== 201)
      throw new Error(
        `order create ${res.status}: ${JSON.stringify(res.body)}`,
      );
    const id = b<{ order: { id: number } }>(res).order.id;
    for (const s of ['confirmed', 'preparing', 'out_for_delivery']) {
      if (!advanceTo) break;
      await auth(request(app.getHttpServer()).patch(`/orders/${id}/status`))
        .send({ status: s })
        .expect(200);
      if (s === advanceTo) break;
    }
    return id;
  }

  async function dispatch(orderId: number): Promise<number> {
    const res = await auth(
      request(app.getHttpServer()).post(`/orders/${orderId}/slider-delivery`),
    )
      .send({ vehicleType: 'bike' })
      .expect(201);
    return b<{ externaldelivery: { sliderOrderNumber: number } }>(res)
      .externaldelivery.sliderOrderNumber;
  }

  function hook(
    payload: Record<string, unknown>,
    headers: Record<string, string> = { 'x-slider-webhook-token': TOKEN },
  ) {
    let r = request(app.getHttpServer()).post('/slider/webhook');
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return r.send(payload);
  }

  // Sends a webhook and runs the job it queued.
  async function report(
    orderId: number,
    n: number,
    status: string,
    extra: Record<string, unknown> = {},
  ) {
    await hook({
      order_number: n,
      order_id: String(orderId),
      status,
      timestamp: `${Date.now()}-${Math.random()}`,
      ...extra,
    }).expect(200);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM job WHERE shopId = ? AND type = 'process_slider_webhook' AND status = 'pending' ORDER BY id`,
      [shopId],
    );
    for (const r of rows) await jobs.processJobById(r.id as number);
  }

  async function detail(orderId: number) {
    const res = await auth(
      request(app.getHttpServer()).get(`/orders/${orderId}`),
    ).expect(200);
    return b<{
      status: string;
      cashCollectedAt: string | null;
      cashCollectedBy: number | null;
      paymentStatus: string;
      deliveryAssignment: Record<string, unknown> | null;
      externaldelivery: Record<string, unknown> & { status: string };
    }>(res);
  }

  async function calls(
    n: number,
  ): Promise<
    { outcome: string; reason: string | null; tokenHeader: string | null }[]
  > {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT outcome, reason, tokenHeader FROM sliderwebhookcall WHERE sliderOrderNumber = ? ORDER BY id`,
      [n],
    );
    return rows.map((r) => ({
      outcome: String(r.outcome),
      reason: (r.reason as string | null) ?? null,
      tokenHeader: (r.tokenHeader as string | null) ?? null,
    }));
  }

  async function auditCount(
    orderId: number,
    action: string,
    toStatus?: string,
  ) {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM auditlog WHERE shopId = ? AND entityType = 'order' AND entityId = ? AND action = ?
         ${toStatus ? "AND JSON_UNQUOTE(JSON_EXTRACT(`after`, '$.status')) = ?" : ''}`,
      toStatus
        ? [shopId, orderId, action, toStatus]
        : [shopId, orderId, action],
    );
    return Number(rows[0].c);
  }

  async function alertJobs(orderId: number) {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM job WHERE shopId = ? AND type = 'send_merchant_whatsapp_alert' AND idempotencyKey LIKE 'slider:delivery:%' AND JSON_EXTRACT(payload, '$.orderId') = ?`,
      [shopId, orderId],
    );
    return Number(rows[0].c);
  }

  it('stores at_dropoff (it used to become pending) and records the call as accepted', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    await report(orderId, n, 'at_dropoff', {
      driver_info: {
        name: 'Omar Khalid',
        phone_number: '+971500000001',
        latitude: 25.1,
        longitude: 55.2,
        vehicle: 'Bike',
      },
      estimated_delivery_time: 6,
    });
    const o = await detail(orderId);
    expect(o.externaldelivery.status).toBe('at_dropoff');
    expect(o.externaldelivery.driverName).toBe('Omar Khalid');
    expect(o.externaldelivery.driverVehicle).toBe('Bike');
    expect(o.externaldelivery.estimatedDeliveryMinutes).toBe(6);
    // The parcel left the shop: out for delivery through the staff path.
    expect(o.status).toBe('out_for_delivery');
    expect(o.deliveryAssignment).toMatchObject({
      kind: 'slider',
      status: 'at_dropoff',
      riderFirstName: 'Omar',
    });
    expect((await calls(n)).map((c) => [c.outcome, c.reason])).toEqual([
      ['accepted', 'changed'],
    ]);
  });

  it('parks an unknown status visibly and leaves the stored status alone', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    await report(orderId, n, 'rider_on_break');
    const o = await detail(orderId);
    expect(o.externaldelivery.status).toBe('searching_rider');
    expect(o.externaldelivery.unknownStatus).toBe('rider_on_break');
    expect((await calls(n)).map((c) => [c.outcome, c.reason])).toEqual([
      ['parked', 'unknown_status'],
    ]);
    await report(orderId, n, 'rider_assigned');
    expect((await detail(orderId)).externaldelivery.unknownStatus).toBeNull();
  });

  it('accepts the token in the header the partner chose, and records every refusal with its reason', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    const p = {
      order_number: n,
      order_id: String(orderId),
      status: 'rider_assigned',
      timestamp: 't1',
    };
    await hook(p, { authorization: `Bearer ${TOKEN}` }).expect(200);
    await hook({ ...p, timestamp: 't2' }, { 'x-webhook-token': TOKEN }).expect(
      200,
    );
    await hook({ ...p, timestamp: 't3' }, {}).expect(401);
    await hook(
      { ...p, timestamp: 't4' },
      { 'x-webhook-token': 'wrong' },
    ).expect(401);
    const rows = await calls(n);
    expect(rows.map((c) => [c.outcome, c.reason, c.tokenHeader])).toEqual([
      ['accepted', 'queued', 'authorization'],
      ['accepted', 'queued', 'x-webhook-token'],
      ['rejected', 'missing_token', null],
      ['rejected', 'wrong_token', null],
    ]);
  });

  it('a call naming an order that is not this Slider delivery matches nothing (and is recorded)', async () => {
    const orderA = await newOrder('cash_on_delivery', 'preparing');
    const nA = await dispatch(orderA);
    const orderB = await newOrder('cash_on_delivery', 'preparing');
    await hook({
      order_number: nA,
      order_id: String(orderB),
      status: 'delivered',
      timestamp: 'x',
    }).expect(200);
    expect((await calls(nA)).map((c) => [c.outcome, c.reason])).toEqual([
      ['ignored', 'unknown_delivery'],
    ]);
    expect((await detail(orderB)).status).toBe('preparing');
    expect((await detail(orderA)).externaldelivery.status).toBe(
      'searching_rider',
    );
  });

  it('delivered marks the order Delivered once, records COD cash as collected by the Slider rider, and leaves payment unpaid', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    await report(orderId, n, 'picked_up', { driver_info: { name: 'Sara' } });
    expect((await detail(orderId)).status).toBe('out_for_delivery');
    await report(orderId, n, 'delivered');
    await report(orderId, n, 'delivered');
    // A stale report after delivered changes nothing.
    await report(orderId, n, 'in_transit');
    const o = await detail(orderId);
    expect(o.status).toBe('delivered');
    expect(o.cashCollectedAt).not.toBeNull();
    expect(o.cashCollectedBy).toBeNull();
    expect(o.paymentStatus).toBe('unpaid');
    expect(o.externaldelivery.deliveredOutcome).toBe('marked_delivered');
    expect(o.externaldelivery.codCollectedAt).not.toBeNull();
    expect(o.externaldelivery.codType).toBe('cash');
    expect(Number(o.externaldelivery.codAmount)).toBeGreaterThan(0);
    expect(o.deliveryAssignment).toMatchObject({
      kind: 'slider',
      codCollectedBySlider: { currency: 'AED' },
    });
    expect(await auditCount(orderId, 'order.status_changed', 'delivered')).toBe(
      1,
    );
    expect((await calls(n)).map((c) => c.reason)).toEqual([
      'changed',
      'changed',
      'same',
      'terminal',
    ]);
  });

  it('delivered steps an order that staff never moved past New (dispatching it was the staff action)', async () => {
    const orderId = await newOrder('cash_on_delivery');
    const n = await dispatch(orderId);
    await report(orderId, n, 'delivered');
    expect((await detail(orderId)).status).toBe('delivered');
    expect(await auditCount(orderId, 'order.status_changed')).toBe(4);
  });

  it('return_trip_started moves the order back to preparing, with the reason and one merchant alert', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    await report(orderId, n, 'in_transit');
    expect((await detail(orderId)).status).toBe('out_for_delivery');
    await report(orderId, n, 'return_trip_started');
    await report(orderId, n, 'return_trip_started');
    // A later "delivered" after a return trip must never deliver the order.
    await report(orderId, n, 'delivered');
    await report(orderId, n, 'cancelled');
    const o = await detail(orderId);
    expect(o.status).toBe('preparing');
    expect(o.cashCollectedAt).toBeNull();
    expect(o.externaldelivery.status).toBe('cancelled');
    expect(String(o.externaldelivery.failureReason)).toContain(
      'bringing the order back',
    );
    expect(await alertJobs(orderId)).toBe(1);
    expect(await auditCount(orderId, 'order.delivery_failed')).toBe(1);
    // The order can be sent again; the same delivery row is reused.
    const n2 = await dispatch(orderId);
    expect(n2).not.toBe(n);
    const again = await detail(orderId);
    expect(again.externaldelivery.status).toBe('searching_rider');
    expect(again.externaldelivery.failureReason).toBeNull();
  });

  it('cancelled by Slider alerts once; cancelled by staff does not', async () => {
    const orderA = await newOrder('cash_on_delivery', 'out_for_delivery');
    const nA = await dispatch(orderA);
    await report(orderA, nA, 'cancelled');
    expect((await detail(orderA)).status).toBe('preparing');
    expect(await alertJobs(orderA)).toBe(1);

    const orderB = await newOrder('cash_on_delivery', 'out_for_delivery');
    const nB = await dispatch(orderB);
    await auth(
      request(app.getHttpServer()).delete(`/orders/${orderB}/slider-delivery`),
    ).expect(200);
    await report(orderB, nB, 'cancelled');
    await poll.runOnce();
    expect((await detail(orderB)).status).toBe('out_for_delivery');
    expect(await alertJobs(orderB)).toBe(0);
  });

  it('polling picks up a missed webhook with GET only, and backs off on a failure', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    await db.execute(
      `UPDATE externaldelivery SET nextPollAt = NOW(3) - INTERVAL 1 MINUTE WHERE sliderOrderNumber = ?`,
      [n],
    );
    remote.set(n, {
      status: 'picked_up',
      driver: {
        name: 'Hamad Ali',
        phone_number: '+971500000002',
        latitude: 25.12,
        longitude: 55.22,
        vehicle: 'Car',
      },
    });
    sent = [];
    await poll.runOnce();
    expect(
      sent
        .filter((s) => s.url.endsWith(`/deliveries/${n}`))
        .map((s) => s.method),
    ).toEqual(['GET']);
    expect(sent.every((s) => s.method === 'GET')).toBe(true);
    let o = await detail(orderId);
    expect(o.externaldelivery.status).toBe('picked_up');
    expect(o.status).toBe('out_for_delivery');
    expect(o.deliveryAssignment).toMatchObject({ riderFirstName: 'Hamad' });

    // Not due again yet: no call.
    sent = [];
    await poll.runOnce();
    expect(sent.filter((s) => s.url.endsWith(`/deliveries/${n}`))).toHaveLength(
      0,
    );

    // Due, Slider down: backs off, nothing changes.
    remote.set(n, { status: 'delivered', fail: 2 });
    await db.execute(
      `UPDATE externaldelivery SET nextPollAt = NOW(3) - INTERVAL 1 MINUTE WHERE sliderOrderNumber = ?`,
      [n],
    );
    await poll.runOnce();
    const rows = await db.query<RowDataPacket[]>(
      `SELECT pollFailures, nextPollAt > NOW(3) AS later FROM externaldelivery WHERE sliderOrderNumber = ?`,
      [n],
    );
    expect(Number(rows[0].pollFailures)).toBe(1);
    expect(Number(rows[0].later)).toBe(1);

    // Back up: delivered through the poll, exactly like a webhook.
    remote.set(n, { status: 'delivered' });
    await db.execute(
      `UPDATE externaldelivery SET nextPollAt = NOW(3) - INTERVAL 1 MINUTE WHERE sliderOrderNumber = ?`,
      [n],
    );
    await poll.runOnce();
    o = await detail(orderId);
    expect(o.status).toBe('delivered');
    expect(o.cashCollectedAt).not.toBeNull();
    // Finished: no longer polled.
    const after = await db.query<RowDataPacket[]>(
      `SELECT nextPollAt FROM externaldelivery WHERE sliderOrderNumber = ?`,
      [n],
    );
    expect(after[0].nextPollAt).toBeNull();
  });

  it('the tracking view refreshes from Slider at most once a minute and logs the first open', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    const n = await dispatch(orderId);
    remote.set(n, {
      status: 'rider_assigned',
      driver: {
        name: 'Yousef Nasser',
        phone_number: '+971500000003',
        latitude: 25.13,
        longitude: 55.23,
        vehicle: 'Bike',
      },
    });
    sent = [];
    const first = await auth(
      request(app.getHttpServer()).get(
        `/orders/${orderId}/slider-delivery/tracking?refresh=1&open=1`,
      ),
    ).expect(200);
    expect(first.body).toMatchObject({
      sliderOrderNumber: n,
      status: 'rider_assigned',
      rider: { name: 'Yousef Nasser', phone: '+971500000003', vehicle: 'Bike' },
      cod: { type: 'cash', currency: 'AED', collectedAt: null },
      refreshed: true,
    });
    const view = b<{
      pickup: { latitude: number };
      recipientPhone: string | null;
    }>(first);
    expect(view.pickup.latitude).toBeCloseTo(25.2048);
    expect(view.recipientPhone).toBeTruthy();
    const again = await auth(
      request(app.getHttpServer()).get(
        `/orders/${orderId}/slider-delivery/tracking?refresh=1`,
      ),
    ).expect(200);
    expect(b<{ refreshed: boolean }>(again).refreshed).toBe(false);
    expect(
      sent
        .filter((s) => s.url.endsWith(`/deliveries/${n}`))
        .map((s) => s.method),
    ).toEqual(['GET']);
    const logged = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM customerdataaccess WHERE shopId = ? AND resourceType = 'order' AND resourceId = ?`,
      [shopId, orderId],
    );
    expect(Number(logged[0].c)).toBe(1);
    // The order detail itself does not carry the points sent to Slider.
    const o = await detail(orderId);
    expect(o.externaldelivery).not.toHaveProperty('dropoffLat');
  });

  it('a second dispatch while a delivery is live is refused before Slider is called', async () => {
    const orderId = await newOrder('cash_on_delivery', 'preparing');
    await dispatch(orderId);
    sent = [];
    await auth(
      request(app.getHttpServer()).post(`/orders/${orderId}/slider-delivery`),
    )
      .send({ vehicleType: 'bike' })
      .expect(409);
    expect(
      sent.filter((s) => s.method === 'POST' && s.url.endsWith('/deliveries')),
    ).toHaveLength(0);
  });
});
