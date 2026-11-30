import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { CustomerDataAccessService } from '../src/customer-data-access/customer-data-access.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

jest.setTimeout(60000);

interface IdRow { id: number }
interface Shop { token: string; shopId: number; outletId: number; productId: number }
interface AccessRow { actorType: string; userId: number | null; resourceType: string; resourceId: number | null; detail: string | null; ip: string | null }

// Staff access to customer personal data (protected customer data level 2):
// detail views and exports are logged, one row each; lists are not; the log
// is shop-scoped, admin-only, and never holds the personal data itself.
describe('Customer data access log (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const server = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });
  let A: Shop;
  let B: Shop;
  let orderId: number;
  let customerId: number;
  const PHONE = `0559${String(runId).slice(-6)}`;

  beforeAll(async () => {
    const m: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    A = await setupShop('cda-a');
    B = await setupShop('cda-b');
    const order = await request(server())
      .post('/orders')
      .set(auth(A))
      .send({
        customerName: 'Mona Private',
        customerPhone: PHONE,
        customerAddress: '9 Secret Street',
        orderType: 'pickup',
        outletId: A.outletId,
        deliveryFee: 0,
        items: [{ productId: A.productId, quantity: 1 }],
      })
      .expect(201);
    orderId = (order.body as IdRow).id;
    customerId = Number((order.body as { customerId: number }).customerId);
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(prefix: string): Promise<Shop> {
    const slug = `${prefix}-${runId}`;
    const signup = await request(server())
      .post('/auth/signup')
      .send({ name: 'Access Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    await verifySignupEmail(server(), (signup.body as { devVerificationLink?: string }).devVerificationLink);
    const token = (signup.body as { accessToken: string }).accessToken;
    const me = await request(server()).get('/auth/me').set({ Authorization: `Bearer ${token}` }).expect(200);
    const shopId = Number((me.body as { shopId: number }).shopId);
    const outlets = await request(server()).get('/outlets').set({ Authorization: `Bearer ${token}` }).expect(200);
    const collection = await request(server()).post('/collections').set({ Authorization: `Bearer ${token}` }).send({ name: 'Access' }).expect(201);
    const product = await request(server())
      .post('/products')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: 'Rose', price: 10, thumbnail: 'https://example.com/r.jpg', sku: `CDA-${prefix}-${runId}`, collectionIds: [(collection.body as IdRow).id] })
      .expect(201);
    return { token, shopId, outletId: (outlets.body as IdRow[])[0].id, productId: (product.body as IdRow).id };
  }

  async function rows(s: Shop): Promise<AccessRow[]> {
    return (await db.query<RowDataPacket[]>(
      `SELECT actorType, userId, resourceType, resourceId, detail, ip FROM customerdataaccess WHERE shopId = ? ORDER BY id`,
      [s.shopId],
    )) as AccessRow[];
  }

  it('logs an order detail view and a customer profile view, one row each, with user and IP', async () => {
    const before = (await rows(A)).length;
    await request(server()).get(`/orders/${orderId}`).set(auth(A)).expect(200);
    await request(server()).get(`/customers/${customerId}`).set(auth(A)).expect(200);
    const after = (await rows(A)).slice(before);
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({ actorType: 'staff', resourceType: 'order', resourceId: orderId });
    expect(after[1]).toMatchObject({ actorType: 'staff', resourceType: 'customer', resourceId: customerId });
    expect(after[0].userId).toBeGreaterThan(0);
    expect(after[0].ip).toMatch(/127\.0\.0\.1|::1/);
  });

  it('does not log list or kanban views', async () => {
    const before = (await rows(A)).length;
    await request(server()).get('/orders').set(auth(A)).expect(200);
    await request(server()).get('/customers').set(auth(A)).expect(200);
    expect((await rows(A)).length).toBe(before);
  });

  it('logs personal-data exports, not the others', async () => {
    const before = (await rows(A)).length;
    await request(server()).get('/exports/orders').set(auth(A)).expect(200);
    await request(server()).get('/exports/customers').set(auth(A)).expect(200);
    await request(server()).get('/exports/products').set(auth(A)).expect(200);
    const after = (await rows(A)).slice(before);
    expect(after.map((r) => [r.resourceType, r.detail])).toEqual([
      ['export', 'orders'],
      ['export', 'customers'],
    ]);
  });

  it('a refused or missing record is not logged, and nothing lands in another shop', async () => {
    const beforeA = (await rows(A)).length;
    const beforeB = (await rows(B)).length;
    await request(server()).get(`/orders/${orderId}`).set(auth(B)).expect(404);
    await request(server()).get(`/customers/${customerId}`).set(auth(B)).expect(404);
    expect((await rows(A)).length).toBe(beforeA);
    expect((await rows(B)).length).toBe(beforeB);
  });

  it('never stores the personal data itself', async () => {
    const all = await db.query<RowDataPacket[]>(`SELECT * FROM customerdataaccess WHERE shopId = ?`, [A.shopId]);
    const text = JSON.stringify(all);
    expect(text).not.toContain('Mona');
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('Secret Street');
  });

  it('the shop admin reads its own log, paginated and newest first; another shop sees none of it', async () => {
    const res = await request(server()).get('/customer-data-access?pageSize=2').set(auth(A)).expect(200);
    const body = res.body as { data: (AccessRow & { id: number; actorName: string | null })[]; total: number; pageSize: number };
    expect(body.pageSize).toBe(2);
    expect(body.data).toHaveLength(2);
    expect(body.total).toBeGreaterThanOrEqual(4);
    expect(body.data[0].id).toBeGreaterThan(body.data[1].id);
    expect(body.data[0].actorName).toBe('Access Admin');
    const other = await request(server()).get('/customer-data-access').set(auth(B)).expect(200);
    expect((other.body as { data: { resourceId: number | null }[] }).data.some((r) => r.resourceId === orderId)).toBe(false);
  });

  it('only an admin may read the log', async () => {
    await request(server()).post('/auth/branch-users').set(auth(A)).send({
      name: 'View Only', email: `cda-viewer-${runId}@test.com`, password: 'password123', role: 'viewer',
    }).expect(201);
    const login = await request(server()).post('/auth/login').send({ email: `cda-viewer-${runId}@test.com`, password: 'password123' }).expect(201);
    const viewer = (login.body as { accessToken: string }).accessToken;
    await request(server()).get('/customer-data-access').set({ Authorization: `Bearer ${viewer}` }).expect(403);
  });

  it('rows older than 12 months are purged; newer ones stay', async () => {
    await db.execute(
      `INSERT INTO customerdataaccess (shopId, actorType, userId, resourceType, resourceId, accessedAt) VALUES (?, 'staff', NULL, 'order', 1, ?), (?, 'staff', NULL, 'order', 2, ?)`,
      [A.shopId, new Date(Date.now() - 366 * 86_400_000), A.shopId, new Date(Date.now() - 300 * 86_400_000)],
    );
    await app.get(CustomerDataAccessService).purge();
    const left = await db.query<RowDataPacket[]>(
      `SELECT resourceId FROM customerdataaccess WHERE shopId = ? AND userId IS NULL ORDER BY resourceId`,
      [A.shopId],
    );
    expect(left.map((r) => Number(r.resourceId))).toEqual([2]);
  });
});
