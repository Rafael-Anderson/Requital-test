import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import * as bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { BillingCheckService } from '../src/billing/billing-check.service';
import { BillingSweepService } from '../src/billing/billing-sweep.service';
import { DatabaseService } from '../src/database/database.service';
import { FeaturesService } from '../src/features/features.service';
import { takeBillingTurn } from './helpers/billing-lock';
import {
  FakeBillingStripe,
  type FakeEvent,
} from './helpers/fake-billing-stripe';
import { createStaffToken } from './helpers/staff-login';
import { verifySignupEmail } from './helpers/verify-signup-email';

// The whole life of a merchant's subscription against a pretend Stripe that keeps real
// time (test/helpers/fake-billing-stripe.ts). Only Date is faked, and both sides use it.

const SECRET = 'whsec_billing_life';
const LIVE = 'sk_live_pretend_billing';
const TEST = 'sk_test_pretend_billing';
const DAY = 86_400_000;

interface Shop {
  id: number;
  slug: string;
  email: string;
  token: string;
}
interface Overview {
  kind: string;
  status: string;
  testMode: boolean;
  canManage: boolean;
  plan: { id: number; name: string } | null;
  nextPayment: { date: string; total: number; currency: string } | null;
  pending: { plan: string; date: string } | null;
  endsAt: string | null;
  offlineAt: string | null;
  canPay: boolean;
  usage: { used: number; guide: number | null; percent: number | null };
  plans: {
    id: number;
    name: string;
    prices: {
      id: number;
      interval: string;
      subtotal: number;
      tax: number;
      total: number;
      currency: string;
    }[];
  }[];
  invoices: { id: number; paid: boolean; total: number; currency: string }[];
}
const body = <T>(res: Response) => res.body as T;
type Row = Record<string, any> | undefined;

