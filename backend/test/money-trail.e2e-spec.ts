import 'dotenv/config';
import request from 'supertest';
import type { RowDataPacket } from 'mysql2/promise';
import { PaymentProviderRegistry } from '../src/payments/payment-provider.registry';
import { PaymentsService } from '../src/payments/payments.service';
import type {
  CheckoutSession,
  CreateCheckoutSessionParams,
  PaymentProvider,
  RefundPaymentParams,
} from '../src/payments/payment-provider.interface';
import { registerCustomer } from './helpers/customer-session';
import { bootApp, makeFixtures, body } from './helpers/w5-fixture';

jest.setTimeout(240000);

// A gateway that keeps books, as a real one does: what it took, what it gave back, the same
// idempotency key never paid twice, never more given back than was taken, and never in
// another currency than the charge. Nothing leaves this process.
class BookkeepingGateway implements PaymentProvider {
  sessions: CreateCheckoutSessionParams[] = [];
  taken = new Map<string, { amount: number; currency: string }>();
  givenBack = new Map<string, { charge: string; amount: number }>();
  refuse = false;
  loseAnswer = false;
  constructor(readonly name: string) {}
  isUsable() {
    return true;
  }
  createCheckoutSession(p: CreateCheckoutSessionParams) {
    this.sessions.push(p);
    return Promise.resolve<CheckoutSession>({
      checkoutUrl: `https://gateway.example/${this.name}/${this.sessions.length}`,
      providerReference: `s_${this.name}_${p.orderId}_${this.sessions.length}`,
    });
  }
  parseWebhookEvent() {
    return null;
  }
  back(charge: string) {
    return [...this.givenBack.values()]
      .filter((r) => r.charge === charge)
      .reduce((sum, r) => Math.round((sum + r.amount) * 1000) / 1000, 0);
  }
  refundPayment(p: RefundPaymentParams) {
    const key = p.idempotencyKey!;
    if (this.refuse) return Promise.reject(new Error('gateway said no'));
    const charge = this.taken.get(p.chargeReference);
    if (!charge) return Promise.reject(new Error('no such charge'));
    if (charge.currency !== p.currency)
      return Promise.reject(new Error('wrong currency'));
    if (!this.givenBack.has(key)) {
      if (this.back(p.chargeReference) + p.amount > charge.amount + 1e-9)
        return Promise.reject(new Error('more than was paid'));
      this.givenBack.set(key, { charge: p.chargeReference, amount: p.amount });
    }
    if (this.loseAnswer) return Promise.reject(new Error('timed out'));
    return Promise.resolve({
      providerReference: `r_${key.slice(0, 12)}`,
      status: 'completed' as const,
    });
  }
}

interface MoneyBack {
  currency: string;
  owed: string;
  paid: string | null;
  costsNow: string;
  gateway: string | null;
  given: { amount: string; status: string }[];
}

const ONLINE = ['stripe', 'nomod', 'paypal', 'tabby', 'tamara'] as const;

