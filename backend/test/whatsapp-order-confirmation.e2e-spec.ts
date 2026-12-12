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
import { OrderNotificationsService } from '../src/orders/order-notifications.service';
import { WhatsAppOrderConfirmationService } from '../src/orders/whatsapp-order-confirmation.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Part C: the customer's WhatsApp order confirmation (template). Every call to
// Meta is answered by the global.fetch mock; nothing leaves the process.

function body<T>(res: Response): T {
  return res.body as T;
}

interface SentCall {
  url: string;
  auth: string | null;
  body: {
    to: string;
    type: string;
    template?: {
      name: string;
      language: { code: string };
      components: Array<{
        type: string;
        sub_type?: string;
        index?: string;
        parameters: Array<{ type: string; text: string }>;
      }>;
    };
    text?: { body: string };
  };
}

describe('WhatsApp order confirmation to the customer (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let worker: JobsWorkerService;
  let notifications: OrderNotificationsService;
  const runId = Date.now();
  const realFetch = global.fetch;
  let sent: SentCall[] = [];
  // What Meta answers to the next message: 200, or an error body.
  let metaAnswer: { status: number; body: unknown } = {
    status: 200,
    body: { messages: [{ id: 'wamid.OK' }] },
  };

  interface Shop {
    slug: string;
    token: string;
    shopId: number;
    outletId: number;
    productId: number;
    phoneNumberId: string;
    accessToken: string;
  }
  let shopA: Shop;
  let shopB: Shop;

  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });

  async function setupShop(tag: string, phoneNumberId: string): Promise<Shop> {
    const slug = `wa-confirm-${tag}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'WA Admin',
        email: `wa-confirm-${tag}-${runId}@test.com`,
        password: 'password123',
        shopName: `WA ${tag}`,
        subdomain: slug,
        country: 'United Arab Emirates',
      })
      .expect(201);
    const token = body<{ accessToken: string }>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<{ devVerificationLink?: string }>(signup).devVerificationLink,
    );
    const h = { Authorization: `Bearer ${token}` };
    const me = await request(app.getHttpServer()).get('/auth/me').set(h);
    const shopId = body<{ shopId: number }>(me).shopId;
    const outlets = await request(app.getHttpServer()).get('/outlets').set(h);
    const outletId = body<{ id: number }[]>(outlets)[0].id;
    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}`)
      .set(h)
      .send({ active: true, pickupEnabled: true, deliveryEnabled: false })
      .expect(200);
    const collection = await request(app.getHttpServer())
      .post('/collections')
      .set(h)
      .send({ name: 'General' })
      .expect(201);
    const product = await request(app.getHttpServer())
      .post('/products')
      .set(h)
      .send({
        name: 'WA Product',
        price: 50,
        thumbnail: 'https://example.com/x.jpg',
        sku: `WA-${tag}-${runId}`,
        trackInventory: false,
        collectionIds: [body<{ id: number }>(collection).id],
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch('/shop')
      .set(h)
      .send({ published: true, notifyCustomersWhatsapp: true })
      .expect(200);
    const accessToken = `EAAtoken${tag}${runId}`;
    await request(app.getHttpServer())
      .patch('/whatsapp-settings')
      .set(h)
      .send({ phoneNumberId, accessToken })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/whatsapp-settings/order-confirmation')
      .set(h)
      .send({ enabled: true })
      .expect(200);
    return {
      slug,
      token,
      shopId,
      outletId,
      productId: body<{ id: number }>(product).id,
      phoneNumberId,
      accessToken,
    };
  }

  async function placeOrder(shop: Shop, customerName = 'Sara Ahmed') {
    const res = await request(app.getHttpServer())
      .post(`/public/${shop.slug}/orders`)
      .send({
        outletId: shop.outletId,
        customerName,
        customerPhone: '0501234567',
        customerAddress: 'Pickup at the shop',
        orderType: 'pickup',
        paymentMethod: 'cash_on_pickup',
        items: [{ productId: shop.productId, quantity: 1 }],
      })
      .expect((r) => {
        if (r.status !== 201) throw new Error(JSON.stringify(r.body));
      });
    return body<{ order: { id: number; trackingToken: string } }>(res).order;
  }

  async function jobsFor(shop: Shop, orderId: number) {
    return db.query<({ id: number; status: string } & RowDataPacket)[]>(
      `SELECT id, status FROM job WHERE shopId = ? AND type = 'send_whatsapp_order_confirmation' AND idempotencyKey = ?`,
      [shop.shopId, `order:${orderId}:wa-confirmation`],
    );
  }

  // The confirmation is announced without awaiting the order request.
  async function waitForJob(shop: Shop, orderId: number) {
    for (let i = 0; i < 50; i++) {
      const rows = await jobsFor(shop, orderId);
      if (rows.length > 0) return rows[0].id;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('no WhatsApp confirmation job');
  }

  async function messageRow(orderId: number) {
    const rows = await db.query<
      ({
        status: string;
        reason: string | null;
        message: string | null;
      } & RowDataPacket)[]
    >(
      `SELECT status, reason, message FROM orderwhatsappmessage WHERE orderId = ? AND kind = 'order_confirmation'`,
      [orderId],
    );
    return rows[0];
  }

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
    db = moduleFixture.get(DatabaseService);
    worker = moduleFixture.get(JobsWorkerService);
    notifications = moduleFixture.get(OrderNotificationsService);

    global.fetch = jest.fn((input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://graph.facebook.com/')) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sent.push({
          url,
          auth: headers.Authorization ?? null,
          body: JSON.parse(
            (init?.body as string | undefined) ?? '{}',
          ) as SentCall['body'],
        });
        const a = metaAnswer;
        return Promise.resolve({
          ok: a.status >= 200 && a.status < 300,
          status: a.status,
          json: () => Promise.resolve(a.body),
          text: () => Promise.resolve(JSON.stringify(a.body)),
        });
      }
      throw new Error(`Unhandled fetch in wa-confirmation spec: ${url}`);
    }) as unknown as typeof fetch;

    shopA = await setupShop('a', '1110000000001');
    shopB = await setupShop('b', '2220000000002');
  });

  beforeEach(() => {
    sent = [];
    metaAnswer = { status: 200, body: { messages: [{ id: 'wamid.OK' }] } };
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await app.close();
  });

  it('sends the approved template with the right components, parameters and button suffix', async () => {
    const order = await placeOrder(shopA);
    const jobId = await waitForJob(shopA, order.id);
    await db.execute(
      `UPDATE \`order\` SET deliveryDate = '2026-12-19', deliveryTimeSlot = '2:00 PM - 4:00 PM' WHERE id = ?`,
      [order.id],
    );
    const number = (
      await db.query<({ shopOrderNumber: number } & RowDataPacket)[]>(
        `SELECT shopOrderNumber FROM \`order\` WHERE id = ?`,
        [order.id],
      )
    )[0].shopOrderNumber;
    expect(await worker.processJobById(jobId)).toBe(true);

    const templates = sent.filter((c) => c.body.type === 'template');
    expect(templates).toHaveLength(1);
    // No free-text confirmation as well.
    expect(sent.filter((c) => c.body.type === 'text')).toHaveLength(0);
    const call = templates[0];
    expect(call.url).toBe(
      `https://graph.facebook.com/v21.0/${shopA.phoneNumberId}/messages`,
    );
    expect(call.auth).toBe(`Bearer ${shopA.accessToken}`);
    expect(call.body).toEqual({
      messaging_product: 'whatsapp',
      to: '971501234567',
      type: 'template',
      template: {
        name: 'order_confirmation',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Sara' },
              { type: 'text', text: `#${number}` },
              { type: 'text', text: 'Sat 19 Dec, 2:00 PM - 4:00 PM' },
            ],
          },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: order.trackingToken }],
          },
        ],
      },
    });
    expect((await messageRow(order.id)).status).toBe('sent');

    const history = await request(app.getHttpServer())
      .get(`/orders/${order.id}/history`)
      .set(auth(shopA))
      .expect(200);
    expect(body<{ status: string }[]>(history).map((e) => e.status)).toContain(
      'whatsapp_confirmation_sent',
    );
  });

  it('two triggers for one order queue one job and send one message', async () => {
    const order = await placeOrder(shopA);
    await waitForJob(shopA, order.id);
    const full = {
      id: order.id,
      shopOrderNumber: 1,
      customerName: 'Sara',
      customerEmail: null,
      customerPhone: '0501234567',
      orderType: 'pickup',
      total: '50',
      currency: 'AED',
      outletId: shopA.outletId,
    };
    await notifications.notifyOrderConfirmed(shopA.shopId, full);
    await notifications.notifyOrderConfirmed(shopA.shopId, full);
    const jobs = await jobsFor(shopA, order.id);
    expect(jobs).toHaveLength(1);
    await worker.processJobById(jobs[0].id);
    // A retried job after the send does not send again either.
    await db.execute(
      `UPDATE job SET status = 'pending', attempts = 0, nextAttemptAt = NOW(3) WHERE id = ?`,
      [jobs[0].id],
    );
    await worker.processJobById(jobs[0].id);
    expect(sent.filter((c) => c.body.type === 'template')).toHaveLength(1);
  });

  it('uses the Arabic template when the shop language is Arabic', async () => {
    await request(app.getHttpServer())
      .patch('/whatsapp-settings/order-confirmation')
      .set(auth(shopA))
      .send({
        templateNameAr: 'order_confirmation_ar',
        templateLanguageAr: 'ar',
      })
      .expect(200);
    await db.execute(`UPDATE shop SET defaultLanguage = 'ar' WHERE id = ?`, [
      shopA.shopId,
    ]);
    try {
      const order = await placeOrder(shopA, 'Fatima');
      await worker.processJobById(await waitForJob(shopA, order.id));
      const t = sent.find((c) => c.body.type === 'template')!;
      expect(t.body.template!.name).toBe('order_confirmation_ar');
      expect(t.body.template!.language.code).toBe('ar');
      expect(t.body.template!.components[0].parameters[0].text).toBe('Fatima');
    } finally {
      await db.execute(`UPDATE shop SET defaultLanguage = 'en' WHERE id = ?`, [
        shopA.shopId,
      ]);
    }
  });

  it('skips an invalid customer phone and records why', async () => {
    const order = await placeOrder(shopA);
    const jobId = await waitForJob(shopA, order.id);
    await db.execute(`UPDATE \`order\` SET customerPhone = '12' WHERE id = ?`, [
      order.id,
    ]);
    await worker.processJobById(jobId);
    expect(sent).toHaveLength(0);
    expect(await messageRow(order.id)).toMatchObject({
      status: 'skipped',
      reason: 'invalid_phone',
    });
  });

  it('a Meta error is mapped to a clear message, not retried, and the order is untouched', async () => {
    metaAnswer = {
      status: 404,
      body: {
        error: {
          message: '(#132001) Template name does not exist in the translation',
          code: 132001,
          fbtrace_id: 'TRACE1',
        },
      },
    };
    const order = await placeOrder(shopA);
    const jobId = await waitForJob(shopA, order.id);
    await worker.processJobById(jobId);
    expect(await messageRow(order.id)).toMatchObject({
      status: 'failed',
      reason: 'template_not_found',
    });
    expect((await messageRow(order.id)).message).toMatch(/APPROVED template/);
    const job = await db.query<({ status: string } & RowDataPacket)[]>(
      `SELECT status FROM job WHERE id = ?`,
      [jobId],
    );
    expect(job[0].status).toBe('completed');
    const o = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set(auth(shopA))
      .expect(200);
    expect(body<{ status: string }>(o).status).toBe('pending');

    const history = await request(app.getHttpServer())
      .get(`/orders/${order.id}/history`)
      .set(auth(shopA))
      .expect(200);
    const entry = body<{ status: string; detail?: string }[]>(history).find(
      (e) => e.status === 'whatsapp_confirmation_failed',
    );
    expect(entry?.detail).toMatch(/APPROVED template/);
  });

  it('with the toggle off no template is queued', async () => {
    await request(app.getHttpServer())
      .patch('/whatsapp-settings/order-confirmation')
      .set(auth(shopB))
      .send({ enabled: false })
      .expect(200);
    try {
      const order = await placeOrder(shopB);
      await new Promise((r) => setTimeout(r, 500));
      expect(await jobsFor(shopB, order.id)).toHaveLength(0);
      expect(sent.filter((c) => c.body.type === 'template')).toHaveLength(0);
    } finally {
      await request(app.getHttpServer())
        .patch('/whatsapp-settings/order-confirmation')
        .set(auth(shopB))
        .send({ enabled: true })
        .expect(200);
    }
  });

  it("shop A's credentials are never used for shop B, and a job cannot send another shop's order", async () => {
    const orderB = await placeOrder(shopB);
    await worker.processJobById(await waitForJob(shopB, orderB.id));
    const t = sent.filter((c) => c.body.type === 'template');
    expect(t).toHaveLength(1);
    expect(t[0].url).toContain(shopB.phoneNumberId);
    expect(t[0].auth).toBe(`Bearer ${shopB.accessToken}`);
    expect(JSON.stringify(sent)).not.toContain(shopA.accessToken);

    // A job carrying shop A's id but shop B's order finds nothing to send.
    sent = [];
    const orderB2 = await placeOrder(shopB);
    await waitForJob(shopB, orderB2.id);
    const confirmation = app.get(WhatsAppOrderConfirmationService);
    await confirmation.send(shopA.shopId, orderB2.id);
    expect(sent).toHaveLength(0);

    // Another shop cannot read this order's timeline.
    await request(app.getHttpServer())
      .get(`/orders/${orderB.id}/history`)
      .set(auth(shopA))
      .expect(404);
  });

  it('"Send test confirmation" sends the template to the typed number with a sample order', async () => {
    const res = await request(app.getHttpServer())
      .post('/whatsapp-settings/test-confirmation')
      .set(auth(shopA))
      .send({ phoneNumber: '+971 55 000 1111' })
      .expect(201);
    expect(body<{ templateName: string }>(res).templateName).toBe(
      'order_confirmation',
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].body.to).toBe('971550001111');
    expect(sent[0].body.template!.components[0].parameters[1].text).toBe(
      '#1001',
    );

    metaAnswer = {
      status: 403,
      body: {
        error: {
          message: 'API access blocked.',
          code: 200,
          fbtrace_id: 'TRACE2',
        },
      },
    };
    const bad = await request(app.getHttpServer())
      .post('/whatsapp-settings/test-confirmation')
      .set(auth(shopA))
      .send({ phoneNumber: '+971550001111' })
      .expect(400);
    expect(body<{ reason: string; message: string }>(bad)).toMatchObject({
      reason: 'api_access_blocked',
    });
    expect(body<{ message: string }>(bad).message).toMatch(
      /System users.*Account quality/s,
    );
  });

  it("GET order-confirmation shows the template to create with this shop's tracking URL", async () => {
    const res = await request(app.getHttpServer())
      .get('/whatsapp-settings/order-confirmation')
      .set(auth(shopA))
      .expect(200);
    const b = body<{
      enabled: boolean;
      customerNotificationsOn: boolean;
      template: { buttonUrl: string; category: string; body: string };
    }>(res);
    expect(b.enabled).toBe(true);
    expect(b.customerNotificationsOn).toBe(true);
    expect(b.template.category).toBe('Utility');
    expect(b.template.buttonUrl).toMatch(/\/orders\/\{\{1\}\}$/);
    expect(b.template.buttonUrl).toContain(shopA.slug);
    expect(b.template.body).toContain('Estimated delivery: {{3}}.');
  });
});
