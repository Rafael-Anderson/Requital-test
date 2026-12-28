import 'dotenv/config';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import Stripe from 'stripe';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AbandonedCartsService } from '../src/abandoned-carts/abandoned-carts.service';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { UnpaidOrdersService } from '../src/payments/unpaid-orders.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

// An online order that is not paid yet is not an order. Every payment company's website
// is a fake at the HTTP level (globalThis.fetch), so our own provider code runs for real.

jest.setTimeout(240000);

type Gateway = 'stripe' | 'nomod' | 'tabby' | 'tamara' | 'paypal';
const METHODS: Record<Gateway, string> = {
  stripe: 'card_online',
  nomod: 'card_online',
  tabby: 'tabby',
  tamara: 'tamara',
  paypal: 'paypal',
};
// Where the payment page can be closed by us.
const CLOSES: Gateway[] = ['stripe', 'nomod'];

interface Page {
  gateway: Gateway;
  id: string;
  // What the shopper has done on it.
  state: 'open' | 'done' | 'failed' | 'closed';
  collected: number;
  amount: string;
  currency: string;
  orderId: number;
  referenceId: string;
}
const pages = new Map<string, Page>();
const down = new Set<string>();
let seq = 0;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'request-id': 'req_test' },
  });

function open(p: Omit<Page, 'id' | 'state' | 'collected'>): Page {
  const page: Page = {
    ...p,
    id: `${p.gateway}_${process.pid}_${++seq}`,
    state: 'open',
    collected: 0,
  };
  pages.set(page.id, page);
  return page;
}

