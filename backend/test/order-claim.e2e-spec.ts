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
import {
  asCustomer,
  registerCustomer,
  sessionFrom,
  type CustomerSession,
} from './helpers/customer-session';
import { sentEmails, tokenIn } from './helpers/customer-email';

// Registering with a phone number shows nothing that was ordered before. Earlier
// orders join the account one proof at a time, and what is not proven stays put.

interface Shop {
  slug: string;
  id: number;
  auth: { Authorization: string };
  outletId: number;
  productId: number;
}
interface Placed {
  id: number;
  trackingToken: string;
  customerId: number;
}
const body = <T>(res: Response) => res.body as T;

describe('earlier guest orders and accounts (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let server: App;
  const runId = Date.now();
  let seq = 0;
  let shop: Shop;
  let other: Shop;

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
    server = app.getHttpServer() as App;
    db = app.get(DatabaseService);
    shop = await setupShop('claim-a');
    other = await setupShop('claim-b');
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(prefix: string): Promise<Shop> {
    const slug = `${prefix}-${runId}`;
    const signup = await request(server)
      .post('/auth/signup')
      .send({
        name: 'Shop Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    const s = body<{ accessToken: string; devVerificationLink?: string }>(signup);
    await verifySignupEmail(server, s.devVerificationLink);
    const auth = { Authorization: `Bearer ${s.accessToken}` };
    const outlets = await request(server).get('/outlets').set(auth).expect(200);
    const outletId = body<{ id: number }[]>(outlets)[0].id;
    await request(server)
      .patch(`/outlets/${outletId}`)
      .set(auth)
      .send({ active: true, pickupEnabled: true })
      .expect(200);
    const collection = await request(server)
      .post('/collections')
      .set(auth)
      .send({ name: 'General' })
      .expect(201);
    const product = await request(server)
      .post('/products')
      .set(auth)
      .send({
        name: 'Test Product',
        price: 50,
        thumbnail: 'https://example.com/x.jpg',
        sku: `CL-${runId}-${prefix}`,
        trackInventory: true,
        collectionIds: [body<{ id: number }>(collection).id],
      })
      .expect(201);
    const productId = body<{ id: number }>(product).id;
    await request(server)
      .patch('/products/stock/bulk-adjust')
      .set(auth)
      .send({ outletId, adjustments: [{ productId, delta: 1000 }] })
      .expect(200);
    await request(server).patch('/shop').set(auth).send({ published: true }).expect(200);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    return { slug, id: rows[0].id as number, auth, outletId, productId };
  }

  const phone = () => `05${String(runId).slice(-4)}${String(++seq).padStart(4, '0')}`;
  const mail = (tag: string) => `${tag}-${runId}-${++seq}@test.com`;

  async function order(
    s: Shop,
    p: string,
    email?: string,
    session?: CustomerSession,
  ): Promise<Placed> {
    const req = request(server).post(`/public/${s.slug}/orders`);
    if (session) req.set('Cookie', session.cookie).set('X-CSRF-Token', session.csrf);
    const res = await req
      .send({
        outletId: s.outletId,
        orderType: 'pickup',
        paymentMethod: 'cash_on_pickup',
        customerName: 'Guest Person',
        customerPhone: p,
        customerAddress: 'Pickup',
        ...(email ? { customerEmail: email } : {}),
        items: [{ productId: s.productId, quantity: 1 }],
      })
      .expect(201);
    const placed = body<{ order: { id: number; trackingToken: string } }>(res).order;
    return { ...placed, customerId: await owner(placed.id) };
  }

  const owner = async (orderId: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT customerId FROM \`order\` WHERE id = ?`,
        [orderId],
      )
    )[0].customerId as number;

  const account = (p: string, email: string, s = shop) =>
    registerCustomer(server, s.slug, p, email);

  const myOrders = async (session: CustomerSession, s = shop) =>
    body<{ id: number }[]>(
      await asCustomer(server, session, 'get', `/public/${s.slug}/account/orders`).expect(200),
    ).map((o) => o.id);

  const byCode = (session: CustomerSession, code: string, s = shop) =>
    asCustomer(server, session, 'post', `/public/${s.slug}/account/orders/add-by-code`).send({
      trackingCode: code,
    });
  const byEmail = (session: CustomerSession, email: string) =>
    asCustomer(server, session, 'post', `/public/${shop.slug}/account/orders/add-by-email`).send({ email });
  const confirm = (session: CustomerSession, token: string) =>
    asCustomer(server, session, 'post', `/public/${shop.slug}/account/orders/add-by-email/confirm`).send({ token });

  const credit = (customerId: number, orderId: number | null) =>
    db.execute(
      `INSERT INTO storecreditentry (shopId, customerId, currency, amount, entryType, orderId, editSeq) VALUES (?, ?, 'AED', 25, 'adjustment', ?, 0)`,
      [shop.id, customerId, orderId],
    );
  const creditOf = async (session: CustomerSession) =>
    JSON.stringify(
      body(
        await asCustomer(server, session, 'get', `/public/${shop.slug}/account/store-credit`).expect(200),
      ),
    );

  it('registering with a number shows none of its earlier orders, credit or details', async () => {
    const p = phone();
    const secret = mail('secret');
    const guest = await order(shop, p, secret);
    await credit(guest.customerId, null);
    await db.execute(
      `UPDATE customer SET addresses = '[{"id":"a","address":"Villa 1"}]', birthday = '1990-01-01' WHERE id = ?`,
      [guest.customerId],
    );

    const res = await request(server)
      .post(`/public/${shop.slug}/auth/register`)
      .send({ name: 'Somebody', phone: p, password: 'password123' })
      .expect(201);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    const session = sessionFrom(res);
    expect(session.customerId).not.toBe(guest.customerId);
    expect(await myOrders(session)).toEqual([]);
    expect(await creditOf(session)).not.toContain('25');
    for (const path of ['addresses', 'recipients', 'profile', 'export']) {
      const r = await asCustomer(server, session, 'get', `/public/${shop.slug}/account/${path}`).expect(200);
      expect(JSON.stringify(r.body)).not.toMatch(/Villa 1|1990|Guest Person/);
      expect(JSON.stringify(r.body)).not.toContain(secret);
    }
    await asCustomer(server, session, 'get', `/public/${shop.slug}/account/orders/${guest.id}`).expect(404);
    expect(await owner(guest.id)).toBe(guest.customerId);
  });

  it('a later guest order never lands on an account that only typed the number', async () => {
    const p = phone();
    const session = await account(p, mail('typed'));
    const later = await order(shop, p);
    expect(later.customerId).not.toBe(session.customerId);
    expect(await myOrders(session)).toEqual([]);
    // Staff typing the order get the guest record as well.
    const staff = await request(server)
      .post('/orders')
      .set(shop.auth)
      .send({
        outletId: shop.outletId,
        orderType: 'pickup',
        customerName: 'By Phone',
        customerPhone: p,
        customerAddress: 'Pickup',
        items: [{ productId: shop.productId, quantity: 1 }],
      })
      .expect(201);
    expect(await owner(body<{ id: number }>(staff).id)).toBe(later.customerId);
  });

  it('a signed-in order goes to the account, whatever number is typed', async () => {
    const session = await account(phone(), mail('in'));
    const placed = await order(shop, phone(), undefined, session);
    expect(placed.customerId).toBe(session.customerId);
    expect(await myOrders(session)).toEqual([placed.id]);
    // A session of another shop places a guest order there.
    const elsewhere = await order(other, phone(), undefined, session);
    expect(elsewhere.customerId).not.toBe(session.customerId);
  });

  it('a number someone else registered does not block its owner', async () => {
    const p = phone();
    const first = await account(p, mail('first'));
    const send = (extra: object) =>
      request(server)
        .post(`/public/${shop.slug}/auth/register`)
        .send({ name: 'Real Owner', phone: p, password: 'different-pass-1', ...extra });
    expect(body<{ code: string }>(await send({}).expect(409)).code).toBe('account_exists');
    await send({ separateAccount: true }).expect(400);
    const mine = sessionFrom(await send({ separateAccount: true, email: mail('owner') }).expect(201));
    expect(mine.customerId).not.toBe(first.customerId);
    // The password decides which account a shared number opens.
    for (const [password, id] of [
      ['password123', first.customerId],
      ['different-pass-1', mine.customerId],
    ] as const) {
      const login = await request(server)
        .post(`/public/${shop.slug}/auth/login`)
        .send({ identifier: p, password })
        .expect(201);
      expect(sessionFrom(login).customerId).toBe(id);
    }
    await request(server)
      .post(`/public/${shop.slug}/auth/login`)
      .send({ identifier: p, password: 'wrong-password' })
      .expect(401);
  });

  it('two submits of one form make one account', async () => {
    const p = phone();
    const email = mail('twice');
    const send = () =>
      request(server)
        .post(`/public/${shop.slug}/auth/register`)
        .send({ name: 'Twice', phone: p, email, password: 'password123' });
    const codes = (await Promise.all([send(), send()])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
  });

  it('the tracking code adds that order only, and only with the same number', async () => {
    const p = phone();
    const a = await order(shop, p);
    const b = await order(shop, p);
    await credit(a.customerId, a.id);
    const stranger = await account(phone(), mail('str'));
    await byCode(stranger, a.trackingToken).expect(404);
    const mine = await account(`+971${p.slice(1)}`, mail('mine'));
    await byCode(mine, 'F'.repeat(32)).expect(404);
    await byCode(mine, a.trackingToken.slice(0, 10)).expect(404);
    expect(body(await byCode(mine, a.trackingToken).expect(200))).toEqual({ added: 1 });
    expect(await myOrders(mine)).toEqual([a.id]);
    expect(await owner(b.id)).toBe(b.customerId);
    // Order b is still unproven, so the guest record keeps its credit.
    expect(await creditOf(mine)).not.toContain('25');
    expect(body(await byCode(mine, a.trackingToken).expect(200))).toEqual({ added: 0 });
    // The last one proves the whole record.
    await byCode(mine, b.trackingToken).expect(200);
    expect(await creditOf(mine)).toContain('25');
  });

  it('credit that did not come from the added orders stays with the shop', async () => {
    const p = phone();
    const a = await order(shop, p);
    await credit(a.customerId, null);
    const mine = await account(p, mail('hand'));
    await byCode(mine, a.trackingToken).expect(200);
    expect(await creditOf(mine)).not.toContain('25');
  });

  it("another account's order is never moved, not even with its code", async () => {
    const p = phone();
    const first = await account(p, mail('one'));
    const placed = await order(shop, p, undefined, first);
    const second = sessionFrom(
      await request(server)
        .post(`/public/${shop.slug}/auth/register`)
        .send({ name: 'Two', phone: p, email: mail('two'), password: 'password-two', separateAccount: true })
        .expect(201),
    );
    await byCode(second, placed.trackingToken).expect(404);
    expect(await owner(placed.id)).toBe(first.customerId);
  });

  it('the code of another shop is not found', async () => {
    const p = phone();
    const theirs = await order(other, p);
    const mine = await account(p, mail('x'));
    await byCode(mine, theirs.trackingToken).expect(404);
    expect(await owner(theirs.id)).toBe(theirs.customerId);
  });

  it('the email link adds every guest order with that address, once, for the account that asked', async () => {
    const inbox = mail('inbox');
    const a = await order(shop, phone(), inbox);
    const b = await order(shop, phone(), inbox);
    const elsewhere = await order(other, phone(), inbox);
    const asker = await account(phone(), mail('asker'));
    const reply = body(await byEmail(asker, inbox).expect(202));
    const unknown = body(await byEmail(await account(phone(), mail('nobody')), mail('none')).expect(202));
    expect(reply).toEqual(unknown);

    const sent = (await sentEmails(db, shop.id, inbox)).filter((m) => m.subject.includes('earlier orders'));
    expect(sent).toHaveLength(1);
    const token = tokenIn(sent[0]);
    // The owner of the inbox, signed in to their own account, gives nothing away.
    const bystander = await account(phone(), mail('bystander'));
    await confirm(bystander, token).expect(400);
    await request(server)
      .post(`/public/${shop.slug}/account/orders/add-by-email/confirm`)
      .send({ token })
      .expect(401);
    expect(await myOrders(asker)).toEqual([]);

    expect(body(await confirm(asker, token).expect(200))).toEqual({ added: 2 });
    expect((await myOrders(asker)).sort()).toEqual([a.id, b.id].sort());
    expect(await owner(elsewhere.id)).toBe(elsewhere.customerId);
    await confirm(asker, token).expect(400);
  });

  it('one inbox gets a limited number of links, whoever asks', async () => {
    const inbox = mail('flood');
    await order(shop, phone(), inbox);
    const same = await account(phone(), mail('f0'));
    await byEmail(same, inbox).expect(202);
    await byEmail(same, inbox).expect(202);
    expect(await sentEmails(db, shop.id, inbox)).toHaveLength(1);
    await db.execute(
      `INSERT INTO customerauthtoken (customerId, purpose, tokenHash, expiresAt, targetEmail)
       SELECT ?, 'order_claim', CONCAT(?, n), NOW(3), ? FROM (SELECT 1 n UNION SELECT 2 UNION SELECT 3 UNION SELECT 4) x`,
      [same.customerId, `t-${runId}-${seq}-`, inbox],
    );
    await byEmail(await account(phone(), mail('f1')), inbox).expect(202);
    expect(await sentEmails(db, shop.id, inbox)).toHaveLength(1);
  });

  it('changing the phone number drops the proof of the old one', async () => {
    const session = await account(phone(), mail('proof'));
    await db.execute(`UPDATE customer SET phoneVerifiedAt = NOW(3) WHERE id = ?`, [session.customerId]);
    const target = phone();
    await asCustomer(server, session, 'patch', `/public/${shop.slug}/account/profile`)
      .send({ phone: target })
      .expect(200);
    expect((await order(shop, target)).customerId).not.toBe(session.customerId);
  });
});
