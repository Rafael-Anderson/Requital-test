import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import type { RowDataPacket } from 'mysql2/promise';
import { verifySignupEmail } from './helpers/verify-signup-email';

interface AuthResponse {
  accessToken: string;
  devVerificationLink?: string;
}
interface IdRow {
  id: number;
}
interface OrderRow {
  id: number;
  status: string;
}
interface GeneralSummary {
  totalOrders: number;
  grandTotal: number;
  totalPayments: number;
  totalDeliveryFee: number;
}
interface GeneralOrderRow {
  id: number;
  shopOrderNumber: number;
  outletName: string;
  orderType: string | null;
  channel: string | null;
  paymentMethod: string | null;
  total: string;
}
interface GeneralOrdersBody {
  data: GeneralOrderRow[];
  total: number;
}
interface ProductSalesRow {
  productId: number;
  name: string;
  orderCount: number;
  totalQuantity: number;
  totalSalePrice: number;
  deliveryFee: number;
}
interface ProductSalesBody {
  data: ProductSalesRow[];
  total: number;
}
interface ExternalDeliveryRow {
  id: number;
  orderId: number;
  shopOrderNumber: number;
  currency: string;
  carrier: string;
  vehicleType: string | null;
  price: string;
  destination: string;
  status: string;
}
interface ExternalDeliveryListBody {
  data: ExternalDeliveryRow[];
  total: number;
}
interface OrderDetailRow {
  id: number;
  externaldelivery: ExternalDeliveryRow | null;
}

function body<T>(res: Response): T {
  return res.body as T;
}