function fakeCompanies(url: string, init: RequestInit = {}): Response {
  const u = new URL(url);
  const method = init.method ?? 'GET';
  const body = typeof init.body === 'string' ? init.body : '';
  const parts = u.pathname.split('/').filter(Boolean);
  const page = parts.map((x) => pages.get(x)).find(Boolean);
  if (page && down.has(page.id)) throw new TypeError('fetch failed');

  if (u.host === 'api.stripe.com') {
    const shape = (p: Page) => ({
      id: p.id,
      object: 'checkout.session',
      url: `https://pay.test/${p.id}`,
      status: {
        open: 'open',
        done: 'complete',
        failed: 'expired',
        closed: 'expired',
      }[p.state],
      payment_status: p.state === 'done' ? 'paid' : 'unpaid',
      payment_intent: p.state === 'done' ? `pi_${p.id}` : null,
    });
    if (!page) {
      const f = new URLSearchParams(body);
      return json(
        shape(
          open({
            gateway: 'stripe',
            amount: f.get('line_items[0][price_data][unit_amount]')!,
            currency: 'AED',
            orderId: Number(f.get('metadata[orderId]')),
            referenceId: '',
          }),
        ),
      );
    }
    if (u.pathname.endsWith('/expire')) {
      if (page.state !== 'open')
        return json(
          { error: { type: 'invalid_request_error', message: 'not open' } },
          400,
        );
      page.state = 'closed';
    }
    return json(shape(page));
  }
  if (u.host.includes('nomod')) {
    const shape = (p: Page) => ({
      id: p.id,
      url: `https://pay.test/${p.id}`,
      status: {
        open: 'created',
        done: 'paid',
        failed: 'expired',
        closed: 'cancelled',
      }[p.state],
      amount: p.amount,
      currency: p.currency,
      reference_id: p.referenceId,
    });
    if (!page) {
      const b = JSON.parse(body) as Record<string, string>;
      return json(
        shape(
          open({
            gateway: 'nomod',
            amount: b.amount,
            currency: b.currency,
            orderId: 0,
            referenceId: b.reference_id,
          }),
        ),
      );
    }
    if (method === 'DELETE') {
      if (page.state !== 'open') return json({ message: 'no' }, 400);
      page.state = 'closed';
      return new Response(null, { status: 204 });
    }
    return json(shape(page));
  }
  if (u.host.includes('tabby')) {
    if (!page) {
      const b = JSON.parse(body) as {
        payment: {
          amount: string;
          currency: string;
          order: { reference_id: string };
        };
      };
      const p = open({
        gateway: 'tabby',
        amount: b.payment.amount,
        currency: b.payment.currency,
        orderId: Number(b.payment.order.reference_id),
        referenceId: '',
      });
      return json({
        id: `session-${p.id}`,
        payment: { id: p.id },
        configuration: {
          available_products: {
            installments: [{ web_url: `https://pay.test/${p.id}` }],
          },
        },
      });
    }
    if (u.pathname.endsWith('/captures')) page.collected = 1;
    return json({
      amount: page.amount,
      status: page.collected
        ? 'CLOSED'
        : {
            open: 'CREATED',
            done: 'AUTHORIZED',
            failed: 'REJECTED',
            closed: 'EXPIRED',
          }[page.state],
      captures: page.collected ? [{}] : [],
    });
  }
  if (u.host.includes('tamara')) {
    if (!page) {
      const b = JSON.parse(body) as {
        order_reference_id: string;
        total_amount: { amount: string; currency: string };
      };
      const p = open({
        gateway: 'tamara',
        ...b.total_amount,
        orderId: Number(b.order_reference_id),
        referenceId: '',
      });
      return json({
        order_id: p.id,
        checkout_id: `co-${p.id}`,
        checkout_url: `https://pay.test/${p.id}`,
      });
    }
    if (u.pathname.endsWith('/authorise')) page.collected += 1;
    return json({
      status: page.collected
        ? 'authorised'
        : {
            open: 'new',
            done: 'approved',
            failed: 'declined',
            closed: 'expired',
          }[page.state],
    });
  }
  if (u.host.includes('paypal')) {
    if (u.pathname.includes('oauth2'))
      return json({ access_token: 't', expires_in: 3600 });
    if (u.pathname.includes('verify-webhook'))
      return json({ verification_status: 'SUCCESS' });
    if (!page) {
      const b = JSON.parse(body) as {
        purchase_units: {
          custom_id: string;
          amount: { value: string; currency_code: string };
        }[];
      };
      const p = open({
        gateway: 'paypal',
        amount: b.purchase_units[0].amount.value,
        currency: b.purchase_units[0].amount.currency_code,
        orderId: Number(b.purchase_units[0].custom_id),
        referenceId: '',
      });
      return json({
        id: p.id,
        links: [{ rel: 'approve', href: `https://pay.test/${p.id}` }],
      });
    }
    if (u.pathname.endsWith('/capture')) page.collected += 1;
    if (page.state === 'failed' || page.state === 'closed')
      return json({}, 404);
    return json({
      status: page.collected
        ? 'COMPLETED'
        : page.state === 'done'
          ? 'APPROVED'
          : 'CREATED',
      purchase_units: [
        {
          payments: {
            captures: page.collected
              ? [{ id: `cap_${page.id}`, status: 'COMPLETED' }]
              : [],
          },
        },
      ],
    });
  }
  throw new Error(`unexpected call to ${u.host}`);
}

interface Placed {
  order: { id: number; trackingToken: string; total: string };
  checkoutUrl: string | null;
}
interface Shop {
  slug: string;
  token: string;
  shopId: number;
  outletId: number;
  productId: number;
  nomodPath: string;
}