describe('Billing: the life of a subscription (e2e)', () => {
  const runId = Date.now();
  const fake = new FakeBillingStripe();
  let app: INestApplication<App>;
  let db: DatabaseService;
  let sweep: BillingSweepService;
  let endTurn: () => Promise<void>;
  let platform: { cookie: string; csrf: string };
  let small: { id: number; month: number; year: number };
  let big: { id: number; month: number; year: number };

  const http = () => request(app.getHttpServer());
  const as = (s: { token: string }) => ({
    get: (p: string) => http().get(p).set('Authorization', `Bearer ${s.token}`),
    post: (p: string, b: object = {}) =>
      http().post(p).set('Authorization', `Bearer ${s.token}`).send(b),
    put: (p: string, b: object = {}) =>
      http().put(p).set('Authorization', `Bearer ${s.token}`).send(b),
    patch: (p: string, b: object = {}) =>
      http().patch(p).set('Authorization', `Bearer ${s.token}`).send(b),
  });
  const staff = {
    get: (p: string) => http().get(p).set('Cookie', platform.cookie),
    send: (m: 'post' | 'put' | 'patch' | 'delete', p: string, b: object = {}) =>
      http()
        [m](p)
        .set('Cookie', platform.cookie)
        .set('X-CSRF-Token', platform.csrf)
        .send(b),
  };

  const row = async (id: number): Promise<Row> =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT * FROM shopsubscription WHERE shopId = ?`,
        [id],
      )
    )[0];
  const shopRow = async (id: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT suspendedAt, suspensionReason FROM shop WHERE id = ?`,
        [id],
      )
    )[0];
  const mails = async (id: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT idempotencyKey FROM job WHERE shopId = ? AND idempotencyKey LIKE 'billing:notice:%' ORDER BY id`,
        [id],
      )
    ).map((r) => (r.idempotencyKey as string).split(':')[4]);

  async function login(s: Shop) {
    const res = await http()
      .post('/auth/login')
      .send({ email: s.email, password: 'password123' })
      .expect(201);
    s.token = body<{ accessToken: string }>(res).accessToken;
  }

  let n = 0;
  async function signup(country = 'AE', currency = 'AED'): Promise<Shop> {
    n += 1;
    const s: Shop = {
      id: 0,
      slug: `life-${n}-${runId}`,
      email: `billing-life-${n}-${runId}@test.com`,
      token: '',
    };
    const res = await http()
      .post('/auth/signup')
      .send({
        name: 'Owner',
        email: s.email,
        password: 'password123',
        shopName: `Life ${n}`,
        subdomain: s.slug,
      })
      .expect(201);
    const b = body<{ accessToken: string; devVerificationLink?: string }>(res);
    s.token = b.accessToken;
    await verifySignupEmail(app.getHttpServer(), b.devVerificationLink);
    s.id = body<{ shopId: number }>(
      await as(s).get('/auth/me').expect(200),
    ).shopId;
    await db.execute(
      `UPDATE shop SET countryCode = ?, currency = ?, published = 1 WHERE id = ?`,
      [country, currency, s.id],
    );
    return s;
  }

  // An existing shop, as they all are today.
  async function legacyShop(withRow = true): Promise<Shop> {
    const s = await signup();
    await db.execute(`DELETE FROM shopsubscription WHERE shopId = ?`, [s.id]);
    await db.execute(`DELETE FROM subscriptionevent WHERE shopId = ?`, [s.id]);
    if (withRow)
      await db.execute(
        `INSERT INTO shopsubscription (shopId, planId, status, source) SELECT ?, id, 'active', 'legacy' FROM plan WHERE code = 'legacy_free'`,
        [s.id],
      );
    return s;
  }

  const details = (over: object = {}) => ({
    legalName: 'Rose LLC',
    email: `bills-${runId}@test.com`,
    countryCode: 'AE',
    city: 'Dubai',
    address: 'Street 1',
    ...over,
  });

  const post = (event: FakeEvent, header?: string) => {
    const signed = fake.sign(event, SECRET);
    return http()
      .post('/billing/webhook')
      .set('content-type', 'application/json')
      .set('stripe-signature', header ?? signed.header)
      .send(signed.payload);
  };
  // Hands over every message Stripe has waiting.
  async function deliver() {
    for (const e of fake.events.splice(0)) await post(e).expect(200);
  }
  async function jump(days: number) {
    jest.setSystemTime(Date.now() + days * DAY + 60_000);
    await platformLogin();
  }
  async function later(days: number) {
    await jump(days);
    fake.settle();
    await deliver();
  }
  const overview = async (s: Shop) =>
    body<Overview>(await as(s).get('/billing').expect(200));

  async function pay(s: Shop, price: number, extra: object = {}) {
    await as(s).put('/billing/details', details()).expect(200);
    const res = await as(s)
      .post('/billing/checkout', { planPriceId: price, ...extra })
      .expect(201);
    const session = body<{ url: string }>(res).url.split('/').pop()!;
    const sub = fake.completeCheckout(session)!;
    return { session, sub };
  }
  async function paying(
    price = small.month,
  ): Promise<Shop & { sub: Record<string, any>; customer: string }> {
    const s = await signup();
    const { sub } = await pay(s, price);
    await deliver();
    expect(await row(s.id)).toMatchObject({
      source: 'stripe',
      status: 'active',
    });
    return { ...s, sub, customer: sub.customer as string };
  }

  async function makePlan(
    name: string,
    month: number,
    year: number,
    guide: number,
  ) {
    const of = (res: Response) =>
      body<{
        plans: {
          id: number;
          name: string;
          prices: { id: number; interval: string; currency: string }[];
        }[];
      }>(res).plans.find((p) => p.name === name)!;
    let plan = of(
      await staff
        .send('post', '/platform-admin/billing/plans', { name })
        .expect(201),
    );
    for (const p of [
      { currency: 'AED', interval: 'month', amount: month },
      { currency: 'AED', interval: 'year', amount: year },
      { currency: 'KWD', interval: 'month', amount: 9.75 },
    ])
      plan = of(
        await staff
          .send('post', `/platform-admin/billing/plans/${plan.id}/prices`, p)
          .expect(201),
      );
    await staff
      .send('patch', `/platform-admin/billing/plans/${plan.id}`, {
        onSale: true,
        orderGuide: guide,
      })
      .expect(200);
    const price = (i: string) =>
      plan.prices.find((p) => p.currency === 'AED' && p.interval === i)!.id;
    return { id: plan.id, month: price('month'), year: price('year') };
  }

  const platformEmail = `billing-life-platform-${runId}@test.com`;
  async function platformLogin() {
    const res = await http()
      .post('/platform-auth/login')
      .send({ email: platformEmail, password: 'platform-password-123' })
      .expect(201);
    const pairs = (res.get('Set-Cookie') ?? []).map((l) => l.split(';')[0]);
    platform = {
      cookie: pairs.join('; '),
      csrf: pairs
        .find((p) => p.startsWith('req-platform-csrf='))!
        .slice('req-platform-csrf='.length),
    };
  }

  const setSwitch = (enabled: boolean) =>
    staff.send('put', '/platform-admin/billing/switch', { enabled });

  beforeAll(async () => {
    endTurn = await takeBillingTurn();
    await fake.start();
    process.env.BILLING_FAKE_STRIPE_URL = fake.url;
    process.env.BILLING_STRIPE_SECRET_KEY = LIVE;
    process.env.BILLING_STRIPE_WEBHOOK_SECRET = SECRET;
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
    sweep = app.get(BillingSweepService);
    jest.useFakeTimers({
      now: Date.now(),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    await db.execute(
      `DELETE FROM platformswitch WHERE name = 'merchant_billing'`,
    );

    await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, 'Billing')`,
      [platformEmail, await bcrypt.hash('platform-password-123', 10)],
    );
    await platformLogin();
    // Ids of an earlier pretend Stripe mean nothing to this one.
    await db.execute(`DELETE FROM billingstripeobject`);
    await db.execute(`DELETE FROM billingcustomer`);
    // Plans of an earlier run would only make the answers longer.
    await db.execute(
      `UPDATE plan SET isSelectable = 0 WHERE kind = 'standard'`,
    );
  }, 400_000);

  afterAll(async () => {
    await db.execute(
      `DELETE FROM platformswitch WHERE name = 'merchant_billing'`,
    );
    await db.execute(
      `UPDATE plan SET isSelectable = 0 WHERE code LIKE 'plan\\_%'`,
    );
    jest.useRealTimers();
    for (const k of [
      'BILLING_FAKE_STRIPE_URL',
      'BILLING_STRIPE_SECRET_KEY',
      'BILLING_STRIPE_WEBHOOK_SECRET',
    ])
      delete process.env[k];
    await app.close();
    await fake.stop();
    await endTurn();
  });

  describe('while the switch is off', () => {
    it('a new shop gets no trial, sees nothing, and nothing calls Stripe', async () => {
      const s = await signup();
      expect(await row(s.id)).toBeUndefined();
      expect((await as(s).get('/billing/banner').expect(200)).body).toEqual({
        open: false,
      });
      for (const [m, p, b] of [
        ['get', '/billing', {}],
        ['get', '/billing/card', {}],
        ['post', '/billing/checkout', { planPriceId: 1 }],
        ['post', '/billing/cancel', {}],
        ['post', '/billing/card', {}],
        ['post', '/billing/pay', {}],
        ['post', '/billing/refresh', {}],
        ['put', '/billing/details', details()],
      ] as const) {
        const res = await as(s)[m](p, b);
        expect([p, res.status, body<{ code: string }>(res).code]).toEqual([
          p,
          404,
          'billing_off',
        ]);
      }
      await sweep.run(new Date(Date.now() + 400 * DAY));
      await sweep.usageNotices();
      expect(fake.calls).toEqual([]);
    });

    it('a message from Stripe is noted and asks Stripe nothing', async () => {
      const s = await signup();
      await db.execute(
        `INSERT INTO billingcustomer (shopId, mode, stripeCustomerId) VALUES (?, 'live', ?)`,
        [s.id, `cus_off_${runId}`],
      );
      fake.livemode = true;
      const e = fake.emit('invoice.paid', { customer: `cus_off_${runId}` });
      fake.events.length = 0;
      expect((await post(e).expect(200)).body).toMatchObject({
        result: 'switched_off',
      });
      expect(fake.calls).toEqual([]);
    });

    it('cannot be switched on before a price exists, and is not on the general switch list', async () => {
      await db.execute(`UPDATE planprice SET active = 0`);
      const res = await setSwitch(true).expect(400);
      expect(body<{ message: string }>(res).message).toContain(
        'Set at least one price',
      );
      await staff
        .send('put', '/platform-admin/platform-switches/merchant_billing', {
          enabled: true,
        })
        .expect(404);
    });

    it('a platform admin makes plans; bad prices are refused in plain words', async () => {
      small = await makePlan(`Small ${runId}`, 100, 1000, 3);
      big = await makePlan(`Big ${runId}`, 300, 3000, 1000);
      const bad = async (amount: number, currency: string) =>
        body<{ message: string }>(
          await staff
            .send('post', `/platform-admin/billing/plans/${small.id}/prices`, {
              currency,
              interval: 'month',
              amount,
            })
            .expect(400),
        ).message;
      expect(await bad(9.755, 'KWD')).toContain('Make the last decimal 0');
      expect(await bad(10.005, 'AED')).toContain('too many decimals');
      expect(await bad(0, 'AED')).toContain('above 0');
      await staff
        .send(
          'put',
          `/platform-admin/billing/plans/${small.id}/features/slider`,
          { included: false },
        )
        .expect(200);
      await staff
        .send(
          'put',
          `/platform-admin/billing/plans/${small.id}/features/auto_deduct_ingredient_stock`,
          { included: false },
        )
        .expect(400);
      const legacy = (
        await db.query<RowDataPacket[]>(
          `SELECT id FROM plan WHERE code = 'legacy_free'`,
        )
      )[0].id as number;
      await staff
        .send('patch', `/platform-admin/billing/plans/${legacy}`, {
          orderGuide: 5,
        })
        .expect(404);
    });

    it('switching on makes every existing shop legacy first', async () => {
      const s = await signup();
      expect(await row(s.id)).toBeUndefined();
      await setSwitch(true).expect(200);
      expect(await row(s.id)).toMatchObject({
        source: 'legacy',
        status: 'active',
        planPriceId: null,
      });
      const left = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM shop s LEFT JOIN shopsubscription ss ON ss.shopId = s.id WHERE ss.shopId IS NULL AND s.practiceOfShopId IS NULL AND s.id <= ?`,
        [s.id],
      );
      expect(Number(left[0].n)).toBe(0);
    });
  });

  describe('a legacy shop, and a shop with no row, can never be charged, limited or suspended', () => {
    const YEARS = 1100 * DAY;

    it('no sweep, daily check or usage job touches them, even three years later and over every guide', async () => {
      const withRow = await legacyShop();
      const without = await legacyShop(false);
      const before = await row(withRow.id);
      const calls = fake.calls.length;
      for (const s of [withRow, without]) {
        for (let i = 0; i < 5; i += 1)
          await db.execute(
            `INSERT INTO \`order\` (shopId, outletId, shopOrderNumber, currency, customerName, customerPhone, customerAddress, total, status)
             SELECT ?, MIN(id), ?, 'AED', 'U', '0500', 'x', 10, 'pending' FROM outlet WHERE shopId = ?`,
            [s.id, 700_000 + i, s.id],
          );
        await sweep.run(new Date(Date.now() + YEARS), [s.id]);
        await sweep.usageNotices(new Date(), [s.id]);
      }
      await app.get(BillingCheckService).run('live');
      expect(await row(withRow.id)).toEqual(before);
      expect(await row(without.id)).toBeUndefined();
      for (const s of [withRow, without]) {
        expect(await shopRow(s.id)).toEqual({
          suspendedAt: null,
          suspensionReason: null,
        });
        expect(await mails(s.id)).toEqual([]);
        expect((await as(s).get('/billing/banner').expect(200)).body).toEqual({
          open: true,
          message: null,
        });
        expect(await overview(s)).toMatchObject({
          kind: 'legacy',
          status: 'active',
          plan: null,
          nextPayment: null,
          usage: { guide: null, percent: null },
        });
        const flags = await app.get(FeaturesService).describe(s.id);
        expect(
          Object.values(flags!).filter(
            (f) => (f as { entitled?: boolean }).entitled === false,
          ),
        ).toEqual([]);
      }
      // The check only reads.
      expect(
        fake.calls.slice(calls).filter((c) => !c.startsWith('GET ')),
      ).toEqual([]);
    });

    it('the database itself refuses a legacy row that is late, suspended, cancelled, on trial or priced', async () => {
      const s = await legacyShop();
      for (const set of [
        `status = 'past_due'`,
        `status = 'suspended'`,
        `status = 'cancelled'`,
        `status = 'trialing'`,
        `trialEndsAt = NOW(3)`,
        `graceEndsAt = NOW(3)`,
        `stripeSubscriptionId = 'sub_x'`,
        `planPriceId = ${small.month}`,
        `cancelAtPeriodEnd = 1`,
      ])
        await expect(
          db.execute(`UPDATE shopsubscription SET ${set} WHERE shopId = ?`, [
            s.id,
          ]),
        ).rejects.toThrow(/legacy_is_free/);
    });

    it('a Stripe message about a subscription the owner never agreed to changes nothing', async () => {
      const s = await legacyShop();
      const customer = `cus_hostile_${runId}`;
      await db.execute(
        `INSERT INTO billingcustomer (shopId, mode, stripeCustomerId) VALUES (?, 'live', ?)`,
        [s.id, customer],
      );
      const donor = await paying();
      const stolen = {
        ...structuredClone(donor.sub),
        id: `sub_hostile_${runId}`,
        customer,
        status: 'past_due',
      };
      (fake as unknown as { save: (o: object) => void }).save(stolen);
      const before = await row(s.id);
      for (const type of [
        'customer.subscription.updated',
        'invoice.payment_failed',
        'customer.subscription.deleted',
      ])
        await post(fake.emit(type, stolen)).expect(200);
      fake.events.length = 0;
      await sweep.run(new Date(Date.now() + YEARS), [s.id]);
      expect(await row(s.id)).toEqual(before);
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
      const check = await app.get(BillingCheckService).run('live');
      expect(check.differences.find((d) => d.shopId === s.id)).toMatchObject({
        fixed: false,
        what: expect.stringContaining('legacy') as string,
      });
      stolen.status = 'canceled';
      (fake as unknown as { save: (o: object) => void }).save(stolen);
    });

    it('platform staff cannot move one, and the owner must say yes to giving it up', async () => {
      const s = await legacyShop();
      for (const [path, b] of [
        ['trial', { days: 10, note: 'please' }],
        ['free', { planId: small.id, note: 'please' }],
      ] as const)
        await staff
          .send('post', `/platform-admin/billing/shops/${s.id}/${path}`, b)
          .expect(409);
      await as(s).put('/billing/details', details()).expect(200);
      const res = await as(s)
        .post('/billing/checkout', { planPriceId: small.month })
        .expect(400);
      expect(body<{ code: string }>(res).code).toBe('leaving_legacy');
      expect(await row(s.id)).toMatchObject({ source: 'legacy', version: 0 });
      // Opening the payment page is not leaving: only a finished payment is.
      await as(s)
        .post('/billing/checkout', {
          planPriceId: small.month,
          acknowledgeLeavingLegacy: true,
        })
        .expect(201);
      await sweep.run(new Date(Date.now() + YEARS), [s.id]);
      expect(await row(s.id)).toMatchObject({
        source: 'legacy',
        status: 'active',
      });
    });

    it('an owner who chooses to move, moves; Requital can put the shop back', async () => {
      const s = await legacyShop();
      await pay(s, small.month, { acknowledgeLeavingLegacy: true });
      await deliver();
      expect(await row(s.id)).toMatchObject({
        source: 'stripe',
        status: 'active',
        planId: small.id,
      });
      const back = { shopName: 'wrong', note: 'moved by mistake' };
      const name = (
        await db.query<RowDataPacket[]>(`SELECT name FROM shop WHERE id = ?`, [
          s.id,
        ])
      )[0].name as string;
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/legacy`, {
          ...back,
          shopName: name,
        })
        .expect(409);
      await as(s).post('/billing/cancel').expect(201);
      await later(32);
      expect(await row(s.id)).toMatchObject({ status: 'cancelled' });
      expect((await shopRow(s.id)).suspensionReason).toBe('cancelled');
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/legacy`, back)
        .expect(400);
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/legacy`, {
          ...back,
          shopName: name,
        })
        .expect(200);
      expect(await row(s.id)).toMatchObject({
        source: 'legacy',
        status: 'active',
        stripeSubscriptionId: null,
      });
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
    });
  });

  describe('trial', () => {
    it('14 days without a card, reminders once each, a week of grace, then offline; paying brings it back at once', async () => {
      const s = await signup();
      const r = await row(s.id);
      expect(r).toMatchObject({ source: 'trial', status: 'trialing' });
      expect(
        Math.round(((r!.trialEndsAt as Date).getTime() - Date.now()) / DAY),
      ).toBe(14);
      const run = () => sweep.run(new Date(), [s.id]);
      await run();
      expect(await mails(s.id)).toEqual([]);
      for (const [days, stage] of [
        [7, 'trial_7'],
        [4, 'trial_3'],
        [2, 'trial_1'],
      ] as const) {
        await later(days);
        await run();
        await run();
        expect((await mails(s.id)).pop()).toBe(stage);
      }
      expect(await mails(s.id)).toHaveLength(3);
      await login(s);
      expect(
        (await as(s).get('/billing/banner').expect(200)).body,
      ).toMatchObject({ message: { kind: 'trial' } });

      await later(1);
      await run();
      expect(await row(s.id)).toMatchObject({
        source: 'trial',
        status: 'past_due',
      });
      expect((await shopRow(s.id)).suspendedAt).toBeNull();
      await later(4.5);
      await run();
      expect((await mails(s.id)).slice(3)).toEqual(['start', 'grace_3']);
      await http().get(`/public/${s.slug}`).expect(200);

      await later(3);
      await run();
      expect(await row(s.id)).toMatchObject({ status: 'suspended' });
      expect(await shopRow(s.id)).toMatchObject({
        suspensionReason: 'billing',
      });
      expect((await mails(s.id)).pop()).toBe('offline');
      expect((await http().get(`/public/${s.slug}`)).status).not.toBe(200);

      // Can still sign in, look, export and pay; nothing else.
      await login(s);
      expect((await as(s).get('/auth/me').expect(200)).body).toMatchObject({
        billingLocked: 'billing',
      });
      const locked = await as(s).get('/orders').expect(403);
      expect(body<{ code: string }>(locked).code).toBe('billing_locked');
      await as(s).patch('/shop', { name: 'x' }).expect(403);
      await as(s).get('/exports/orders').expect(200);
      expect(await overview(s)).toMatchObject({
        kind: 'trial',
        status: 'suspended',
        canPay: true,
      });

      await pay(s, small.month);
      await deliver();
      expect(await row(s.id)).toMatchObject({
        source: 'stripe',
        status: 'active',
      });
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
      await http().get(`/public/${s.slug}`).expect(200);
      await as(s).get('/orders').expect(200);
    });

    it('a cancelled trial runs to its end and then closes; undo keeps it', async () => {
      const s = await signup();
      await as(s).post('/billing/cancel', { reason: 'too early' }).expect(201);
      expect(await row(s.id)).toMatchObject({
        status: 'trialing',
        cancelAtPeriodEnd: true,
      });
      await as(s).post('/billing/cancel/undo').expect(201);
      expect(await row(s.id)).toMatchObject({
        status: 'trialing',
        cancelAtPeriodEnd: false,
      });
      await as(s).post('/billing/cancel').expect(201);
      await later(15);
      await sweep.run(new Date(), [s.id]);
      expect(await row(s.id)).toMatchObject({ status: 'cancelled' });
      expect(await mails(s.id)).toEqual(['cancelled']);
    });

    it('a shop outside the UAE is never reminded or taken offline, and cannot pay', async () => {
      const s = await signup('SA', 'SAR');
      for (const days of [13, 2, 30, 60]) {
        await later(days);
        await sweep.run(new Date(), [s.id]);
      }
      expect(await row(s.id)).toMatchObject({ status: 'trialing' });
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
      expect(await mails(s.id)).toEqual([]);
      await login(s);
      expect(await overview(s)).toMatchObject({ canPay: false });
      expect((await as(s).get('/billing/banner').expect(200)).body).toEqual({
        open: true,
        message: null,
      });
      await as(s)
        .put('/billing/details', details({ countryCode: 'SA' }))
        .expect(200);
      expect(
        body<{ code: string }>(
          await as(s)
            .post('/billing/checkout', { planPriceId: small.month })
            .expect(409),
        ).code,
      ).toBe('country_not_open');
    });

    it('Requital can lengthen a trial or give a free plan with an end, always with a note', async () => {
      const s = await signup();
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/trial`, {
          days: 30,
        })
        .expect(400);
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/trial`, {
          days: 30,
          note: 'asked nicely',
        })
        .expect(200);
      const r = await row(s.id);
      expect(
        Math.round(((r!.trialEndsAt as Date).getTime() - Date.now()) / DAY),
      ).toBe(44);
      expect(r!.note).toBe('asked nicely');
      await staff
        .send('post', `/platform-admin/billing/shops/${s.id}/free`, {
          planId: big.id,
          endsAt: new Date(Date.now() + 40 * DAY).toISOString(),
          note: 'partner',
        })
        .expect(200);
      expect(await row(s.id)).toMatchObject({
        source: 'comp',
        status: 'active',
        planId: big.id,
      });
      await later(41);
      await sweep.run(new Date(), [s.id]);
      expect(await row(s.id)).toMatchObject({
        source: 'trial',
        status: 'past_due',
      });
    });
  });

  describe('paying', () => {
    it('shows the exact amount with VAT, charges it, and gives a downloadable invoice', async () => {
      const s = await signup();
      const plan = (await overview(s)).plans.find((p) => p.id === small.id)!;
      expect(plan.prices.find((p) => p.id === small.month)).toMatchObject({
        currency: 'AED',
        subtotal: 100,
        tax: 5,
        total: 105,
      });
      expect(
        body<{ code: string }>(
          await as(s)
            .post('/billing/checkout', { planPriceId: small.month })
            .expect(409),
        ).code,
      ).toBe('details_needed');
      const { sub } = await pay(s, small.month);
      const inv = fake.get(sub.latest_invoice as string);
      expect(inv).toMatchObject({
        total: 10500,
        status: 'paid',
        customer_name: 'Rose LLC',
      });
      await deliver();
      const o = await overview(s);
      expect(o).toMatchObject({
        kind: 'stripe',
        status: 'active',
        plan: { id: small.id },
        nextPayment: { total: 105, currency: 'AED' },
      });
      expect(o.invoices).toHaveLength(1);
      expect(o.invoices[0]).toMatchObject({ paid: true, total: 105 });
      const link = await as(s)
        .post(`/billing/invoices/${o.invoices[0].id}/link`)
        .expect(201);
      expect(body<{ url: string }>(link).url).toBe(inv.invoice_pdf);
      expect((await as(s).get('/billing/card').expect(200)).body).toMatchObject(
        { card: { last4: '4242' } },
      );
      expect(
        body<{ code: string }>(
          await as(s)
            .post('/billing/checkout', { planPriceId: small.month })
            .expect(409),
        ).code,
      ).toBe('already_paying');
      // Another shop sees none of it.
      const other = await signup();
      await as(other)
        .post(`/billing/invoices/${o.invoices[0].id}/link`)
        .expect(404);
      expect((await overview(other)).invoices).toEqual([]);
    });

    it('a Kuwaiti price keeps three decimals from plan to invoice', async () => {
      const s = await signup('AE', 'KWD');
      const plan = (await overview(s)).plans.find((p) => p.id === small.id)!;
      expect(plan.prices).toHaveLength(1);
      expect(plan.prices[0]).toMatchObject({
        currency: 'KWD',
        subtotal: 9.75,
        tax: 0.488,
        total: 10.238,
      });
      const { sub } = await pay(s, plan.prices[0].id);
      expect(fake.get(sub.latest_invoice as string)).toMatchObject({
        subtotal: 9750,
        total: 10238,
      });
      await deliver();
      expect((await overview(s)).invoices[0]).toMatchObject({
        currency: 'KWD',
        total: 10.238,
      });
    });

    it('opening a second payment page closes the first, and a refused card changes nothing', async () => {
      const s = await signup();
      await as(s).put('/billing/details', details()).expect(200);
      const open = async () =>
        body<{ url: string }>(
          await as(s)
            .post('/billing/checkout', { planPriceId: small.month })
            .expect(201),
        )
          .url.split('/')
          .pop()!;
      const first = await open();
      const second = await open();
      expect(fake.get(first).status).toBe('expired');
      expect(() => fake.completeCheckout(first)).toThrow();
      expect(fake.completeCheckout(second, { works: false })).toBeNull();
      await deliver();
      expect(await row(s.id)).toMatchObject({
        source: 'trial',
        status: 'trialing',
      });
    });

    it('only the owner decides; other admins, staff and Requital staff in the shop do not', async () => {
      const s = await paying();
      const branch = {
        token: await createStaffToken(app, s.token, `life-${runId}`, 'manager'),
      };
      await as(branch).get('/billing').expect(403);
      await as(branch).get('/billing/banner').expect(403);
      const res = await staff
        .send('post', `/platform-admin/shops/${s.id}/impersonate`)
        .expect(201);
      const cookies = (res.get('Set-Cookie') ?? []).map((l) => l.split(';')[0]);
      const csrf = cookies.find((c) => c.includes('csrf'))!.split('=')[1];
      const inside = (path: string, b: object = {}) =>
        http()
          .post(path)
          .set('Cookie', cookies.join('; '))
          .set('X-CSRF-Token', csrf)
          .send(b);
      for (const path of ['/billing/cancel', '/billing/card', '/billing/pay'])
        await inside(path).expect(403);
      await inside('/billing/change', { planPriceId: big.month }).expect(403);
      await db.execute(
        `UPDATE user SET isOwner = 0 WHERE shopId = ? AND role = 'admin'`,
        [s.id],
      );
      await as(s).post('/billing/cancel').expect(403);
      expect(await overview(s)).toMatchObject({ canManage: false });
    });
  });

  describe('changing plan', () => {
    it('up: at once, for exactly the amount shown', async () => {
      const s = await paying();
      await later(10);
      await login(s);
      const p = body<{
        starts: string;
        dueNow: { total: number };
        prorationDate: number;
      }>(
        await as(s)
          .post('/billing/change/preview', { planPriceId: big.month })
          .expect(200),
      );
      expect(p.starts).toBe('now');
      expect(p.dueNow.total).toBeGreaterThan(100);
      expect(p.dueNow.total).toBeLessThan(210);
      const wrong = {
        planPriceId: big.month,
        prorationDate: p.prorationDate,
        expectedTotal: p.dueNow.total - 1,
      };
      expect(
        body<{ code: string }>(
          await as(s).post('/billing/change', wrong).expect(409),
        ).code,
      ).toBe('look_again');
      expect(await row(s.id)).toMatchObject({ planId: small.id });
      await as(s)
        .post('/billing/change', { ...wrong, expectedTotal: p.dueNow.total })
        .expect(201);
      expect(await row(s.id)).toMatchObject({
        planId: big.id,
        status: 'active',
      });
      const o = await overview(s);
      expect(o.invoices[0].total).toBe(p.dueNow.total);
      expect(o.nextPayment!.total).toBe(315);
    });

    it('up with a card that fails: the old plan stays, and paying the bill switches it', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      const p = body<{ dueNow: { total: number }; prorationDate: number }>(
        await as(s)
          .post('/billing/change/preview', { planPriceId: big.month })
          .expect(200),
      );
      const res = await as(s)
        .post('/billing/change', {
          planPriceId: big.month,
          prorationDate: p.prorationDate,
          expectedTotal: p.dueNow.total,
        })
        .expect(201);
      const out = body<{ result: string; url: string }>(res);
      expect(out.result).toBe('pay');
      expect(await row(s.id)).toMatchObject({
        planId: small.id,
        status: 'active',
      });
      fake.payInvoice(out.url.split('/').pop()!);
      await deliver();
      expect(await row(s.id)).toMatchObject({
        planId: big.id,
        status: 'active',
      });
    });

    it('down, and yearly to monthly: starts when the paid time is over, can be undone', async () => {
      const s = await paying(big.month);
      const p = body<{
        starts: string;
        date: string;
        dueNow: null;
        losing: string[];
      }>(
        await as(s)
          .post('/billing/change/preview', { planPriceId: small.month })
          .expect(200),
      );
      expect(p).toMatchObject({
        starts: 'period_end',
        dueNow: null,
        losing: ['slider'],
      });
      await as(s)
        .post('/billing/change', { planPriceId: small.month })
        .expect(201);
      await deliver();
      expect(await overview(s)).toMatchObject({
        plan: { id: big.id },
        pending: { date: p.date },
        nextPayment: { total: 105 },
      });
      await as(s).post('/billing/change/undo').expect(201);
      expect((await overview(s)).pending).toBeNull();
      await as(s)
        .post('/billing/change', { planPriceId: small.month })
        .expect(201);
      await later(32);
      expect(await row(s.id)).toMatchObject({
        planId: small.id,
        planPriceId: small.month,
        pendingPlanId: null,
        stripeScheduleId: null,
      });
      await login(s);
      expect((await overview(s)).invoices[0].total).toBe(105);
      // Monthly to yearly of the same plan starts today.
      const y = body<{ starts: string; dueNow: { total: number } }>(
        await as(s)
          .post('/billing/change/preview', { planPriceId: small.year })
          .expect(200),
      );
      expect(y.starts).toBe('now');
      expect(y.dueNow.total).toBeGreaterThan(900);
    });
  });

  describe('a failed payment', () => {
    it('retries, reminds, waits 14 days, goes offline, and is back the moment it is paid', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      expect(await row(s.id)).toMatchObject({ status: 'past_due' });
      expect(await mails(s.id)).toEqual(['start']);
      const run = () => sweep.run(new Date(), [s.id]);
      await login(s);
      expect(
        (await as(s).get('/billing/banner').expect(200)).body,
      ).toMatchObject({ message: { kind: 'payment_failed' } });
      for (const d of [2, 5, 4, 2]) {
        await later(d);
        await run();
      }
      const got = await mails(s.id);
      expect(new Set(got).size).toBe(got.length);
      expect(got.length).toBeGreaterThanOrEqual(4);
      expect((await shopRow(s.id)).suspendedAt).toBeNull();
      await http().get(`/public/${s.slug}`).expect(200);
      await later(2);
      await run();
      expect(await row(s.id)).toMatchObject({ status: 'suspended' });
      expect(await shopRow(s.id)).toMatchObject({
        suspensionReason: 'billing',
      });
      await login(s);
      const link = body<{ url: string }>(
        await as(s).post('/billing/pay').expect(201),
      ).url;
      fake.payInvoice(link.split('/').pop()!);
      await deliver();
      expect(await row(s.id)).toMatchObject({
        status: 'active',
        pastDueSince: null,
        graceEndsAt: null,
      });
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
    });

    it('Stripe out of reach: nobody is taken offline on a guess', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      await later(20);
      fake.down = true;
      await sweep.run(new Date(), [s.id]);
      fake.down = false;
      expect(await row(s.id)).toMatchObject({ status: 'past_due' });
      expect((await shopRow(s.id)).suspendedAt).toBeNull();
    }, 60_000);

    it('a paid bill whose message never arrived is found before anybody goes offline', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      fake.payInvoice(s.sub.latest_invoice as string);
      fake.events.length = 0; // lost
      await jump(15);
      await sweep.run(new Date(), [s.id]);
      expect(await row(s.id)).toMatchObject({ status: 'active' });
      expect((await shopRow(s.id)).suspendedAt).toBeNull();
    });

    it('a new card from the card page is the one Stripe charges next', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      const url = body<{ url: string }>(
        await as(s).post('/billing/card').expect(201),
      ).url;
      await fetch(url, { method: 'POST', body: 'card=ok', redirect: 'manual' });
      expect((await as(s).get('/billing/card').expect(200)).body).toMatchObject(
        { card: { last4: '4444' } },
      );
      await later(32);
      expect(await row(s.id)).toMatchObject({ status: 'active' });
    });

    it('unpaid for too long: the plan ends and the open bill is dropped', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      await later(15);
      await sweep.run(new Date(), [s.id]);
      await later(17);
      await sweep.run(new Date(), [s.id]);
      await deliver();
      expect(await row(s.id)).toMatchObject({ status: 'cancelled' });
      expect(fake.get(s.sub.id as string).status).toBe('canceled');
      expect(fake.get(s.sub.latest_invoice as string).status).toBe('void');
      // Coming back is choosing a plan again.
      await login(s);
      await pay(s, small.month);
      await deliver();
      expect(await row(s.id)).toMatchObject({ status: 'active' });
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
    });

    it('a shop suspended by Requital staff stays suspended after paying', async () => {
      const s = await paying();
      await staff
        .send('post', `/platform-admin/shops/${s.id}/suspend`)
        .expect(201);
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      fake.payInvoice(s.sub.latest_invoice as string);
      await deliver();
      expect(await row(s.id)).toMatchObject({ status: 'active' });
      expect(await shopRow(s.id)).toMatchObject({
        suspensionReason: 'platform',
      });
      await http()
        .post('/auth/login')
        .send({ email: s.email, password: 'password123' })
        .expect(403);
    });
  });

  describe('cancelling', () => {
    it('one call, runs to the end of the paid time, can be undone until then', async () => {
      const s = await paying();
      await as(s).post('/billing/cancel').expect(201);
      const o = await overview(s);
      expect(o).toMatchObject({ status: 'active', nextPayment: null });
      expect(o.endsAt).not.toBeNull();
      await as(s).post('/billing/cancel/undo').expect(201);
      expect((await overview(s)).endsAt).toBeNull();
      await as(s).post('/billing/cancel').expect(201);
      await later(20);
      await http().get(`/public/${s.slug}`).expect(200);
      await later(12);
      expect(await row(s.id)).toMatchObject({ status: 'cancelled' });
      expect(await shopRow(s.id)).toMatchObject({
        suspensionReason: 'cancelled',
      });
      expect(await mails(s.id)).toEqual(['cancelled']);
      await login(s);
      await as(s).get('/exports/customers').expect(200);
    });

    it('with an unpaid bill it ends now and nothing more is charged', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await later(32);
      await login(s);
      await as(s).post('/billing/cancel').expect(201);
      expect(await row(s.id)).toMatchObject({ status: 'cancelled' });
      expect(fake.get(s.sub.latest_invoice as string).status).toBe('void');
    });
  });

  describe('messages from Stripe', () => {
    it('a wrong signature, an old one, or the other mode is not acted on', async () => {
      const s = await paying();
      const e = fake.emit('customer.subscription.updated', s.sub);
      fake.events.length = 0;
      await post(e, 't=1,v1=00').expect(400);
      const old = fake.sign(e, SECRET, Math.floor(Date.now() / 1000) - 3600);
      await post(e, old.header).expect(400);
      expect(
        (await post({ ...e, livemode: false }).expect(200)).body,
      ).toMatchObject({ result: 'other_mode' });
      const seen = await db.query<RowDataPacket[]>(
        `SELECT 1 FROM billingwebhookevent WHERE stripeEventId = ?`,
        [e.id],
      );
      expect(seen).toHaveLength(0);
    });

    it('the same message ten times at once is handled once', async () => {
      const s = await signup();
      await pay(s, small.month);
      const events = fake.events.splice(0);
      const last = events[events.length - 1];
      const out = await Promise.all(
        Array.from({ length: 10 }, () => post(last)),
      );
      expect(out.map((r) => r.status)).toEqual(Array(10).fill(200));
      expect(
        out.filter((r) => body<{ result: string }>(r).result === 'changed'),
      ).toHaveLength(1);
      const ev = await db.query<RowDataPacket[]>(
        `SELECT reason FROM subscriptionevent WHERE shopId = ? AND reason = 'subscription_started'`,
        [s.id],
      );
      expect(ev).toHaveLength(1);
      expect(await row(s.id)).toMatchObject({
        source: 'stripe',
        status: 'active',
      });
    });

    it('in any order, and weeks late, the shop ends up as Stripe says', async () => {
      const s = await paying();
      fake.get(s.sub.default_payment_method as string).works = false;
      await jump(32);
      fake.settle();
      const failed = fake.events.splice(0);
      fake.payInvoice(s.sub.latest_invoice as string);
      const paid = fake.events.splice(0);
      // "Paid" first, then the older "failed" ones.
      for (const e of [...paid.reverse(), ...failed.reverse()])
        await post(e).expect(200);
      expect(await row(s.id)).toMatchObject({
        status: 'active',
        pastDueSince: null,
      });
      expect(await mails(s.id)).toEqual([]);
      const before = await row(s.id);
      for (const e of [...failed, ...paid])
        expect((await post(e).expect(200)).body).toMatchObject({
          result: 'duplicate_event',
        });
      expect(await row(s.id)).toEqual(before);
    });

    it('while Stripe cannot be read, the message is refused so that Stripe sends it again', async () => {
      const s = await paying();
      const e = fake.emit('invoice.paid', { customer: s.customer });
      fake.events.length = 0;
      fake.down = true;
      await post(e).expect(500);
      fake.down = false;
      expect((await post(e).expect(200)).body).toMatchObject({
        result: 'same',
      });
    }, 60_000);

    it('a customer Requital does not know is only written down', async () => {
      const e = fake.emit('invoice.paid', { customer: `cus_nobody_${runId}` });
      fake.events.length = 0;
      expect((await post(e).expect(200)).body).toMatchObject({
        result: 'unmatched',
      });
    });
  });

  describe('the daily check', () => {
    it('corrects our record when Stripe differs, and reports what it cannot', async () => {
      const s = await paying();
      const twice = await paying();
      await db.execute(
        `UPDATE shopsubscription SET status = 'past_due', pastDueSince = ?, graceEndsAt = ? WHERE shopId = ?`,
        [new Date(), new Date(Date.now() + DAY), s.id],
      );
      const second = {
        ...structuredClone(twice.sub),
        id: `sub_second_${runId}`,
      };
      const stray = {
        ...structuredClone(twice.sub),
        id: `sub_stray_${runId}`,
        customer: `cus_stray_${runId}`,
      };
      const save = (o: object) =>
        (fake as unknown as { save: (x: object) => void }).save(o);
      save(second);
      save(stray);
      const out = body<{
        differences: { shopId: number | null; fixed: boolean; what: string }[];
        error: string | null;
      }>(await staff.send('post', '/platform-admin/billing/check').expect(200));
      expect(out.error).toBeNull();
      expect(out.differences).toEqual(
        expect.arrayContaining([
          {
            shopId: s.id,
            fixed: true,
            what: 'We had "past_due", Stripe says "active".',
          },
          {
            shopId: twice.id,
            fixed: false,
            what: expect.stringContaining('2 subscriptions') as string,
          },
          {
            shopId: null,
            fixed: false,
            what: expect.stringContaining(`sub_stray_${runId}`) as string,
          },
        ]),
      );
      expect(await row(s.id)).toMatchObject({ status: 'active' });
      for (const o of [second, stray]) save({ ...o, status: 'canceled' });
    });
  });

  describe('order guide', () => {
    it('three times over the guide: a message, one email, and orders keep coming', async () => {
      const s = await paying();
      await db.execute(`UPDATE outlet SET active = 1 WHERE shopId = ?`, [s.id]);
      for (let i = 0; i < 9; i += 1)
        await db.execute(
          `INSERT INTO \`order\` (shopId, outletId, shopOrderNumber, currency, customerName, customerPhone, customerAddress, total, status, createdAt)
           SELECT ?, MIN(id), ?, 'AED', 'U', '0500', 'x', 10, 'pending', ? FROM outlet WHERE shopId = ?`,
          [s.id, 800_000 + i, new Date(), s.id],
        );
      expect((await overview(s)).usage).toMatchObject({
        used: 9,
        guide: 3,
        percent: 300,
      });
      expect(
        (await as(s).get('/billing/banner').expect(200)).body,
      ).toMatchObject({ message: { kind: 'usage', used: 9, guide: 3 } });
      await sweep.usageNotices(new Date(), [s.id]);
      await sweep.usageNotices(new Date(), [s.id]);
      const sent = await db.query<RowDataPacket[]>(
        `SELECT 1 FROM job WHERE shopId = ? AND idempotencyKey LIKE 'billing:usage:%'`,
        [s.id],
      );
      expect(sent).toHaveLength(1);
      await sweep.run(new Date(), [s.id]);
      expect(await row(s.id)).toMatchObject({ status: 'active' });
      await http().get(`/public/${s.slug}`).expect(200);
    });
  });

  describe('platform overview, test keys and switching off', () => {
    it('counts states and shows income per currency, never one sum', async () => {
      const o = body<{
        counts: Record<string, number>;
        monthlyIncome: { currency: string; amount: number; shops: number }[];
      }>(await staff.get('/platform-admin/billing/overview').expect(200));
      const want = await db.query<RowDataPacket[]>(
        `SELECT pp.currency, SUM(IF(pp.billingInterval = 'year', pp.amount / 12, pp.amount)) AS a, COUNT(*) AS n
           FROM shopsubscription ss JOIN planprice pp ON pp.id = ss.planPriceId
          WHERE ss.source = 'stripe' AND ss.stripeMode = 'live' AND ss.status = 'active' GROUP BY pp.currency ORDER BY 1`,
      );
      expect(want.length).toBeGreaterThanOrEqual(2);
      expect(o.monthlyIncome.map((m) => [m.currency, m.shops])).toEqual(
        want.map((w) => [w.currency as string, Number(w.n)]),
      );
      for (const [i, m] of o.monthlyIncome.entries())
        expect(m.amount).toBeCloseTo(Number(want[i].a), 1);
      expect(o.counts.paying).toBeGreaterThan(0);
      const list = body<{ data: { state: string }[]; total: number }>(
        await staff
          .get('/platform-admin/billing/shops?state=paying')
          .expect(200),
      );
      expect(list.data.every((d) => d.state === 'paying')).toBe(true);
      expect(list.total).toBe(o.counts.paying);
      await http().get('/platform-admin/billing/overview').expect(404);
    });

    it('with test keys no trial starts and only a shop marked for testing sees billing', async () => {
      process.env.BILLING_STRIPE_SECRET_KEY = TEST;
      try {
        const s = await signup();
        expect(await row(s.id)).toBeUndefined();
        expect((await as(s).get('/billing/banner').expect(200)).body).toEqual({
          open: false,
        });
        await db.execute(
          `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'billing_test', 1)`,
          [s.id],
        );
        expect(await overview(s)).toMatchObject({
          testMode: true,
          kind: 'legacy',
        });
        // Requital can put a test shop on a trial to try everything.
        await staff
          .send('post', `/platform-admin/billing/shops/${s.id}/trial`, {
            days: 3,
            note: 'testing',
          })
          .expect(200);
        expect(await row(s.id)).toMatchObject({ source: 'trial' });
      } finally {
        process.env.BILLING_STRIPE_SECRET_KEY = LIVE;
      }
    });

    it('switching off opens every shop billing had closed, and on again gives them a new grace period', async () => {
      const s = await signup();
      await later(15);
      await sweep.run(new Date(), [s.id]);
      await later(8);
      await sweep.run(new Date(), [s.id]);
      expect(await shopRow(s.id)).toMatchObject({
        suspensionReason: 'billing',
      });
      await setSwitch(false).expect(200);
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
      const calls = fake.calls.length;
      await sweep.run(new Date(Date.now() + 100 * DAY), [s.id]);
      expect(await shopRow(s.id)).toEqual({
        suspendedAt: null,
        suspensionReason: null,
      });
      expect(fake.calls.length).toBe(calls);
      await setSwitch(true).expect(200);
      await sweep.run(new Date(), [s.id]);
      const r = await row(s.id);
      expect(r).toMatchObject({ status: 'past_due' });
      expect((r!.graceEndsAt as Date).getTime()).toBeGreaterThan(
        Date.now() + 6 * DAY,
      );
      await setSwitch(false).expect(200);
    });
  });
});