describe('Reports (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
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
    db = app.get(DatabaseService);
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(slugPrefix: string) {
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Shop Admin',
        email: `${slugPrefix}-${runId}@test.com`,
        password: 'password123',
        shopName: `${slugPrefix} Shop`,
        subdomain: `${slugPrefix}-${runId}`,
      })
      .expect(201);
    const adminToken = body<AuthResponse>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );

    const outletsRes = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const outletAId = body<IdRow[]>(outletsRes)[0].id;
    await request(app.getHttpServer())
      .patch(`/outlets/${outletAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ active: true, pickupEnabled: true })
      .expect(200);
    const outletBRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Second Branch' })
      .expect(201);
    const outletBId = body<IdRow>(outletBRes).id;
    await request(app.getHttpServer())
      .patch(`/outlets/${outletBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ active: true, pickupEnabled: true })
      .expect(200);

    const collection = await request(app.getHttpServer())
      .post('/collections')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Flowers' })
      .expect(201);
    const productRes = await request(app.getHttpServer())
      .post('/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Rose Bouquet',
        price: 20,
        thumbnail: 'https://example.com/rose.jpg',
        sku: `ROSE-${slugPrefix}-${runId}`,
        collectionIds: [body<IdRow>(collection).id],
      })
      .expect(201);

    // Publishing requires meeting the readiness bar (outlet + product must
    // already exist — see ShopService.getPublishReadiness). Storefront order
    // creation then 404s for an unpublished shop (see
    // PublicService.assertPublished) — this suite creates storefront orders.
    await request(app.getHttpServer())
      .patch('/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ published: true })
      .expect(200);

    return {
      adminToken,
      outletAId,
      outletBId,
      productId: body<IdRow>(productRes).id,
      slug: `${slugPrefix}-${runId}`,
    };
  }

  function orderPayload(
    outletId: number,
    productId: number,
    quantity: number,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      customerName: 'Report Test Customer',
      customerPhone: '0501230001',
      customerAddress: 'Pickup',
      outletId,
      orderType: 'pickup',
      items: [{ productId, quantity }],
      ...overrides,
    };
  }

  describe('General Report: filters narrow results correctly, stat cards match manual sums', () => {
    it('summary and order list respect outlet, orderType, channel, dateRange, and status filters', async () => {
      const shop = await setupShop('general');

      // This test searches the order list by a bare order id (below), and
      // /reports/general/orders deliberately ORs `o.id = ?` with
      // `o.customerPhone LIKE '%search%'` so a merchant can search a partial
      // phone. With a NUMERIC fixture phone those two branches collide: when
      // the order id happens to be a substring of the phone, the phone branch
      // matches every order sharing that phone and "found exactly one" sees
      // all three instead.
      //
      // That is what broke CI on #141. CI's own order id is not in the log,
      // but the phone branch is the only path to Received: 3: the query is
      // shopId-scoped (so 3 is this shop's own three orders), customerName
      // holds no digits, and `o.id = ?` matches at most one row. Proven by
      // injection rather than inferred: forcing `order` AUTO_INCREMENT to
      // 23000 against the old fixture phone '0501230001' ('23000' is a
      // substring of it) reproduced this exact assertion failing with
      // Received: 3, while 24000 passed.
      //
      // It is a lottery weighted against a fresh CI database, where ids are
      // small enough to be short substrings (1, 12, 123, 1230, 23, 230, 2300,
      // 3000, 5, 50, 501 ... all match '0501230001'), and ANY change to how
      // many orders the suite inserts before this test reshuffles the draw.
      //
      // A digit-free phone removes the collision by construction, so the
      // search term can only ever match by id (the suite already does this in
      // order-notifications.e2e-spec.ts's 'not-a-real-number'). The guard
      // asserts the premise, so putting a numeric phone back here fails
      // immediately and loudly instead of going back to being a lottery.
      const searchSafePhone = 'report-filters-no-digits';
      expect(searchSafePhone).not.toMatch(/[0-9]/);

      const o1 = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          orderPayload(shop.outletAId, shop.productId, 2, {
            orderType: 'delivery',
            deliveryFee: 0,
            channel: 'Google Ads',
            customerPhone: searchSafePhone,
          }),
        )
        .expect(201);
      const o2 = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          orderPayload(shop.outletAId, shop.productId, 1, {
            orderType: 'pickup',
            deliveryFee: 0,
            channel: 'Manual',
            customerPhone: searchSafePhone,
          }),
        )
        .expect(201);
      const o3 = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          orderPayload(shop.outletBId, shop.productId, 3, {
            orderType: 'delivery',
            deliveryFee: 0,
            channel: 'Google Ads',
            customerPhone: searchSafePhone,
          }),
        )
        .expect(201);
      // Orders: o1=40 AED (2*20), o2=20 AED (1*20), o3=60 AED (3*20). Total 120.

      // No filters: all three.
      const all = await request(app.getHttpServer())
        .get('/reports/general/summary')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(all)).toEqual({
        totalOrders: 3,
        grandTotal: 120,
        totalPayments: 120,
        totalDeliveryFee: 0,
        otherCurrencies: [],
      });

      // Outlet filter.
      const byOutletA = await request(app.getHttpServer())
        .get(`/reports/general/summary?outletId=${shop.outletAId}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(byOutletA)).toEqual({
        totalOrders: 2,
        grandTotal: 60,
        totalPayments: 60,
        totalDeliveryFee: 0,
        otherCurrencies: [],
      });

      // Order type filter.
      const byType = await request(app.getHttpServer())
        .get('/reports/general/summary?orderType=pickup')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(byType).totalOrders).toBe(1);
      expect(body<GeneralSummary>(byType).grandTotal).toBe(20);

      // Channel filter.
      const byChannel = await request(app.getHttpServer())
        .get('/reports/general/summary?channel=Google Ads')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(byChannel).totalOrders).toBe(2);
      expect(body<GeneralSummary>(byChannel).grandTotal).toBe(100);

      // Date range: far future excludes everything, wide-open past includes everything.
      const future = await request(app.getHttpServer())
        .get('/reports/general/summary?dateFrom=2099-01-01')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(future).totalOrders).toBe(0);
      const past = await request(app.getHttpServer())
        .get('/reports/general/summary?dateFrom=2020-01-01')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(past).totalOrders).toBe(3);

      // Status filter: cancel o2, then confirm status=cancelled isolates it
      // and General Report's default (unfiltered) view still counts it —
      // no implicit cancelled-exclusion here, unlike Product Sale Report.
      await request(app.getHttpServer())
        .post(`/orders/${body<IdRow>(o2).id}/cancel`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(201);
      const cancelledOnly = await request(app.getHttpServer())
        .get('/reports/general/summary?status=cancelled')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(cancelledOnly)).toEqual({
        totalOrders: 1,
        grandTotal: 20,
        totalPayments: 20,
        totalDeliveryFee: 0,
        otherCurrencies: [],
      });
      const unfilteredAfterCancel = await request(app.getHttpServer())
        .get('/reports/general/summary')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(unfilteredAfterCancel).totalOrders).toBe(3);
      expect(body<GeneralSummary>(unfilteredAfterCancel).grandTotal).toBe(120);

      // Order list: the search box finds an order by the number the merchant
      // SEES (shopOrderNumber), not by the global id.
      // Make the global id and the per-shop number DIFFER on any database (on a
      // fresh one both are tiny and can coincide): give o1 a number no other
      // order in this shop has and that cannot equal any global id.
      const o1Number = 900001;
      await db.execute(
        `UPDATE \`order\` SET shopOrderNumber = ? WHERE id = ?`,
        [o1Number, body<IdRow>(o1).id],
      );
      const list = await request(app.getHttpServer())
        .get(`/reports/general/orders?search=${o1Number}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const listBody = body<GeneralOrdersBody>(list);
      // Only the `o.shopOrderNumber = ?` branch can have produced this row:
      // searchSafePhone has no digits for the LIKE branch to match.
      expect(listBody.total).toBe(1);
      expect(listBody.data[0].id).toBe(body<IdRow>(o1).id);
      expect(listBody.data[0].shopOrderNumber).toBe(o1Number);
      expect(listBody.data[0].outletName).toBeTruthy();

      // The global id is not a number the merchant has ever seen: it does not find
      // o1 (another order may legitimately own that number, so assert on o1 only).
      expect(body<IdRow>(o1).id).not.toBe(o1Number);
      const byGlobalId = await request(app.getHttpServer())
        .get(`/reports/general/orders?search=${body<IdRow>(o1).id}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<GeneralOrdersBody>(byGlobalId).data.map((r) => r.id),
      ).not.toContain(body<IdRow>(o1).id);

      // The orders list and the global search box follow the same rule.
      const ordersByNumber = await request(app.getHttpServer())
        .get(`/orders?search=${o1Number}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<{ data: IdRow[] }>(ordersByNumber).data.map((r) => r.id),
      ).toContain(body<IdRow>(o1).id);
      const ordersByGlobalId = await request(app.getHttpServer())
        .get(`/orders?search=${body<IdRow>(o1).id}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<{ data: IdRow[] }>(ordersByGlobalId).data.map((r) => r.id),
      ).not.toContain(body<IdRow>(o1).id);
      const globalSearch = await request(app.getHttpServer())
        .get(`/search?q=${o1Number}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<{ orders: IdRow[] }>(globalSearch).orders.map((r) => r.id),
      ).toContain(body<IdRow>(o1).id);
      const globalByGlobalId = await request(app.getHttpServer())
        .get(`/search?q=${body<IdRow>(o1).id}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<{ orders: IdRow[] }>(globalByGlobalId).orders.map((r) => r.id),
      ).not.toContain(body<IdRow>(o1).id);

      void o3;
    });

    // The other half of that OR, pinned on purpose: a numeric search is ALSO a
    // partial-phone search. That is a real merchant feature and not the bug
    // above - the bug was a fixture whose phone could satisfy it by accident.
    // Asserted by identity rather than by a count, so this test cannot itself
    // become an id-collision lottery.
    it('matches a partial customer phone, not just an exact order id', async () => {
      const shop = await setupShop('general-phone');

      const target = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          orderPayload(shop.outletAId, shop.productId, 1, {
            customerPhone: '0509876543',
          }),
        )
        .expect(201);
      const other = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          orderPayload(shop.outletAId, shop.productId, 1, {
            customerPhone: '0551112222',
          }),
        )
        .expect(201);

      const term = '98765';
      const targetId = body<IdRow>(target).id;
      const otherId = body<IdRow>(other).id;
      // Premise: the term is a fragment of the target's phone only, and is not
      // literally the other order's id (which would match by the id branch).
      expect('0509876543').toContain(term);
      expect('0551112222').not.toContain(term);
      expect(String(otherId)).not.toBe(term);

      const res = await request(app.getHttpServer())
        .get(`/reports/general/orders?search=${term}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const ids = body<GeneralOrdersBody>(res).data.map((r) => r.id);
      expect(ids).toContain(targetId);
      expect(ids).not.toContain(otherId);
    });

    it('paymentMode filter matches storefront-set order.paymentMethod', async () => {
      const shop = await setupShop('payment-mode');
      await request(app.getHttpServer())
        .patch(`/outlets/${shop.outletAId}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ pickupEnabled: true })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/public/${shop.slug}/orders`)
        .send({
          outletId: shop.outletAId,
          orderType: 'pickup',
          paymentMethod: 'cash_on_pickup',
          customerName: 'Storefront Customer',
          customerPhone: '0509990000',
          customerAddress: 'Pickup',
          items: [{ productId: shop.productId, quantity: 1 }],
        })
        .expect(201);

      const filtered = await request(app.getHttpServer())
        .get('/reports/general/summary?paymentMode=cash_on_pickup')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(filtered).totalOrders).toBe(1);

      const noMatch = await request(app.getHttpServer())
        .get('/reports/general/summary?paymentMode=card_online')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(noMatch).totalOrders).toBe(0);
    });
  });

  describe('Product Sale Report: aggregates correctly, excludes cancelled orders', () => {
    it('sums quantity/sale price across multiple orders and drops a cancelled one from the total', async () => {
      const shop = await setupShop('product-sales');

      const o1 = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 2))
        .expect(201);
      const o2 = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletBId, shop.productId, 3))
        .expect(201);
      // 2 + 1 + 3 = 6 units across 3 orders before any cancellation.

      const beforeCancel = await request(app.getHttpServer())
        .get('/reports/product-sales')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const rowBefore = body<ProductSalesBody>(beforeCancel).data.find(
        (r) => r.productId === shop.productId,
      )!;
      expect(rowBefore.orderCount).toBe(3);
      expect(rowBefore.totalQuantity).toBe(6);
      expect(rowBefore.totalSalePrice).toBe(120); // 6 * 20 AED
      expect(rowBefore.deliveryFee).toBe(0);
      void o1;

      // Cancel the 1-unit order — must drop out of the aggregate entirely.
      await request(app.getHttpServer())
        .post(`/orders/${body<IdRow>(o2).id}/cancel`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(201);

      const afterCancel = await request(app.getHttpServer())
        .get('/reports/product-sales')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const rowAfter = body<ProductSalesBody>(afterCancel).data.find(
        (r) => r.productId === shop.productId,
      )!;
      expect(rowAfter.orderCount).toBe(2);
      expect(rowAfter.totalQuantity).toBe(5); // 2 + 3, the cancelled order's 1 excluded
      expect(rowAfter.totalSalePrice).toBe(100);
    });

    it('search matches by product name; sorting by totalSalePrice orders the higher earner first', async () => {
      const shop = await setupShop('product-sort');
      const collection = await request(app.getHttpServer())
        .post('/collections')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ name: 'Second Collection' })
        .expect(201);
      const secondProduct = await request(app.getHttpServer())
        .post('/products')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({
          // Name carries runId so the search term below cannot be matched by
          // a product some future edit adds to setupShop. 'Cheap' alone was a
          // literal against a LIKE'd column - the same shape as the order-id
          // collision fixed in #142, just with a word instead of a number.
          name: `Cheap-${runId} Filler`,
          price: 5,
          thumbnail: 'https://example.com/filler.jpg',
          sku: `FILLER-${runId}`,
          collectionIds: [body<IdRow>(collection).id],
        })
        .expect(201);
      const secondProductId = body<IdRow>(secondProduct).id;

      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 10)) // 200 AED
        .expect(201);
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, secondProductId, 1)) // 5 AED
        .expect(201);

      const sorted = await request(app.getHttpServer())
        .get('/reports/product-sales?sortBy=totalSalePrice&sortDir=desc')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const rows = body<ProductSalesBody>(sorted).data;
      expect(rows[0].productId).toBe(shop.productId);

      const searched = await request(app.getHttpServer())
        .get(`/reports/product-sales?search=Cheap-${runId}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const searchRows = body<ProductSalesBody>(searched).data;
      expect(searchRows).toHaveLength(1);
      expect(searchRows[0].productId).toBe(secondProductId);
    });
  });

  describe('multi-tenant isolation', () => {
    it("shop A's reports never include shop B's orders or products, even with identical data shapes", async () => {
      const shopA = await setupShop('iso-a');
      const shopB = await setupShop('iso-b');

      const orderA = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .send(orderPayload(shopA.outletAId, shopA.productId, 1))
        .expect(201);
      const orderB = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shopB.adminToken}`)
        .send(orderPayload(shopB.outletAId, shopB.productId, 100)) // deliberately huge, would visibly skew shop A's totals if leaked
        .expect(201);

      const summaryA = await request(app.getHttpServer())
        .get('/reports/general/summary')
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(summaryA).totalOrders).toBe(1);
      expect(body<GeneralSummary>(summaryA).grandTotal).toBe(20); // 1 * 20, not inflated by shop B's 100-unit order

      const ordersA = await request(app.getHttpServer())
        .get('/reports/general/orders')
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .expect(200);
      const idsA = body<GeneralOrdersBody>(ordersA).data.map((o) => o.id);
      expect(idsA).toContain(body<OrderRow>(orderA).id);
      expect(idsA).not.toContain(body<OrderRow>(orderB).id);

      const productsA = await request(app.getHttpServer())
        .get('/reports/product-sales')
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .expect(200);
      const productIdsA = body<ProductSalesBody>(productsA).data.map(
        (p) => p.productId,
      );
      expect(productIdsA).toContain(shopA.productId);
      expect(productIdsA).not.toContain(shopB.productId);
    });
  });

  describe('permission boundary: reports are admin-only', () => {
    it('a branch user gets 403 on every reports endpoint; the admin gets 200', async () => {
      const shop = await setupShop('perm');
      await request(app.getHttpServer())
        .post('/auth/branch-users')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({
          name: 'Branch Employee',
          email: `reports-branch-${runId}@test.com`,
          password: 'password123',
          outletId: shop.outletAId,
        })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `reports-branch-${runId}@test.com`,
          password: 'password123',
        })
        .expect(201);
      const branchToken = body<AuthResponse>(login).accessToken;

      await request(app.getHttpServer())
        .get('/reports/general/summary')
        .set('Authorization', `Bearer ${branchToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/reports/general/orders')
        .set('Authorization', `Bearer ${branchToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/reports/product-sales')
        .set('Authorization', `Bearer ${branchToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/reports/general/summary')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
    });
  });

  describe('Monthly Report: month resolves to the correct date range, reusing General Report logic', () => {
    it('excludes an order backdated outside the selected month and includes it when that month is selected instead', async () => {
      const shop = await setupShop('monthly');
      const oThisMonth = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      const oOtherMonth = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);

      const now = new Date();
      // Mid-month, 2 months back — far enough from "now" that this can
      // never accidentally land in the current month regardless of today's
      // date, without the day-of-month rollover issues subtracting months
      // naively from "now" can hit near a month boundary.
      const otherMonthDate = new Date(
        now.getFullYear(),
        now.getMonth() - 2,
        15,
      );
      await db.execute(`UPDATE \`order\` SET createdAt = ? WHERE id = ?`, [
        otherMonthDate,
        body<IdRow>(oOtherMonth).id,
      ]);

      const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const otherMonthKey = `${otherMonthDate.getFullYear()}-${String(otherMonthDate.getMonth() + 1).padStart(2, '0')}`;

      const summaryThisMonth = await request(app.getHttpServer())
        .get(`/reports/monthly/summary?month=${thisMonthKey}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(summaryThisMonth).totalOrders).toBe(1);

      const ordersThisMonth = await request(app.getHttpServer())
        .get(`/reports/monthly/orders?month=${thisMonthKey}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const idsThisMonth = body<GeneralOrdersBody>(ordersThisMonth).data.map(
        (o) => o.id,
      );
      expect(idsThisMonth).toContain(body<IdRow>(oThisMonth).id);
      expect(idsThisMonth).not.toContain(body<IdRow>(oOtherMonth).id);

      const summaryOtherMonth = await request(app.getHttpServer())
        .get(`/reports/monthly/summary?month=${otherMonthKey}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(summaryOtherMonth).totalOrders).toBe(1);

      const ordersOtherMonth = await request(app.getHttpServer())
        .get(`/reports/monthly/orders?month=${otherMonthKey}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const idsOtherMonth = body<GeneralOrdersBody>(ordersOtherMonth).data.map(
        (o) => o.id,
      );
      expect(idsOtherMonth).toContain(body<IdRow>(oOtherMonth).id);
      expect(idsOtherMonth).not.toContain(body<IdRow>(oThisMonth).id);
    });

    it('applies the same non-date filters as General Report (outlet)', async () => {
      const shop = await setupShop('monthly-filter');
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletBId, shop.productId, 1))
        .expect(201);

      const now = new Date();
      const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const filtered = await request(app.getHttpServer())
        .get(
          `/reports/monthly/summary?month=${thisMonthKey}&outletId=${shop.outletAId}`,
        )
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<GeneralSummary>(filtered).totalOrders).toBe(1);
    });

    it('rejects a malformed month value', async () => {
      const shop = await setupShop('monthly-bad');
      await request(app.getHttpServer())
        .get('/reports/monthly/summary?month=not-a-month')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(400);
    });
  });

  describe('External Delivery: manual courier logging + report', () => {
    it('logs, updates, and reports an external delivery; a second log attempt on the same order is rejected', async () => {
      const shop = await setupShop('extdelivery');
      const order = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(
          // Digit-free phone: the search below must match by order number only.
          orderPayload(shop.outletAId, shop.productId, 1, {
            customerPhone: 'extdelivery-no-digits',
          }),
        )
        .expect(201);
      const orderId = body<IdRow>(order).id;

      const created = await request(app.getHttpServer())
        .post(`/orders/${orderId}/external-delivery`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({
          carrier: 'Careem',
          vehicleType: 'Bike',
          price: 15,
          destination: 'Downtown Dubai',
        })
        .expect(201);
      expect(body<ExternalDeliveryRow>(created).status).toBe('pending');

      // One record per order — a second attempt is rejected, not silently
      // overwritten or duplicated.
      await request(app.getHttpServer())
        .post(`/orders/${orderId}/external-delivery`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ carrier: 'Talabat', price: 20, destination: 'Downtown Dubai' })
        .expect(409);

      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/external-delivery`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ status: 'delivered' })
        .expect(200);

      // Surfaced on the order detail fetch (OrderDetailModal's data source).
      const detail = await request(app.getHttpServer())
        .get(`/orders/${orderId}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(body<OrderDetailRow>(detail).externaldelivery?.status).toBe(
        'delivered',
      );
      expect(body<OrderDetailRow>(detail).externaldelivery?.carrier).toBe(
        'Careem',
      );

      const report = await request(app.getHttpServer())
        .get('/reports/external-delivery')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const row = body<ExternalDeliveryListBody>(report).data.find(
        (r) => r.orderId === orderId,
      )!;
      expect(row.carrier).toBe('Careem');
      expect(row.vehicleType).toBe('Bike');
      expect(Number(row.price)).toBe(15);
      expect(row.status).toBe('delivered');
      expect(row.currency).toBe('AED');

      // The list carries the per-shop number the merchant sees, and the
      // search box finds the row by THAT number, not by the global id.
      const orderRow = await db.query<RowDataPacket[]>(
        `SELECT shopOrderNumber FROM \`order\` WHERE id = ?`,
        [orderId],
      );
      const shopOrderNumber = orderRow[0].shopOrderNumber as number;
      expect(row.shopOrderNumber).toBe(shopOrderNumber);
      const bySearch = await request(app.getHttpServer())
        .get(`/reports/external-delivery?search=${shopOrderNumber}`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      expect(
        body<ExternalDeliveryListBody>(bySearch).data.map((r) => r.orderId),
      ).toContain(orderId);
    });

    // Logging (POST) stays admin-only, unchanged. The report (GET) was
    // deliberately widened to branch/order_manager (see
    // ReportsController's method-level @Roles override, Orders >
    // External Delivery tab) — this also proves the accompanying
    // outlet-scoping fix (ReportsService.listExternalDeliveries now runs
    // its outletId through resolveOutletFilter): a branch user pinned to
    // outletA must never see outletB's delivery, even though
    // buildOrderWhere itself has no such auto-scoping built in.
    it('logging stays admin-only (403 for branch); the report is readable by branch but stays scoped to their own outlet', async () => {
      const shop = await setupShop('extdelivery-perm');
      const orderA = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      const orderAId = body<IdRow>(orderA).id;
      const orderB = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletBId, shop.productId, 1))
        .expect(201);
      const orderBId = body<IdRow>(orderB).id;

      await request(app.getHttpServer())
        .post(`/orders/${orderAId}/external-delivery`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ carrier: 'Careem A', price: 15, destination: 'Downtown Dubai' })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/orders/${orderBId}/external-delivery`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ carrier: 'Careem B', price: 25, destination: 'Marina' })
        .expect(201);

      await request(app.getHttpServer())
        .post('/auth/branch-users')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({
          name: 'Branch Employee',
          email: `extdelivery-branch-${runId}@test.com`,
          password: 'password123',
          outletId: shop.outletAId,
        })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `extdelivery-branch-${runId}@test.com`,
          password: 'password123',
        })
        .expect(201);
      const branchToken = body<AuthResponse>(login).accessToken;

      // Logging is still admin-only.
      await request(app.getHttpServer())
        .post(`/orders/${orderAId}/external-delivery`)
        .set('Authorization', `Bearer ${branchToken}`)
        .send({ carrier: 'Careem', price: 15, destination: 'Downtown Dubai' })
        .expect(403);

      // The report itself is now readable...
      const report = await request(app.getHttpServer())
        .get('/reports/external-delivery')
        .set('Authorization', `Bearer ${branchToken}`)
        .expect(200);
      const carriers = body<ExternalDeliveryListBody>(report).data.map(
        (r) => r.carrier,
      );
      // ...but scoped to the branch's own outlet — the sibling outlet's
      // delivery must never leak in, even though the branch user never
      // supplied an outletId filter of their own.
      expect(carriers).toContain('Careem A');
      expect(carriers).not.toContain('Careem B');
    });

    it("a shop cannot log an external delivery on another shop's order, and never sees it in its own report", async () => {
      const shopA = await setupShop('extdelivery-iso-a');
      const shopB = await setupShop('extdelivery-iso-b');
      const orderB = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shopB.adminToken}`)
        .send(orderPayload(shopB.outletAId, shopB.productId, 1))
        .expect(201);
      const orderBId = body<IdRow>(orderB).id;

      // Shop A's admin guessing shop B's order id gets 404, not a
      // cross-tenant write.
      await request(app.getHttpServer())
        .post(`/orders/${orderBId}/external-delivery`)
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .send({ carrier: 'Careem', price: 15, destination: 'Somewhere' })
        .expect(404);

      await request(app.getHttpServer())
        .post(`/orders/${orderBId}/external-delivery`)
        .set('Authorization', `Bearer ${shopB.adminToken}`)
        .send({ carrier: 'Careem', price: 15, destination: 'Somewhere' })
        .expect(201);

      const reportA = await request(app.getHttpServer())
        .get('/reports/external-delivery')
        .set('Authorization', `Bearer ${shopA.adminToken}`)
        .expect(200);
      expect(
        body<ExternalDeliveryListBody>(reportA).data.map((r) => r.orderId),
      ).not.toContain(orderBId);
    });
  });

  // NOV-12 prep-time truth. The measurement comes from auditlog rows written
  // by the status endpoint - there are no per-status timestamp columns - so
  // this drives a real order through the real transitions rather than
  // inserting log rows by hand.
  describe('Prep Time Report: measures real status transitions', () => {
    interface PrepTimeBody {
      configured: {
        deliveryPreparationTimeMinutes: number;
        pickupPreparationTimeMinutes: number;
      };
      ordersConsidered: number;
      ordersMeasured: number;
      buckets: {
        outletId: number;
        outletName: string;
        dayOfWeek: number;
        orderCount: number;
        medianMinutes: number;
        handsOnMedianMinutes: number | null;
      }[];
    }

    it('measures an order that went confirmed -> preparing -> out_for_delivery, and ignores one that did not', async () => {
      const shop = await setupShop('prep-time');
      await request(app.getHttpServer())
        .patch('/shop')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ deliveryPreparationTimeMinutes: 45 })
        .expect(200);

      const measured = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      const measuredId = body<IdRow>(measured).id;

      for (const status of ['confirmed', 'preparing', 'out_for_delivery']) {
        await request(app.getHttpServer())
          .patch(`/orders/${measuredId}/status`)
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .send({ status })
          .expect(200);
      }

      // Confirmed only: no out_for_delivery, so no span to measure.
      const unfinished = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/orders/${body<IdRow>(unfinished).id}/status`)
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send({ status: 'confirmed' })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get('/reports/prep-time')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(200);
      const report = body<PrepTimeBody>(res);

      expect(report.configured.deliveryPreparationTimeMinutes).toBe(45);
      expect(report.ordersConsidered).toBe(2);
      // Only the finished one is measurable; the gap between these two
      // numbers is what tells a merchant the sample is partial.
      expect(report.ordersMeasured).toBe(1);
      expect(report.buckets).toHaveLength(1);
      expect(report.buckets[0].outletId).toBe(shop.outletAId);
      expect(report.buckets[0].orderCount).toBe(1);
      // The transitions happen within the same second in a test, so the span
      // is ~0 - what matters is that it was measured at all, and that the
      // hands-on leg was captured separately.
      expect(report.buckets[0].medianMinutes).toBeGreaterThanOrEqual(0);
      expect(report.buckets[0].handsOnMedianMinutes).not.toBeNull();
    });

    it('scopes to one shop and honours the outlet filter', async () => {
      const shop = await setupShop('prep-scope');
      const other = await setupShop('prep-other');

      for (const s of [shop, other]) {
        const created = await request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${s.adminToken}`)
          .send(orderPayload(s.outletAId, s.productId, 1))
          .expect(201);
        for (const status of ['confirmed', 'preparing', 'out_for_delivery']) {
          await request(app.getHttpServer())
            .patch(`/orders/${body<IdRow>(created).id}/status`)
            .set('Authorization', `Bearer ${s.adminToken}`)
            .send({ status })
            .expect(200);
        }
      }

      const mine = body<PrepTimeBody>(
        await request(app.getHttpServer())
          .get('/reports/prep-time')
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .expect(200),
      );
      expect(mine.ordersMeasured).toBe(1);
      expect(mine.buckets.every((b) => b.outletId === shop.outletAId)).toBe(
        true,
      );

      // An outlet with no orders yields no buckets rather than a zero row.
      const otherOutlet = body<PrepTimeBody>(
        await request(app.getHttpServer())
          .get(`/reports/prep-time?outletId=${shop.outletBId}`)
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .expect(200),
      );
      expect(otherOutlet.buckets).toHaveLength(0);
      expect(otherOutlet.ordersMeasured).toBe(0);
    });
  });

  // Part A: cost captured at order time, and the margin built from it.
  describe('Margin Report: costs are captured at order time, not read now', () => {
    interface MarginSummaryBody {
      revenue: number;
      cost: number;
      margin: number;
      marginPercent: number | null;
      linesCosted: number;
      linesWithoutCost: number;
    }
    interface MarginRow {
      key: string | number | null;
      label: string;
      revenue: number;
      cost: number;
      margin: number;
      marginPercent: number | null;
      linesWithoutCost: number;
    }

    async function setCost(
      adminToken: string,
      productId: number,
      costPrice: number,
    ) {
      await request(app.getHttpServer())
        .patch(`/products/${productId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ costPrice })
        .expect(200);
    }

    // THE test this whole column exists for. Two orders for the same product
    // either side of a cost change must carry two different captured costs,
    // and the first one must not move when the cost changes underneath it.
    it('captures the cost as it stood at each order, and never rewrites it', async () => {
      const shop = await setupShop('margin-capture');
      await setCost(shop.adminToken, shop.productId, 5);

      const cheap = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);

      await setCost(shop.adminToken, shop.productId, 9);

      const dear = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);

      const costOf = async (orderId: number) => {
        const rows = await db.query<
          (RowDataPacket & {
            unitCost: string | null;
            unitCostCurrency: string;
          })[]
        >(
          'SELECT unitCost, unitCostCurrency FROM orderitem WHERE orderId = ?',
          [orderId],
        );
        return rows[0];
      };

      const first = await costOf(body<IdRow>(cheap).id);
      const second = await costOf(body<IdRow>(dear).id);
      expect(Number(first.unitCost)).toBe(5);
      expect(Number(second.unitCost)).toBe(9);
      // The currency marker is populated for every new row even though the
      // app is single-currency today.
      expect(first.unitCostCurrency).toBe('AED');

      // Change it a third time: the two captured rows must be untouched.
      await setCost(shop.adminToken, shop.productId, 100);
      expect(Number((await costOf(body<IdRow>(cheap).id)).unitCost)).toBe(5);
      expect(Number((await costOf(body<IdRow>(dear).id)).unitCost)).toBe(9);
    });

    it('computes margin from the captured cost', async () => {
      const shop = await setupShop('margin-math');
      await setCost(shop.adminToken, shop.productId, 8);
      // setupShop's product sells at 20; 2 units => revenue 40, cost 16.
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 2))
        .expect(201);

      const summary = body<MarginSummaryBody>(
        await request(app.getHttpServer())
          .get('/reports/margin/summary')
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .expect(200),
      );
      expect(summary.revenue).toBe(40);
      expect(summary.cost).toBe(16);
      expect(summary.margin).toBe(24);
      expect(summary.marginPercent).toBe(60);
      expect(summary.linesCosted).toBe(1);
      expect(summary.linesWithoutCost).toBe(0);

      const byProduct = body<MarginRow[]>(
        await request(app.getHttpServer())
          .get('/reports/margin/breakdown?dimension=product')
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .expect(200),
      );
      expect(byProduct).toHaveLength(1);
      expect(byProduct[0].margin).toBe(24);
    });

    // A product with no cost set is the common case on real data. It must be
    // reported as uncosted, never folded in as zero cost / 100% margin.
    it('excludes uncosted lines from the maths and counts them instead', async () => {
      const shop = await setupShop('margin-uncosted');
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);

      const summary = body<MarginSummaryBody>(
        await request(app.getHttpServer())
          .get('/reports/margin/summary')
          .set('Authorization', `Bearer ${shop.adminToken}`)
          .expect(200),
      );
      expect(summary.linesWithoutCost).toBe(1);
      expect(summary.linesCosted).toBe(0);
      expect(summary.revenue).toBe(0);
      // Not 100, and not 0: there is nothing to measure.
      expect(summary.marginPercent).toBeNull();
    });

    it('groups by every supported dimension and stays shop-scoped', async () => {
      const shop = await setupShop('margin-dims');
      const other = await setupShop('margin-other');
      await setCost(shop.adminToken, shop.productId, 4);
      await setCost(other.adminToken, other.productId, 4);
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .send(orderPayload(shop.outletAId, shop.productId, 1))
        .expect(201);
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${other.adminToken}`)
        .send(orderPayload(other.outletAId, other.productId, 3))
        .expect(201);

      for (const dimension of [
        'product',
        'collection',
        'channel',
        'outlet',
        'order',
      ]) {
        const rows = body<MarginRow[]>(
          await request(app.getHttpServer())
            .get(`/reports/margin/breakdown?dimension=${dimension}`)
            .set('Authorization', `Bearer ${shop.adminToken}`)
            .expect(200),
        );
        // 1 unit at 20, cost 4 -> margin 16. The other shop's 3-unit order
        // must not appear in any grouping.
        const total = rows.reduce((sum, r) => sum + r.margin, 0);
        expect(total).toBe(16);
      }
    });

    it('rejects an unknown dimension rather than falling back silently', async () => {
      const shop = await setupShop('margin-baddim');
      await request(app.getHttpServer())
        .get('/reports/margin/breakdown?dimension=; DROP TABLE orderitem')
        .set('Authorization', `Bearer ${shop.adminToken}`)
        .expect(400);
    });
  });
});