describe('Unpaid online orders (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let unpaid: UnpaidOrdersService;
  let carts: AbandonedCartsService;
  let shop: Shop;
  const runId = Date.now();
  const nativeFetch = globalThis.fetch;
  const nomodSecret = `whsec_${randomBytes(24).toString('base64')}`;
  const env: Record<string, string> = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_stripe_fake',
    TABBY_SECRET_KEY: 'sk',
    TABBY_PUBLIC_KEY: 'pk',
    TABBY_WEBHOOK_SECRET: 'tabby-secret',
    TAMARA_TOKEN: 't',
    TAMARA_NOTIFICATION_TOKEN: 'tamara-secret',
    PAYPAL_CLIENT_ID: `c-${runId}`,
    PAYPAL_CLIENT_SECRET: 's',
    PAYPAL_WEBHOOK_ID: 'w',
  };
  const before: Record<string, string | undefined> = {};

  const http = () => app.getHttpServer();
  const auth = () => ({ Authorization: `Bearer ${shop.token}` });
  const one = async (sql: string, params: unknown[]) =>
    (await db.query<RowDataPacket[]>(sql, params as never))[0];

  beforeAll(async () => {
    for (const [k, v] of Object.entries(env)) {
      before[k] = process.env[k];
      process.env[k] = v;
    }
    globalThis.fetch = ((url: string | URL, init?: RequestInit) => {
      try {
        return Promise.resolve(fakeCompanies(String(url), init));
      } catch (e) {
        return Promise.reject(e as Error);
      }
    }) as typeof fetch;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    unpaid = app.get(UnpaidOrdersService);
    carts = app.get(AbandonedCartsService);
    shop = await setupShop();
  });

  afterAll(async () => {
    globalThis.fetch = nativeFetch;
    for (const k of Object.keys(env))
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    // Leave nothing for another suite's unscoped sweep to pick up.
    await db.execute(
      `UPDATE \`order\` SET paymentSessionId = NULL WHERE shopId = ?`,
      [shop.shopId],
    );
    await db.execute(`DELETE FROM unpaidorder WHERE shopId = ?`, [shop.shopId]);
    await app.close();
  });

  async function setupShop(): Promise<Shop> {
    const slug = `unp-${runId}`;
    const signup = await request(http())
      .post('/auth/signup')
      .send({
        name: 'Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: 'Unpaid Shop',
        subdomain: slug,
      })
      .expect(201);
    const { accessToken: token, devVerificationLink } = signup.body as {
      accessToken: string;
      devVerificationLink?: string;
    };
    await verifySignupEmail(http(), devVerificationLink);
    const h = { Authorization: `Bearer ${token}` };
    const outletId = (
      (await request(http()).get('/outlets').set(h)).body as { id: number }[]
    )[0].id;
    await request(http())
      .patch(`/outlets/${outletId}`)
      .set(h)
      .send({ active: true, pickupEnabled: true })
      .expect(200);
    await db.execute(`UPDATE outlet SET phone = '0501112222' WHERE id = ?`, [
      outletId,
    ]);
    await request(http())
      .patch('/shop')
      .set(h)
      .send({ pickupPaymentCashOnPickup: true, pickupPaymentCardOnline: true })
      .expect(200);
    const collection = await request(http())
      .post('/collections')
      .set(h)
      .send({ name: 'All' })
      .expect(201);
    const product = await request(http())
      .post('/products')
      .set(h)
      .send({
        name: 'Rose',
        price: 50,
        thumbnail: 'https://example.com/r.jpg',
        sku: `UNP-${runId}`,
        collectionIds: [(collection.body as { id: number }).id],
        trackInventory: true,
      })
      .expect(201);
    const productId = (product.body as { id: number }).id;
    await request(http())
      .patch('/products/stock/bulk-adjust')
      .set(h)
      .send({ outletId, adjustments: [{ productId, delta: 500 }] })
      .expect(200);
    await db.execute(
      `UPDATE ingredient SET trackInventory = 1 WHERE shadowProductId = ?`,
      [productId],
    );
    await request(http())
      .patch('/shop')
      .set(h)
      .send({ published: true })
      .expect(200);
    // One card company at a time; the test switches between the two below.
    await request(http())
      .patch('/payment-settings/stripe')
      .set(h)
      .send({ enabled: false })
      .expect(200);
    const nomod = await request(http())
      .patch('/payment-settings/nomod')
      .set(h)
      .send({
        enabled: true,
        credentials: { apiKey: `key${runId}`, webhookSecret: nomodSecret },
      })
      .expect(200);
    const shopId = (
      await db.query<RowDataPacket[]>(
        `SELECT id FROM shop WHERE subdomain = ?`,
        [slug],
      )
    )[0].id as number;
    for (const p of ['stripe', 'tabby', 'tamara', 'paypal'])
      await db.execute(
        `INSERT INTO shoppaymentprovider (shopId, provider, enabled) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE enabled = 1`,
        [shopId, p],
      );
    return {
      slug,
      token,
      shopId,
      outletId,
      productId,
      nomodPath: (
        nomod.body as { provider: string; webhookPath: string }[]
      ).find((r) => r.provider === 'nomod')!.webhookPath,
    };
  }

  // card_online goes to one of two companies.
  const use = (g: Gateway) =>
    db.execute(`UPDATE shop SET paymentGateway = ? WHERE id = ?`, [
      g === 'nomod' ? 'nomod' : 'stripe',
      shop.shopId,
    ]);

  let person = 0;
  const someone = () => {
    person += 1;
    const n = String(runId).slice(-4) + String(person).padStart(3, '0');
    return { customerPhone: `050${n}`, customerEmail: `p${n}@example.com` };
  };

  async function place(
    paymentMethod: string,
    who: { customerPhone: string; customerEmail?: string },
    extra: Record<string, unknown> = {},
    status = 201,
  ): Promise<Placed> {
    const res = await request(http())
      .post(`/public/${shop.slug}/orders`)
      .set('X-Forwarded-For', `10.1.${person % 250}.${seq % 250}`)
      .send({
        outletId: shop.outletId,
        orderType: 'pickup',
        paymentMethod,
        customerName: 'Sara',
        customerAddress: 'Pickup',
        items: [{ productId: shop.productId, quantity: 2 }],
        ...who,
        ...extra,
      });
    if (res.status !== status)
      throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
    return res.body as Placed;
  }

  const row = (id: number) => one(`SELECT * FROM \`order\` WHERE id = ?`, [id]);
  const pageOf = async (id: number) =>
    pages.get((await row(id)).paymentSessionId as string)!;
  const stock = async () =>
    Number(
      (
        await one(
          `SELECT st.stockQuantity q FROM outletingredientstock st JOIN ingredient i ON i.id = st.ingredientId
            WHERE i.shadowProductId = ? AND st.outletId = ?`,
          [shop.productId, shop.outletId],
        )
      ).q,
    );
  const ledger = async () =>
    Number(
      (
        await one(
          `SELECT SUM(m.delta) q FROM stockmovement m JOIN ingredient i ON i.id = m.ingredientId
            WHERE i.shadowProductId = ? AND m.outletId = ?`,
          [shop.productId, shop.outletId],
        )
      ).q,
    );
  // The half hour is over.
  const runOut = async (id: number) => {
    await db.execute(
      `UPDATE unpaidorder SET holdUntil = NOW(3) - INTERVAL 1 SECOND, lastCheckedAt = NULL WHERE orderId = ?`,
      [id],
    );
    await unpaid.sweep(shop.shopId);
  };
  const cartOf = async (phone: string) => {
    const res = await request(http())
      .get('/abandoned-carts')
      .set(auth())
      .expect(200);
    return (
      res.body as {
        id: number;
        customerPhone: string;
        items: { name: string; quantity: number }[];
        recoveredOrderId: number | null;
        unpaid: { method: string; total: string; open: boolean } | null;
      }[]
    ).find((c) => c.customerPhone === phone);
  };
  const jobs = async (orderId: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT type, idempotencyKey FROM job WHERE shopId = ? AND idempotencyKey LIKE ?
            AND idempotencyKey NOT LIKE 'staff-%'`,
        [shop.shopId, `%${orderId}%`],
      )
    ).map((j) => String(j.idempotencyKey));

  // Nothing a person in the shop can open knows this order.
  async function hidden(id: number) {
    const list = await request(http())
      .get('/orders?pageSize=100')
      .set(auth())
      .expect(200);
    expect(
      (list.body as { data: { id: number }[] }).data.map((o) => o.id),
    ).not.toContain(id);
    await request(http()).get(`/orders/${id}`).set(auth()).expect(404);
    await request(http())
      .patch(`/orders/${id}/status`)
      .set(auth())
      .send({ status: 'confirmed' })
      .expect(404);
    const n = (await row(id)).shopOrderNumber as number;
    const found = await request(http())
      .get(`/search?q=${n}`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(found.body)).not.toContain(`"shopOrderNumber":${n},`);
    expect(await jobs(id)).toEqual([]);
    expect((await row(id)).placedNotifiedAt).toBeNull();
  }

  async function shown(id: number) {
    const res = await request(http())
      .get(`/orders/${id}`)
      .set(auth())
      .expect(200);
    expect(res.body).toMatchObject({ paymentStatus: 'paid' });
    const o = await row(id);
    expect(o.awaitingPayment).toBe(false);
    expect(o.placedNotifiedAt).not.toBeNull();
    const paid = await db.query<RowDataPacket[]>(
      `SELECT id FROM paymenttransaction WHERE orderId = ? AND status = 'paid'`,
      [id],
    );
    expect(paid).toHaveLength(1);
  }

  const lookup = (token: string) =>
    request(http())
      .get(`/public/orders/lookup?token=${token}&shop=${shop.slug}`)
      .expect(200);

  // The payment company's own message, signed the way each of them signs.
  async function tell(
    page: Page,
    orderId: number,
    kind: 'paid' | 'failed' = 'paid',
  ) {
    const hmac = (raw: string, secret: string) =>
      createHmac('sha256', secret).update(raw).digest('hex');
    let path: string;
    let raw: string;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const id = `evt_${page.id}_${kind}`;
    if (page.gateway === 'stripe') {
      path = '/payments/webhook/stripe';
      raw = JSON.stringify({
        id,
        object: 'event',
        type:
          kind === 'paid'
            ? 'checkout.session.completed'
            : 'checkout.session.expired',
        data: {
          object: {
            id: page.id,
            payment_status: kind === 'paid' ? 'paid' : 'unpaid',
            payment_intent: `pi_${page.id}`,
            metadata: { orderId: String(orderId) },
          },
        },
      });
      headers['stripe-signature'] = Stripe.webhooks.generateTestHeaderString({
        payload: raw,
        secret: env.STRIPE_WEBHOOK_SECRET,
      });
    } else if (page.gateway === 'nomod') {
      path = shop.nomodPath;
      raw = JSON.stringify({
        type: kind === 'paid' ? 'charge.completed' : 'charge.failed',
        eventId: id,
        objectId: `chg_${page.id}`,
        data: {
          total: page.amount,
          currency: 'AED',
          status: kind === 'paid' ? 'paid' : 'failed',
          referenceId: page.referenceId,
        },
      });
      const msg = `msg_${randomUUID()}`;
      const ts = String(Math.floor(Date.now() / 1000));
      headers['svix-id'] = msg;
      headers['svix-timestamp'] = ts;
      headers['svix-signature'] = `v1,${createHmac(
        'sha256',
        Buffer.from(nomodSecret.slice(6), 'base64'),
      )
        .update(`${msg}.${ts}.${raw}`)
        .digest('base64')}`;
    } else if (page.gateway === 'tabby') {
      path = '/payments/webhook/tabby';
      raw = JSON.stringify({
        id,
        event: kind === 'paid' ? 'payment.approved' : 'payment.rejected',
        payment: { id: page.id, order: { reference_id: String(orderId) } },
      });
      headers['x-tabby-signature'] = hmac(raw, env.TABBY_WEBHOOK_SECRET);
    } else if (page.gateway === 'tamara') {
      path = '/payments/webhook/tamara';
      raw = JSON.stringify({
        order_id: page.id,
        order_reference_id: String(orderId),
        event_type: kind === 'paid' ? 'order_approved' : 'order_declined',
      });
      headers['x-tamara-signature'] = hmac(raw, env.TAMARA_NOTIFICATION_TOKEN);
    } else {
      path = '/payments/webhook/paypal';
      raw = JSON.stringify({
        id,
        event_type:
          kind === 'paid'
            ? 'PAYMENT.CAPTURE.COMPLETED'
            : 'PAYMENT.CAPTURE.DENIED',
        resource: { id: `cap_${page.id}`, custom_id: String(orderId) },
      });
    }
    const res = await request(http()).post(path).set(headers).send(raw);
    expect(res.status).toBeLessThan(300);
  }

  describe.each(Object.keys(METHODS) as Gateway[])('%s', (g) => {
    const method = METHODS[g];
    beforeAll(() => use(g));

    it('paid: hidden until then, an ordinary new order from then on, once', async () => {
      const who = someone();
      const held = (await stock()) - 2;
      const { order, checkoutUrl } = await place(method, who);
      expect(checkoutUrl).toContain('https://pay.test/');
      expect(await stock()).toBe(held);
      await hidden(order.id);
      expect(await cartOf(who.customerPhone)).toMatchObject({
        recoveredOrderId: null,
        items: [{ name: 'Rose', quantity: 2 }],
        unpaid: { method, open: true },
      });
      // Coming back from the payment page proves nothing.
      expect((await lookup(order.trackingToken)).body).toMatchObject({
        paymentStatus: 'unpaid',
        awaitingPayment: true,
      });

      const page = await pageOf(order.id);
      page.state = 'done';
      await db.execute(
        `UPDATE unpaidorder SET lastCheckedAt = NULL WHERE orderId = ?`,
        [order.id],
      );
      // The return page asks, the message comes, and comes again.
      expect((await lookup(order.trackingToken)).body).toMatchObject({
        paymentStatus: 'paid',
      });
      const first = await jobs(order.id);
      expect(first.length).toBeGreaterThan(0);
      await tell(page, order.id);
      await tell(page, order.id);
      await shown(order.id);
      expect(await jobs(order.id)).toEqual(first);
      expect((await row(order.id)).status).toBe('confirmed');
      expect(await stock()).toBe(held);
      expect((await cartOf(who.customerPhone))?.recoveredOrderId).toBe(
        order.id,
      );
      const list = await request(http())
        .get('/orders?acceptable=true&status=pending')
        .set(auth())
        .expect(200);
      expect(
        (list.body as { justPaid: { id: number }[] }).justPaid.map((o) => o.id),
      ).toContain(order.id);
    });

    it('two confirmations at the same moment make one order', async () => {
      const { order } = await place(method, someone());
      const page = await pageOf(order.id);
      page.state = 'done';
      if (g === 'paypal') page.collected = 1;
      await Promise.all([
        tell(page, order.id),
        tell(page, order.id),
        unpaid.confirm(order.id),
      ]);
      await shown(order.id);
    });

    it('closed: held for half an hour, then given back, and it stays an abandoned cart', async () => {
      const who = someone();
      const start = await stock();
      const { order } = await place(method, who);
      const page = await pageOf(order.id);
      await unpaid.sweep(shop.shopId);
      expect(await stock()).toBe(start - 2);
      await runOut(order.id);
      expect(await stock()).toBe(start);
      expect((await row(order.id)).status).toBe('cancelled');
      expect(page.state).toBe(CLOSES.includes(g) ? 'closed' : 'open');
      await hidden(order.id);
      expect(await cartOf(who.customerPhone)).toMatchObject({
        recoveredOrderId: null,
        unpaid: { method, open: false },
      });
      expect((await lookup(order.trackingToken)).body).toMatchObject({
        awaitingPayment: true,
        status: 'cancelled',
      });
    });

    it('failed: nothing is announced and everything is given back', async () => {
      const start = await stock();
      const { order } = await place(method, someone());
      const page = await pageOf(order.id);
      page.state = 'failed';
      await tell(page, order.id, 'failed');
      await runOut(order.id);
      expect(await stock()).toBe(start);
      await hidden(order.id);
    });

    it('back button and a second try: one stock hold, one payable page', async () => {
      const who = someone();
      const start = await stock();
      const first = await place(method, who);
      const old = await pageOf(first.order.id);
      const second = await place(method, who, {
        previousAttempt: first.order.trackingToken,
      });
      expect(second.order.id).not.toBe(first.order.id);
      expect(await stock()).toBe(start - 2);
      expect((await row(first.order.id)).status).toBe('cancelled');
      const page = await pageOf(second.order.id);
      page.state = 'done';
      if (g === 'paypal') page.collected = 1;
      await tell(page, second.order.id);
      await shown(second.order.id);
      expect(await stock()).toBe(start - 2);
      // An approval left on the old PayPal page is never collected.
      if (g === 'paypal') {
        old.state = 'done';
        await db.execute(
          `UPDATE unpaidorder SET lastCheckedAt = NOW(3) - INTERVAL 1 HOUR WHERE orderId = ?`,
          [first.order.id],
        );
        await unpaid.sweep(shop.shopId);
        expect(old.collected).toBe(0);
      }
    });

    it('a second tab after paying gets the paid order, not another payment page', async () => {
      const who = someone();
      const first = await place(method, who);
      (await pageOf(first.order.id)).state = 'done';
      const again = await place(method, who, {
        previousAttempt: first.order.trackingToken,
      });
      expect(again).toMatchObject({
        checkoutUrl: null,
        order: { id: first.order.id },
      });
      await shown(first.order.id);
    });

    it('paid late: the order comes back, the shop is alerted, the stock is right', async () => {
      const who = someone();
      const start = await stock();
      const { order } = await place(method, who);
      const page = await pageOf(order.id);
      await runOut(order.id);
      page.state = 'done';
      if (g === 'paypal') page.collected = 1;
      await tell(page, order.id);
      await tell(page, order.id);
      await shown(order.id);
      const o = await row(order.id);
      // It waits for a person instead of being accepted by itself.
      expect(o.status).toBe('pending');
      expect(await stock()).toBe(start - 2);
      expect(
        (await jobs(order.id)).some((k) => k.includes('after-release')),
      ).toBe(true);
      expect((await cartOf(who.customerPhone))?.recoveredOrderId).toBe(
        order.id,
      );
    });

    it('no answer from the payment company: nothing is given away', async () => {
      const start = await stock();
      const { order } = await place(method, someone());
      const page = await pageOf(order.id);
      down.add(page.id);
      await runOut(order.id);
      expect((await row(order.id)).status).toBe('pending');
      expect(await stock()).toBe(start - 2);
      down.delete(page.id);
      await runOut(order.id);
      expect(await stock()).toBe(start);
    });

    it('cash after closing the payment page: one order, the cart is done', async () => {
      const who = someone();
      const start = await stock();
      const first = await place(method, who);
      const cash = await place('cash_on_pickup', who, {
        previousAttempt: first.order.trackingToken,
      });
      expect(cash.checkoutUrl ?? null).toBeNull();
      expect(await stock()).toBe(start - 2);
      const list = await request(http())
        .get('/orders?pageSize=100')
        .set(auth())
        .expect(200);
      const ids = (list.body as { data: { id: number }[] }).data.map(
        (o) => o.id,
      );
      expect(ids).toContain(cash.order.id);
      expect(ids).not.toContain(first.order.id);
      expect((await cartOf(who.customerPhone))?.recoveredOrderId).toBe(
        cash.order.id,
      );
    });
  });

  describe('what else is held', () => {
    beforeAll(() => use('stripe'));

    it('discount use, gift card and store credit come back with the stock', async () => {
      const who = someone();
      const code = `ONE${person}`;
      await request(http())
        .post('/shop/discounts')
        .set(auth())
        .send({ code, type: 'PERCENTAGE', value: 10, usageLimit: 1 })
        .expect(201);
      await db.execute(
        `INSERT INTO giftcard (shopId, code, initialValue, remainingBalance, currency, updatedAt) VALUES (?, ?, 20, 20, 'AED', NOW(3))`,
        [shop.shopId, `GC${runId}`],
      );
      const { order } = await place('card_online', who, {
        discountCode: code,
        giftCardCode: `GC${runId}`,
      });
      const used = () =>
        one(`SELECT COUNT(*) n FROM discountredemption WHERE orderId = ?`, [
          order.id,
        ]);
      const card = () =>
        one(
          `SELECT remainingBalance balance FROM giftcard WHERE shopId = ? AND code = ?`,
          [shop.shopId, `GC${runId}`],
        );
      expect(Number((await used()).n)).toBe(1);
      expect(Number((await card()).balance)).toBe(0);
      const page = await pageOf(order.id);
      await runOut(order.id);
      expect(Number((await used()).n)).toBe(0);
      expect(Number((await card()).balance)).toBe(20);
      page.state = 'done';
      await tell(page, order.id);
      expect(Number((await used()).n)).toBe(1);
      expect(Number((await card()).balance)).toBe(0);
      expect((await row(order.id)).paymentStatus).toBe('paid');
    });

    it('counts, sales and reports are the same before and after an unpaid checkout', async () => {
      const read = async () => {
        const all: Record<string, unknown> = {};
        for (const path of [
          '/dashboard/summary',
          '/reports/general/summary',
          '/reports/general/orders',
          '/reports/product-sales',
          '/customers',
        ]) {
          const res = await request(http()).get(path).set(auth());
          expect([path, res.status]).toEqual([path, 200]);
          all[path] = res.body;
        }
        return JSON.stringify(all);
      };
      // The customer record itself exists from the checkout on.
      const who = someone();
      await place('cash_on_pickup', who);
      const was = await read();
      const { order } = await place('card_online', who);
      expect(await read()).toBe(was);
      await runOut(order.id);
      expect(await read()).toBe(was);
    });

    it('the stock history always adds up', async () => {
      expect(await ledger()).toBe(await stock());
    });
  });

  describe('the reminder', () => {
    beforeAll(async () => {
      await use('stripe');
      await request(http())
        .patch('/shop')
        .set(auth())
        .send({ notifyAbandonedCart: true })
        .expect(200);
    });
    const send = () =>
      carts.sendDueForShop(shop.shopId, 'Unpaid Shop', shop.slug, 60);
    const waited = (phone: string) =>
      db.execute(
        `UPDATE abandonedcart SET capturedAt = NOW(3) - INTERVAL 3 HOUR, unpaidAt = NOW(3) - INTERVAL 2 HOUR WHERE shopId = ? AND customerPhone = ?`,
        [shop.shopId, phone],
      );
    const mails = async (email: string) =>
      (
        await db.query<RowDataPacket[]>(
          `SELECT payload FROM job WHERE shopId = ? AND type = 'send_email' AND payload->>'$.to' = ? AND idempotencyKey LIKE 'abandoned-cart%'`,
          [shop.shopId, email],
        )
      ).map((j) => (j.payload as { bodyText: string }).bodyText);

    it('one, with a link that brings back the cart and the details', async () => {
      const who = someone();
      const { order } = await place('card_online', who);
      await waited(who.customerPhone);
      await send();
      // The payment page can still be open.
      expect(await mails(who.customerEmail)).toHaveLength(0);
      await runOut(order.id);
      await send();
      await send();
      const sent = await mails(who.customerEmail);
      expect(sent).toHaveLength(1);
      const token = /recover\?token=([^\s"&]+)/.exec(sent[0])![1];
      const back = await request(http())
        .get(`/public/abandoned-carts/recover?token=${token}`)
        .expect(200);
      expect(back.body).toMatchObject({
        cartItems: [{ productId: shop.productId, quantity: 2 }],
        details: { customerName: 'Sara', ...who },
      });
    });

    it('never to somebody who paid meanwhile on another device, another way', async () => {
      const who = someone();
      const { order } = await place('card_online', who);
      await runOut(order.id);
      // Same person: the number written differently, no email.
      await place('cash_on_pickup', {
        customerPhone: `+971${who.customerPhone.slice(1)}`,
      });
      await waited(who.customerPhone);
      await send();
      expect(await mails(who.customerEmail)).toHaveLength(0);
    });

    it('never to somebody whose payment nobody told us about yet', async () => {
      const who = someone();
      const { order } = await place('tabby', who);
      await runOut(order.id);
      (await pageOf(order.id)).state = 'done';
      await waited(who.customerPhone);
      await db.execute(
        `UPDATE unpaidorder SET lastCheckedAt = NULL WHERE orderId = ?`,
        [order.id],
      );
      await send();
      expect(await mails(who.customerEmail)).toHaveLength(0);
      await shown(order.id);
    });

    it('no email: staff get a WhatsApp message to send themselves', async () => {
      const { customerPhone } = someone();
      const { order } = await place('card_online', { customerPhone });
      const cart = (await cartOf(customerPhone))!;
      const ask = () =>
        request(http())
          .post(`/abandoned-carts/${cart.id}/whatsapp`)
          .set(auth());
      await ask().expect(409);
      await runOut(order.id);
      const res = await ask().expect(201);
      expect(res.body).toMatchObject({
        phone: `+971${customerPhone.slice(1)}`,
      });
      expect((res.body as { message: string }).message).toContain(
        '/cart/recover?token=',
      );
      await waited(customerPhone);
      await send();
      await place('cash_on_pickup', { customerPhone });
      await ask().expect(409);
    });

    it("another shop's cart is not found", async () => {
      const other = await one(
        `SELECT id FROM abandonedcart WHERE shopId <> ? LIMIT 1`,
        [shop.shopId],
      );
      if (!other) return;
      await request(http())
        .post(`/abandoned-carts/${other.id as number}/whatsapp`)
        .set(auth())
        .expect(404);
    });
  });
});