describe('Follow the money, one payment method at a time (e2e)', () => {
  let app: Awaited<ReturnType<typeof bootApp>>['app'];
  let db: Awaited<ReturnType<typeof bootApp>>['db'];
  let f: ReturnType<typeof makeFixtures>;
  let gateways: Record<(typeof ONLINE)[number], BookkeepingGateway>;

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    f = makeFixtures(app, db);
    const registry = app.get(PaymentProviderRegistry);
    gateways = {} as typeof gateways;
    for (const name of ONLINE) {
      gateways[name] = new BookkeepingGateway(name);
      registry.register(gateways[name]);
    }
  });
  afterAll(async () => {
    // Nothing here may be asked about by the reconciliation sweep of a later spec.
    await db.execute(
      `UPDATE \`order\` o JOIN shop s ON s.id = o.shopId
          SET o.paymentSessionId = NULL, o.paymentSessionGateway = NULL
        WHERE s.subdomain LIKE ?`,
      [`%-${f.runId}`],
    );
    await app.close();
  });
  beforeEach(() => {
    for (const g of Object.values(gateways)) {
      g.refuse = false;
      g.loseAnswer = false;
    }
  });

  type Shop = Awaited<ReturnType<typeof f.setupShop>>;

  async function openShop(prefix: string, currency?: string, price = 100) {
    const shop = await f.setupShop(prefix);
    if (currency) await f.setShop(shop, { currency });
    const product = await f.stockedProduct(shop, 50, { price });
    await f.publish(shop);
    return { shop, product };
  }

  async function useGateway(shop: Shop, name: string) {
    await db.execute(
      `INSERT INTO shoppaymentprovider (shopId, provider, enabled, updatedAt) VALUES (?, ?, 1, NOW(3))
       ON DUPLICATE KEY UPDATE enabled = 1`,
      [shop.shopId, name],
    );
    if (name === 'nomod' || name === 'stripe')
      await db.execute(`UPDATE shop SET paymentGateway = ? WHERE id = ?`, [
        name,
        shop.shopId,
      ]);
  }

  async function buy(
    shop: Shop,
    productId: number,
    quantity: number,
    paymentMethod: string,
    extra: Record<string, unknown> = {},
  ) {
    const res = await f.storefrontOrderRaw(shop, [{ productId, quantity }], {
      paymentMethod,
      ...extra,
    });
    expect([res.status, body<{ message?: string }>(res).message]).toEqual([
      201,
      undefined,
    ]);
    return body<{ order: { id: number } }>(res).order.id;
  }

  // The gateway takes what the last session asked for and tells us.
  async function pay(
    gateway: BookkeepingGateway,
    orderId: number,
    session?: CreateCheckoutSessionParams,
  ) {
    const asked =
      session ?? gateway.sessions.filter((s) => s.orderId === orderId).at(-1)!;
    const charge = `ch_${gateway.name}_${orderId}`;
    gateway.taken.set(charge, {
      amount: asked.amount,
      currency: asked.currency,
    });
    await app
      .get(PaymentsService)
      .applyWebhookResult(gateway.name, gateway.name, {
        providerReference: `ev_${gateway.name}_${orderId}`,
        orderId,
        status: 'paid',
        chargeReference: charge,
      });
    return charge;
  }

  const moneyBack = async (shop: Shop, orderId: number) =>
    body<MoneyBack>(
      await request(f.http())
        .get(`/orders/${orderId}/money-back`)
        .set(f.auth(shop))
        .expect(200),
    );
  const give = (
    shop: Shop,
    orderId: number,
    amount: string,
    how: 'gateway' | 'by_hand' = 'gateway',
  ) =>
    request(f.http())
      .post(`/orders/${orderId}/money-back`)
      .set(f.auth(shop))
      .send({
        amount,
        how,
        ...(how === 'by_hand' && { note: 'cash at the till' }),
      });
  async function sendBack(shop: Shop, orderId: number, quantity: number) {
    const [line] = await f.orderItems(orderId);
    return request(f.http())
      .post(`/orders/${orderId}/returns`)
      .set(f.auth(shop))
      .send({
        reason: 'damaged',
        items: [{ orderItemId: line.id as number, quantity }],
      })
      .expect(201);
  }
  const summary = async (shop: Shop) =>
    body<{ totalOrders: number; grandTotal: number }>(
      await request(f.http())
        .get('/reports/general/summary')
        .set(f.auth(shop))
        .expect(200),
    );
  const one = async (sql: string, params: (string | number)[]) =>
    Number((await db.query<RowDataPacket[]>(sql, params))[0].v);
  const cardBalance = (id: number) =>
    one(`SELECT remainingBalance AS v FROM giftcard WHERE id = ?`, [id]);
  const credit = (customerId: number) =>
    one(
      `SELECT COALESCE(SUM(amount), 0) AS v FROM storecreditentry WHERE customerId = ?`,
      [customerId],
    );

  // Every place that states an amount for this order must tell the same story.
  async function checkBooks(
    orderId: number,
    charge: string,
    g: BookkeepingGateway,
  ) {
    const taken = g.taken.get(charge)!.amount;
    const row = await f.orderRow(orderId);
    expect(Number(row.paidAmount)).toBe(taken);
    expect(
      await one(
        `SELECT SUM(amount) AS v FROM paymenttransaction WHERE orderId = ? AND status = 'paid'`,
        [orderId],
      ),
    ).toBe(taken);
    const recorded =
      (await one(
        `SELECT COALESCE(SUM(refundAmount - giftCardRefundAmount - storeCreditRefundAmount), 0) AS v
           FROM orderreturn WHERE orderId = ? AND refundMethod = 'provider'`,
        [orderId],
      )) +
      (await one(
        `SELECT COALESCE(SUM(amount), 0) AS v FROM ordermoneyback WHERE orderId = ? AND status = 'completed'`,
        [orderId],
      ));
    expect(g.back(charge)).toBeCloseTo(recorded, 3);
    return { taken, back: g.back(charge) };
  }

  describe.each(ONLINE)('%s', (name) => {
    const method = name === 'stripe' || name === 'nomod' ? 'card_online' : name;

    it('paid, part of it returned, then all of it returned', async () => {
      const g = gateways[name];
      const { shop, product } = await openShop(`mt-ret-${name}`);
      await useGateway(shop, name);
      const orderId = await buy(shop, product.id, 3, method);
      const charge = await pay(g, orderId);
      expect((await f.orderRow(orderId)).paymentStatus).toBe('paid');
      await f.advance(shop, orderId, 'delivered');

      await sendBack(shop, orderId, 1);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 300,
        back: 100,
      });
      expect((await f.orderRow(orderId)).paymentStatus).toBe('paid');

      await sendBack(shop, orderId, 2);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 300,
        back: 300,
      });
      expect((await f.orderRow(orderId)).paymentStatus).toBe('refunded');
      // A return is not also "owed back" a second time.
      expect((await moneyBack(shop, orderId)).owed).toBe('0.00');
    });

    it('paid, edited down, the difference given back once, then cancelled and the rest given back', async () => {
      const g = gateways[name];
      const { shop, product } = await openShop(`mt-can-${name}`);
      await useGateway(shop, name);
      const orderId = await buy(shop, product.id, 3, method);
      const charge = await pay(g, orderId);

      await f
        .editItems(shop, orderId, [{ productId: product.id, quantity: 2 }])
        .expect(200);
      // Shown, never sent by itself.
      expect(await moneyBack(shop, orderId)).toMatchObject({
        owed: '100.00',
        paid: '300.00',
        costsNow: '200.00',
        gateway: name,
        given: [],
      });
      expect(g.back(charge)).toBe(0);

      // Two people press the button together: one refund.
      const both = await Promise.all([
        give(shop, orderId, '100.00'),
        give(shop, orderId, '100.00'),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 300,
        back: 100,
      });
      expect((await moneyBack(shop, orderId)).owed).toBe('0.00');
      expect((await f.orderRow(orderId)).paymentStatus).toBe('paid');
      expect((await summary(shop)).grandTotal).toBe(200);

      await f.cancelOrder(shop, orderId).expect(201);
      expect(await moneyBack(shop, orderId)).toMatchObject({
        owed: '200.00',
        costsNow: '0.00',
      });
      expect(g.back(charge)).toBe(100);
      await give(shop, orderId, '200.00').expect(201);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 300,
        back: 300,
      });
      expect((await f.orderRow(orderId)).paymentStatus).toBe('refunded');
      await give(shop, orderId, '200.00').expect(409);
    });
  });

  it('a refund the gateway refused, or never answered, is still owed and never paid twice', async () => {
    const g = gateways.stripe;
    const { shop, product } = await openShop('mt-fail');
    await useGateway(shop, 'stripe');
    const orderId = await buy(shop, product.id, 2, 'card_online');
    const charge = await pay(g, orderId);
    await f
      .editItems(shop, orderId, [{ productId: product.id, quantity: 1 }])
      .expect(200);

    g.refuse = true;
    await give(shop, orderId, '100.00').expect(400);
    expect(await moneyBack(shop, orderId)).toMatchObject({
      owed: '100.00',
      given: [{ amount: '100.00', status: 'failed' }],
    });
    // It went through, but the answer was lost.
    g.refuse = false;
    g.loseAnswer = true;
    await give(shop, orderId, '100.00').expect(400);
    expect(g.back(charge)).toBe(100);
    g.loseAnswer = false;
    await give(shop, orderId, '100.00').expect(201);
    expect(g.back(charge)).toBe(100);
    expect(await moneyBack(shop, orderId)).toMatchObject({
      owed: '0.00',
      given: [{ amount: '100.00', status: 'completed' }],
    });
    // An amount that is not the one owed is refused, whatever the screen said.
    await f.cancelOrder(shop, orderId).expect(201);
    await give(shop, orderId, '150.00').expect(409);
    expect(g.back(charge)).toBe(100);
  });

  it('a customer who pays the old amount after an edit is owed the difference', async () => {
    const g = gateways.stripe;
    const { shop, product } = await openShop('mt-late');
    await useGateway(shop, 'stripe');
    const orderId = await f.asPlacedBefore(
      await buy(shop, product.id, 2, 'card_online'),
    );
    await f
      .editItems(shop, orderId, [{ productId: product.id, quantity: 1 }])
      .expect(200);
    const charge = await pay(g, orderId);
    await checkBooks(orderId, charge, g);
    expect(await moneyBack(shop, orderId)).toMatchObject({
      owed: '100.00',
      paid: '200.00',
    });
  });

  it('a payment that lands on a cancelled order is owed back in full', async () => {
    const g = gateways.stripe;
    const { shop, product } = await openShop('mt-dead');
    await useGateway(shop, 'stripe');
    const orderId = await f.asPlacedBefore(
      await buy(shop, product.id, 2, 'card_online'),
    );
    await f.cancelOrder(shop, orderId).expect(201);
    const charge = await pay(g, orderId);
    expect((await moneyBack(shop, orderId)).owed).toBe('200.00');
    await give(shop, orderId, '200.00').expect(201);
    expect(g.back(charge)).toBe(200);
    expect((await moneyBack(shop, orderId)).owed).toBe('0.00');
  });

  it('a refund goes in the currency that was charged, whatever the shop sells in now', async () => {
    const g = gateways.stripe;
    const { shop, product } = await openShop('mt-cur');
    await useGateway(shop, 'stripe');
    const orderId = await buy(shop, product.id, 2, 'card_online');
    const charge = await pay(g, orderId);
    await db.execute(`UPDATE shop SET currency = 'SAR' WHERE id = ?`, [
      shop.shopId,
    ]);
    await f
      .editItems(shop, orderId, [{ productId: product.id, quantity: 1 }])
      .expect(200);
    expect((await moneyBack(shop, orderId)).currency).toBe('AED');
    // The gateway refuses any other currency than the charge's.
    await give(shop, orderId, '100.00').expect(201);
    await f.advance(shop, orderId, 'delivered');
    await sendBack(shop, orderId, 1);
    expect(await checkBooks(orderId, charge, g)).toEqual({
      taken: 200,
      back: 200,
    });
  });

  it('three decimals stay three decimals (KWD, paid in cash)', async () => {
    const { shop, product } = await openShop('mt-kwd', 'KWD', 1.255);
    const orderId = await buy(shop, product.id, 3, 'cash_on_pickup');
    await db.execute(
      `UPDATE \`order\` SET paymentMethod = 'cash_on_delivery' WHERE id = ?`,
      [orderId],
    );
    await request(f.http())
      .post(`/orders/${orderId}/collect-cash`)
      .set(f.auth(shop))
      .expect(201);
    // The shop changes its currency: the order keeps the money it was sold in.
    await db.execute(`UPDATE shop SET currency = 'AED' WHERE id = ?`, [
      shop.shopId,
    ]);
    await f
      .editItems(shop, orderId, [{ productId: product.id, quantity: 1 }])
      .expect(200);
    expect(await moneyBack(shop, orderId)).toMatchObject({
      currency: 'KWD',
      owed: '2.510',
      paid: '3.765',
      costsNow: '1.255',
    });
    await give(shop, orderId, '2.510', 'by_hand').expect(201);
    expect(await moneyBack(shop, orderId)).toMatchObject({
      owed: '0.000',
      given: [{ amount: '2.510', status: 'manual' }],
    });
  });

  describe('cash on delivery', () => {
    async function codOrder(prefix: string, quantity: number) {
      const { shop, product } = await openShop(prefix);
      const orderId = await buy(shop, product.id, quantity, 'cash_on_pickup');
      await db.execute(
        `UPDATE \`order\` SET paymentMethod = 'cash_on_delivery' WHERE id = ?`,
        [orderId],
      );
      return { shop, product, orderId };
    }
    const collect = (shop: Shop, orderId: number) =>
      request(f.http())
        .post(`/orders/${orderId}/collect-cash`)
        .set(f.auth(shop))
        .expect(201);

    it('collected, part returned, all returned: recorded by hand and adding up', async () => {
      const { shop, orderId } = await codOrder('mt-cod-ret', 3);
      await f.setStatus(shop, orderId, 'confirmed');
      await f.setStatus(shop, orderId, 'preparing');
      await f.setStatus(shop, orderId, 'out_for_delivery');
      await collect(shop, orderId);
      await f.setStatus(shop, orderId, 'delivered');
      await sendBack(shop, orderId, 1);
      await sendBack(shop, orderId, 2);
      const rows = await db.query<RowDataPacket[]>(
        `SELECT refundMethod, refundAmount FROM orderreturn WHERE orderId = ? ORDER BY id`,
        [orderId],
      );
      expect(
        rows.map((r) => [r.refundMethod as string, Number(r.refundAmount)]),
      ).toEqual([
        ['manual', 100],
        ['manual', 200],
      ]);
      expect((await f.orderRow(orderId)).paymentStatus).toBe('refunded');
      expect((await moneyBack(shop, orderId)).owed).toBe('0.00');
    });

    it('cancelled before the cash is collected owes nothing; after, all of it, by hand only', async () => {
      const before = await codOrder('mt-cod-a', 1);
      await f.cancelOrder(before.shop, before.orderId).expect(201);
      expect((await moneyBack(before.shop, before.orderId)).owed).toBe('0.00');

      const { shop, orderId } = await codOrder('mt-cod-b', 2);
      await collect(shop, orderId);
      await f.cancelOrder(shop, orderId).expect(201);
      expect(await moneyBack(shop, orderId)).toMatchObject({
        owed: '200.00',
        gateway: null,
      });
      await give(shop, orderId, '200.00').expect(400);
      await give(shop, orderId, '200.00', 'by_hand').expect(201);
      expect(await moneyBack(shop, orderId)).toMatchObject({
        owed: '0.00',
        given: [{ amount: '200.00', status: 'manual' }],
      });
    });

    it('cash or card at the counter: nothing is recorded as received, so nothing is claimed as owed', async () => {
      for (const method of ['cash_on_pickup', 'card_on_pickup']) {
        const { shop, product } = await openShop(`mt-${method.slice(0, 4)}`);
        await db.execute(
          `UPDATE shop SET pickupPaymentCardOnPickup = 1 WHERE id = ?`,
          [shop.shopId],
        );
        const orderId = await buy(shop, product.id, 2, method);
        await f.cancelOrder(shop, orderId).expect(201);
        expect(await moneyBack(shop, orderId)).toMatchObject({
          owed: '0.00',
          paid: null,
        });
      }
    });
  });

  describe('gift card and store credit', () => {
    async function giftOrder(prefix: string, value: number) {
      const g = gateways.stripe;
      const { shop, product } = await openShop(prefix);
      await useGateway(shop, 'stripe');
      const card = body<{ id: number; code: string }>(
        await request(f.http())
          .post('/gift-cards')
          .set(f.auth(shop))
          .send({ initialValue: value })
          .expect(201),
      );
      const orderId = await buy(shop, product.id, 2, 'card_online', {
        giftCardCode: card.code,
      });
      return { g, shop, product, card, orderId };
    }

    it('part gift card, part card: returns give each its own share, never more than it paid', async () => {
      const { g, shop, card, orderId } = await giftOrder('mt-gift-ret', 50);
      const charge = await pay(g, orderId);
      expect(g.taken.get(charge)!.amount).toBe(150);
      expect(await cardBalance(card.id)).toBe(0);
      await f.advance(shop, orderId, 'delivered');
      await sendBack(shop, orderId, 1);
      expect(await cardBalance(card.id)).toBe(25);
      expect(g.back(charge)).toBe(75);
      await sendBack(shop, orderId, 1);
      expect(await cardBalance(card.id)).toBe(50);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 150,
        back: 150,
      });
    });

    it('cancelling gives the gift card balance back exactly once, even when pressed many times at once', async () => {
      const { g, shop, card, orderId } = await giftOrder('mt-gift-can', 50);
      const charge = await pay(g, orderId);
      const tries = await Promise.all(
        Array.from({ length: 5 }, () => f.cancelOrder(shop, orderId)),
      );
      expect(tries.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await cardBalance(card.id)).toBe(50);
      // The card part is owed back by the shop, the gift card part is not.
      expect((await moneyBack(shop, orderId)).owed).toBe('150.00');
      await give(shop, orderId, '150.00').expect(201);
      expect(g.back(charge)).toBe(150);
      expect(await cardBalance(card.id)).toBe(50);
    });

    it('edited down: what the card paid too much is owed, the gift card keeps its part', async () => {
      const { g, shop, product, card, orderId } = await giftOrder(
        'mt-gift-edit',
        150,
      );
      const charge = await pay(g, orderId);
      expect(g.taken.get(charge)!.amount).toBe(50);
      await f
        .editItems(shop, orderId, [{ productId: product.id, quantity: 1 }])
        .expect(200);
      // The order costs 100: the gift card pays all of it and gets 50 back, the card 50.
      expect(await cardBalance(card.id)).toBe(50);
      expect((await moneyBack(shop, orderId)).owed).toBe('50.00');
      await give(shop, orderId, '50.00').expect(201);
      await f.cancelOrder(shop, orderId).expect(201);
      expect(await cardBalance(card.id)).toBe(150);
      expect((await moneyBack(shop, orderId)).owed).toBe('0.00');
      expect(g.back(charge)).toBe(50);
    });

    it('store credit comes back the same way', async () => {
      const g = gateways.stripe;
      const { shop, product } = await openShop('mt-credit');
      await useGateway(shop, 'stripe');
      const phone = `0506${String(Date.now()).slice(-6)}`;
      const customer = await registerCustomer(
        f.http(),
        shop.slug,
        phone,
        `mt-${f.uniq()}@x.test`,
      );
      await request(f.http())
        .post(`/customers/${customer.customerId}/store-credit/adjustments`)
        .set(f.auth(shop))
        .send({
          currency: 'AED',
          amount: 60,
          direction: 'grant',
          reason: 'goodwill',
        })
        .expect(201);
      const res = await f
        .storefrontOrderRaw(shop, [{ productId: product.id, quantity: 2 }], {
          paymentMethod: 'card_online',
          customerPhone: phone,
          useStoreCredit: true,
        })
        .set('Cookie', customer.cookie)
        .set('X-CSRF-Token', customer.csrf);
      expect(res.status).toBe(201);
      const orderId = body<{ order: { id: number } }>(res).order.id;
      const charge = await pay(g, orderId);
      expect(g.taken.get(charge)!.amount).toBe(140);
      expect(await credit(customer.customerId)).toBe(0);
      await f.cancelOrder(shop, orderId).expect(201);
      expect(await credit(customer.customerId)).toBe(60);
      expect((await moneyBack(shop, orderId)).owed).toBe('140.00');
      await give(shop, orderId, '140.00').expect(201);
      expect(await checkBooks(orderId, charge, g)).toEqual({
        taken: 140,
        back: 140,
      });
    });
  });

  it('an order paid and cancelled before payments were recorded claims nothing', async () => {
    const { shop, product } = await openShop('mt-old');
    const orderId = await buy(shop, product.id, 1, 'cash_on_pickup');
    await db.execute(
      `UPDATE \`order\` SET paymentStatus = 'paid', status = 'cancelled' WHERE id = ?`,
      [orderId],
    );
    expect(await moneyBack(shop, orderId)).toMatchObject({
      owed: '0.00',
      paid: null,
    });
  });

  it('is private to the shop and to staff who may change orders', async () => {
    const mine = await openShop('mt-mine');
    const other = await openShop('mt-other');
    const orderId = await buy(mine.shop, mine.product.id, 1, 'cash_on_pickup');
    await request(f.http()).get(`/orders/${orderId}/money-back`).expect(401);
    await request(f.http())
      .get(`/orders/${orderId}/money-back`)
      .set(f.auth(other.shop))
      .expect(404);
    await give(other.shop, orderId, '100.00', 'by_hand').expect(404);
  });
});
