import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../src/database/database.service';
import { PaymentsService } from '../src/payments/payments.service';
import { addDays, todayIn } from '../src/fulfilment-limits/day-plan';
import { body, bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

// Delivery limits: how many orders fit, closed and special dates, notice, minimums.
// The one rule that matters most: two shoppers never both get the last place.

jest.setTimeout(240000);

interface Day {
  day: string;
  state: string;
  name: string | null;
  fee: { mode: string; amount: string } | null;
  slots: { slot: string; full: boolean }[];
}
type Values = Record<string, unknown>;

describe('Fulfilment limits (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let fx: ReturnType<typeof makeFixtures>;
  const today = todayIn('Asia/Dubai');
  const on = (n: number) => addDays(today, n);

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    fx = makeFixtures(app, db);
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => app.getHttpServer();

  async function shopWithProduct(prefix: string) {
    const shop = await fx.setupShop(prefix);
    const product = await fx.stockedProduct(shop, 500);
    await fx.publish(shop);
    return { shop, item: [{ productId: product.id, quantity: 1 }], product };
  }
  const setLimits = (
    shop: W5Shop,
    v: { outletId?: number; delivery?: Values; pickup?: Values },
  ) =>
    request(http())
      .put('/shop/fulfilment-limits')
      .set(fx.auth(shop))
      .send(v)
      .expect(200);
  const setDay = (shop: W5Shop, v: Values, status = 200) =>
    request(http())
      .put('/shop/fulfilment-limits/days')
      .set(fx.auth(shop))
      .send(v)
      .expect(status);
  async function days(shop: W5Shop, over: Record<string, unknown> = {}) {
    const res = await request(http())
      .get(`/public/${shop.slug}/availability`)
      .query({ outletId: shop.outletId, orderType: 'pickup', days: 8, ...over })
      .expect(200);
    return body<{ days: Day[] }>(res).days;
  }
  const slotsOf = async (shop: W5Shop, day: string) =>
    (await days(shop, { from: day, days: 1 }))[0].slots;
  const at = (day: string, slot: string) => ({
    deliveryDate: day,
    deliveryTimeSlot: slot,
  });
  const order = async (id: number) =>
    (
      await db.query<RowDataPacket[]>(`SELECT * FROM \`order\` WHERE id = ?`, [
        id,
      ])
    )[0];
  const placedId = (res: request.Response) =>
    body<{ order: { id: number } }>(res).order.id;
  const message = (res: request.Response) =>
    String(body<{ message: unknown }>(res).message);

  describe('a shop that sets nothing', () => {
    it('is untouched: no managed dates, no minimum, an order needs no date', async () => {
      const { shop, item } = await shopWithProduct('fl-none');
      const [outlet] = body<Record<string, unknown>[]>(
        await request(http()).get(`/public/${shop.slug}/outlets`).expect(200),
      );
      expect(outlet).toMatchObject({
        managedDates: [],
        minOrder: { delivery: null, pickup: null },
        minOrderAreasUpTo: null,
      });
      await fx.storefrontOrder(shop, item);
      const rows = await db.query<RowDataPacket[]>(
        `SELECT 1 FROM fulfilmentdaylock WHERE outletId = ?`,
        [shop.outletId],
      );
      expect(rows).toHaveLength(0);
    });
  });

  describe('the delivery time a shop promises', () => {
    it('is nothing until the owner sets it, and the notice is told beside it', async () => {
      const { shop, item } = await shopWithProduct('fl-promise');
      const read = async () => ({
        shop: body<Record<string, unknown>>(
          await request(http()).get(`/public/${shop.slug}`).expect(200),
        ),
        outlet: body<Record<string, unknown>[]>(
          await request(http()).get(`/public/${shop.slug}/outlets`).expect(200),
        )[0],
        product: body<Record<string, unknown>>(
          await request(http())
            .get(`/public/${shop.slug}/products/${item[0].productId}`)
            .expect(200),
        ),
      });
      const before = await read();
      expect(before.shop).toMatchObject({
        estimatedDeliveryTimeFrom: null,
        estimatedDeliveryTimeTo: null,
        estimatedDeliveryTimeUnit: null,
      });
      expect(before.outlet.deliveryNoticeMinutes).toBeNull();
      expect(before.product.noticeMinutes).toBeNull();

      await fx.setShop(shop, {
        showDeliveryTime: true,
        estimatedDeliveryTimeFrom: 2,
        estimatedDeliveryTimeTo: 3,
        estimatedDeliveryTimeUnit: 'hours',
      });
      await setLimits(shop, { delivery: { leadMinutes: 240 } });
      await db.execute(`UPDATE product SET leadMinutes = 90 WHERE id = ?`, [
        item[0].productId,
      ]);
      const after = await read();
      expect(after.shop).toMatchObject({
        estimatedDeliveryTimeFrom: 2,
        estimatedDeliveryTimeTo: 3,
        estimatedDeliveryTimeUnit: 'hours',
      });
      expect(after.outlet.deliveryNoticeMinutes).toBe(240);
      expect(after.product.noticeMinutes).toBe(90);
    });
  });

  describe('the last place', () => {
    it('goes to exactly as many shoppers as there are places, whoever asks at once', async () => {
      const { shop, item } = await shopWithProduct('fl-race');
      await setLimits(shop, { pickup: { maxPerSlot: 5, maxPerDay: 8 } });
      const [first, second] = await slotsOf(shop, on(3));
      const ask = (slot: string, n: number) =>
        fx.storefrontOrderRaw(shop, item, {
          ...at(on(3), slot),
          customerPhone: `05077${String(10000 + n)}`,
        });
      const one = await Promise.all(
        Array.from({ length: 40 }, (_, i) => ask(first.slot, i)),
      );
      expect(one.filter((r) => r.status === 201)).toHaveLength(5);
      const refused = one.filter((r) => r.status !== 201);
      expect(
        refused.every(
          (r) =>
            r.status === 409 && body<{ code: string }>(r).code === 'slot_full',
        ),
      ).toBe(true);
      // Three places left in the day, whatever the second slot could hold.
      const two = await Promise.all(
        Array.from({ length: 30 }, (_, i) => ask(second.slot, 100 + i)),
      );
      expect(two.filter((r) => r.status === 201)).toHaveLength(3);
      expect(
        two
          .filter((r) => r.status !== 201)
          .every((r) => body<{ code: string }>(r).code === 'day_full'),
      ).toBe(true);
      const [count] = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`,
        [shop.shopId],
      );
      expect(Number(count.n)).toBe(8);
      // Refused orders left nothing behind.
      expect(await fx.productStock(shop.outletId, item[0].productId)).toBe(492);
    });

    it('holds with a discount code used by the same customer at once', async () => {
      const { shop, item } = await shopWithProduct('fl-race-code');
      await setLimits(shop, { pickup: { maxPerSlot: 3 } });
      const code = (await fx.createDiscount(shop, { usageLimitPerCustomer: 2 }))
        .code!;
      const [slot] = await slotsOf(shop, on(2));
      const all = await Promise.all(
        Array.from({ length: 12 }, () =>
          fx.storefrontOrderRaw(shop, item, {
            ...at(on(2), slot.slot),
            discountCode: code,
          }),
        ),
      );
      expect(all.filter((r) => r.status === 201)).toHaveLength(2);
      expect(all.every((r) => r.status < 500)).toBe(true);
    });

    it('is not shared between a staff order and a shopper either', async () => {
      const { shop, item } = await shopWithProduct('fl-race-staff');
      await setLimits(shop, { pickup: { maxPerSlot: 1 } });
      const [slot] = await slotsOf(shop, on(2));
      const all = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) =>
          fx.storefrontOrderRaw(shop, item, {
            ...at(on(2), slot.slot),
            customerPhone: `05066${10000 + i}`,
          }),
        ),
        ...Array.from({ length: 6 }, () =>
          request(http())
            .post('/orders')
            .set(fx.auth(shop))
            .send({
              customerName: 'Manual',
              customerPhone: '0501234567',
              customerAddress: 'Pickup',
              outletId: shop.outletId,
              orderType: 'pickup',
              items: item,
              ...at(on(2), slot.slot),
            }),
        ),
      ]);
      expect(all.filter((r) => r.status === 201)).toHaveLength(1);
      expect(all.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    });
  });

  describe('what the shopper sees', () => {
    it('marks a full slot and a full day, and says nothing about how many', async () => {
      const { shop, item } = await shopWithProduct('fl-show');
      await setLimits(shop, { pickup: { maxPerSlot: 1, maxPerDay: 2 } });
      const [a, b] = await slotsOf(shop, on(2));
      await fx.storefrontOrder(shop, item, at(on(2), a.slot));
      let slots = await slotsOf(shop, on(2));
      expect(slots[0].full).toBe(true);
      expect(slots[1].full).toBe(false);
      await fx.storefrontOrder(shop, item, at(on(2), b.slot));
      const [day] = await days(shop, { from: on(2), days: 1 });
      expect(day.state).toBe('full');
      slots = day.slots;
      expect(slots.every((s) => s.full)).toBe(true);
      expect(Object.keys(day).sort()).toEqual([
        'day',
        'fee',
        'minOrder',
        'name',
        'slots',
        'state',
      ]);
    });

    it('asks for a date once the shop manages its dates', async () => {
      const { shop, item } = await shopWithProduct('fl-date');
      await setLimits(shop, { pickup: { maxPerDay: 5 } });
      const res = await fx.storefrontOrder(shop, item, {}, 400);
      expect(message(res)).toContain('Choose a pickup date');
    });

    it('answers 404 for a branch of another shop', async () => {
      const { shop } = await shopWithProduct('fl-iso-a');
      const other = await shopWithProduct('fl-iso-b');
      await request(http())
        .get(`/public/${shop.slug}/availability`)
        .query({ outletId: other.shop.outletId, orderType: 'pickup' })
        .expect(404);
    });
  });

  describe('when a place is given back', () => {
    it('a cancelled order and a moved order free theirs', async () => {
      const { shop, item } = await shopWithProduct('fl-free');
      await setLimits(shop, { pickup: { maxPerSlot: 1 } });
      const [a, b] = await slotsOf(shop, on(4));
      const first = placedId(
        await fx.storefrontOrder(shop, item, at(on(4), a.slot)),
      );
      await fx.storefrontOrder(shop, item, at(on(4), a.slot), 409);
      await fx.cancelOrder(shop, first).expect(201);
      const second = placedId(
        await fx.storefrontOrder(shop, item, at(on(4), a.slot)),
      );
      const before = await order(second);
      await request(http())
        .patch(`/orders/${second}/schedule`)
        .set(fx.auth(shop))
        .send(at(on(4), b.slot))
        .expect(200);
      const after = await order(second);
      expect(after.deliveryTimeSlot).toBe(b.slot);
      // Moving never changes what the customer agreed to pay.
      expect(after.total).toBe(before.total);
      await fx.storefrontOrder(shop, item, at(on(4), a.slot));
      // Both slots are taken now: moving there warns first, then goes ahead.
      const refused = await request(http())
        .patch(`/orders/${second}/schedule`)
        .set(fx.auth(shop))
        .send(at(on(4), a.slot))
        .expect(409);
      expect(body<{ code: string }>(refused).code).toBe('over_limit');
      await request(http())
        .patch(`/orders/${second}/schedule`)
        .set(fx.auth(shop))
        .send({ ...at(on(4), a.slot), allowOverLimit: true })
        .expect(200);
      expect((await order(second)).overLimit).toBe('staff');
    });

    it('emails the new time to the buyer when staff ask, never to the receiver', async () => {
      const { shop, item } = await shopWithProduct('fl-told');
      const mails = async (id: number) =>
        (
          await db.query<RowDataPacket[]>(
            `SELECT payload FROM job WHERE shopId = ? AND type = 'send_email' AND idempotencyKey LIKE ?`,
            [shop.shopId, `order:${id}:moved-email:%`],
          )
        ).map((r) => JSON.stringify(r.payload));
      const id = placedId(
        await fx.storefrontOrder(shop, item, {
          customerEmail: 'buyer@example.com',
          receiverName: 'Secret Receiver',
          receiverPhone: '0507776655',
        }),
      );
      const move = async (orderId: number, extra: Values) =>
        body<{ told?: string }>(
          await request(http())
            .patch(`/orders/${orderId}/schedule`)
            .set(fx.auth(shop))
            .send({ ...at(on(4), '14:00-16:00'), ...extra })
            .expect(200),
        ).told;
      expect(await move(id, { allowOverLimit: true })).toBeUndefined();
      expect(await mails(id)).toHaveLength(0);
      expect(await move(id, { allowOverLimit: true, tellCustomer: true })).toBe(
        'sent',
      );
      const [mail] = await mails(id);
      expect(mail).toContain('buyer@example.com');
      expect(mail).toContain('14:00-16:00');
      expect(mail).not.toContain('Secret Receiver');
      expect(mail).not.toContain('0507776655');
      const silent = placedId(await fx.storefrontOrder(shop, item));
      expect(
        await move(silent, { allowOverLimit: true, tellCustomer: true }),
      ).toBe('no_email');
    });

    it('another shop or another branch cannot move it', async () => {
      const { shop, item } = await shopWithProduct('fl-move-a');
      const other = await shopWithProduct('fl-move-b');
      const id = placedId(await fx.storefrontOrder(shop, item));
      await request(http())
        .patch(`/orders/${id}/schedule`)
        .set(fx.auth(other.shop))
        .send(at(on(3), '10:00 AM - 11:00 AM'))
        .expect(404);
    });
  });

  describe('online payment', () => {
    // An online order as the checkout leaves it, without calling a gateway.
    async function onlineOrder(
      shop: W5Shop,
      item: { productId: number; quantity: number }[],
      when: Values,
      minutesAgo: number,
    ) {
      const id = placedId(await fx.storefrontOrder(shop, item, when));
      const session = `cs_fl_${id}`;
      await db.execute(
        `UPDATE \`order\` SET paymentMethod = 'card_online', paymentSessionId = ?, paymentSessionGateway = 'stripe',
            createdAt = NOW(3) - INTERVAL ? MINUTE, paymentSessionAt = NOW(3) - INTERVAL ? MINUTE WHERE id = ?`,
        [session, minutesAgo, minutesAgo, id],
      );
      return { id, session };
    }
    const pay = async (id: number, session: string) =>
      app.get(PaymentsService).applyWebhookResult(
        'stripe',
        'Stripe',
        {
          orderId: id,
          status: 'paid',
          providerReference: `evt_${session}`,
          chargeReference: `pi_${session}`,
        },
        undefined,
      );

    it('keeps the place while the shopper pays, and gives it up after half an hour', async () => {
      const { shop, item } = await shopWithProduct('fl-hold');
      await setLimits(shop, { pickup: { maxPerSlot: 1 } });
      const [a] = await slotsOf(shop, on(3));
      const first = await onlineOrder(shop, item, at(on(3), a.slot), 10);
      await fx.storefrontOrder(shop, item, at(on(3), a.slot), 409);
      await db.execute(
        `UPDATE \`order\` SET paymentSessionAt = NOW(3) - INTERVAL 31 MINUTE WHERE id = ?`,
        [first.id],
      );
      const second = placedId(
        await fx.storefrontOrder(shop, item, at(on(3), a.slot)),
      );
      // The first shopper pays after all: the order is kept and the shop is told.
      await pay(first.id, first.session);
      const paid = await order(first.id);
      expect(paid.paymentStatus).toBe('paid');
      expect(paid.status).not.toBe('cancelled');
      expect(paid.overLimit).toBe('paid_late');
      expect((await order(second)).overLimit).toBeNull();
      // Both count now.
      const [slot] = await slotsOf(shop, on(3));
      expect(slot.full).toBe(true);
    });

    it('a late payment for a place that is still free is an ordinary order', async () => {
      const { shop, item } = await shopWithProduct('fl-late-free');
      await setLimits(shop, { pickup: { maxPerSlot: 1 } });
      const [a] = await slotsOf(shop, on(3));
      const first = await onlineOrder(shop, item, at(on(3), a.slot), 45);
      await pay(first.id, first.session);
      const paid = await order(first.id);
      expect(paid.paymentStatus).toBe('paid');
      expect(paid.overLimit).toBeNull();
      await fx.storefrontOrder(shop, item, at(on(3), a.slot), 409);
    });

    it('a paid order counts however long ago it was placed', async () => {
      const { shop, item } = await shopWithProduct('fl-paid-old');
      await setLimits(shop, { pickup: { maxPerSlot: 1 } });
      const [a] = await slotsOf(shop, on(3));
      const first = await onlineOrder(shop, item, at(on(3), a.slot), 1);
      await pay(first.id, first.session);
      await db.execute(
        `UPDATE \`order\` SET paymentSessionAt = NOW(3) - INTERVAL 2 DAY, createdAt = NOW(3) - INTERVAL 2 DAY WHERE id = ?`,
        [first.id],
      );
      await fx.storefrontOrder(shop, item, at(on(3), a.slot), 409);
    });
  });

  describe('staff', () => {
    it('are warned with the reasons, may go ahead, and the order is marked', async () => {
      const { shop, item } = await shopWithProduct('fl-staff');
      await setLimits(shop, {
        pickup: { maxPerSlot: 1, minOrderAmount: 500, leadMinutes: 60 },
      });
      const [a] = await slotsOf(shop, on(2));
      const manual = (extra: Values, status: number) =>
        request(http())
          .post('/orders')
          .set(fx.auth(shop))
          .send({
            customerName: 'Phone order',
            customerPhone: '0501234567',
            customerAddress: 'Pickup',
            outletId: shop.outletId,
            orderType: 'pickup',
            items: item,
            ...at(on(2), a.slot),
            ...extra,
          })
          .expect(status);
      const low = await manual({}, 409);
      expect(
        body<{ problems: { code: string }[] }>(low).problems.map((p) => p.code),
      ).toEqual(['below_minimum']);
      const first = body<{ id: number }>(
        await manual({ allowOverLimit: true }, 201),
      );
      expect((await order(first.id)).overLimit).toBe('staff');
      const full = await manual({}, 409);
      expect(
        body<{ problems: { code: string }[] }>(full).problems.map(
          (p) => p.code,
        ),
      ).toEqual(['below_minimum', 'slot_full']);
      await manual({ allowOverLimit: true }, 201);
    });
  });

  describe('marketplace orders', () => {
    it('are counted, and are over the limit without anything being refused', async () => {
      const { shop, item } = await shopWithProduct('fl-market');
      await setLimits(shop, { pickup: { maxPerDay: 2 } });
      // As the marketplace intake writes them: another channel, no date.
      for (let i = 0; i < 3; i += 1) {
        const o = await fx.adminOrder(shop, item, { allowOverLimit: true });
        await db.execute(
          `UPDATE \`order\` SET channel = 'talabat', deliveryDate = NULL, deliveryTimeSlot = NULL WHERE id = ?`,
          [o.id],
        );
      }
      const res = await request(http())
        .get('/shop/fulfilment-limits/overview')
        .query({ outletId: shop.outletId, days: 2 })
        .set(fx.auth(shop))
        .expect(200);
      const [now] = body<{
        days: { pickup: { orders: number; limit: number } }[];
      }>(res).days;
      expect(now.pickup).toMatchObject({ orders: 3, limit: 2 });
      expect((await days(shop, { days: 1 }))[0].state).not.toBe('open');
    });
  });

  describe('dates, notice, minimum and fee', () => {
    it('closed dates, special hours, own limits, cut-off and own slot length', async () => {
      const { shop, item } = await shopWithProduct('fl-days');
      await setDay(shop, {
        day: on(2),
        lastDay: on(3),
        name: 'Holiday',
        delivery: { closed: true },
        pickup: { closed: true },
      });
      await setDay(shop, {
        day: on(5),
        name: "Valentine's Day",
        delivery: {},
        pickup: {
          openTime: '07:00',
          closeTime: '10:00',
          slotMinutes: 60,
          maxPerSlot: 1,
        },
      });
      await setDay(shop, {
        day: on(6),
        name: 'Too late',
        pickup: { orderBy: `${on(-1)}T18:00` },
      });
      const list = await days(shop);
      const of = (n: number) => list.find((d) => d.day === on(n))!;
      expect(of(2)).toMatchObject({ state: 'closed', name: 'Holiday' });
      expect(of(3).state).toBe('closed');
      expect(of(4).state).toBe('open');
      expect(of(5).slots.map((s) => s.slot)).toHaveLength(3);
      expect(of(5).slots[0].slot).toMatch(/^0?7:00 AM/);
      expect(of(6).state).toBe('late');
      const seven = of(5).slots[0].slot;
      const usual = of(4).slots[0].slot;
      expect(
        message(await fx.storefrontOrder(shop, item, at(on(2), usual), 400)),
      ).toContain('not available on this date');
      expect(
        message(await fx.storefrontOrder(shop, item, at(on(6), usual), 400)),
      ).toContain('have closed');
      await fx.storefrontOrder(shop, item, at(on(5), seven));
      await fx.storefrontOrder(shop, item, at(on(5), seven), 409);
      // Seven in the morning exists on that date only.
      await fx.storefrontOrder(shop, item, at(on(4), seven), 400);
      await request(http())
        .delete(`/shop/fulfilment-limits/days/${on(2)}`)
        .set(fx.auth(shop))
        .expect(200);
      expect((await days(shop, { from: on(2), days: 1 }))[0].state).toBe(
        'open',
      );
    });

    it('a branch wins over the shop, and can open on a day the shop is closed', async () => {
      const { shop } = await shopWithProduct('fl-branch');
      await setLimits(shop, { pickup: { maxPerSlot: 1, maxPerDay: 1 } });
      await setLimits(shop, {
        outletId: shop.outletId,
        pickup: { maxPerDay: 0 },
      });
      await setDay(shop, { day: on(2), pickup: { closed: true } });
      await setDay(shop, {
        day: on(2),
        outletId: shop.outletId,
        pickup: { closed: false },
      });
      expect((await days(shop, { from: on(2), days: 1 }))[0].state).toBe(
        'open',
      );
      const overview = body<{
        days: {
          pickup: { limit: number | null; slots: { limit: number | null }[] };
        }[];
      }>(
        await request(http())
          .get('/shop/fulfilment-limits/overview')
          .query({ outletId: shop.outletId, from: on(3), days: 1 })
          .set(fx.auth(shop))
          .expect(200),
      );
      expect(overview.days[0].pickup.limit).toBeNull();
      expect(overview.days[0].pickup.slots[0].limit).toBe(1);
    });

    it('notice: of the shop, and longer for one product', async () => {
      const { shop, item, product } = await shopWithProduct('fl-lead');
      const [usual] = await slotsOf(shop, on(1));
      await request(http())
        .patch(`/products/${product.id}`)
        .set(fx.auth(shop))
        .send({ leadMinutes: 60 * 48 })
        .expect(200);
      const list = await days(shop, { productIds: String(product.id) });
      expect(list[1].state).toBe('late');
      expect(list[3].state).toBe('open');
      expect(
        message(
          await fx.storefrontOrder(shop, item, at(on(1), usual.slot), 400),
        ),
      ).toContain('too soon');
      await fx.storefrontOrder(shop, item, at(on(3), usual.slot));
      // Another product keeps the shop's ordinary notice.
      const plain = await fx.stockedProduct(shop, 5);
      await fx.storefrontOrder(
        shop,
        [{ productId: plain.id, quantity: 1 }],
        at(on(1), usual.slot),
      );
      // 0 takes the product's own notice away again.
      await request(http())
        .patch(`/products/${product.id}`)
        .set(fx.auth(shop))
        .send({ leadMinutes: 0 })
        .expect(200);
      await fx.storefrontOrder(shop, item);
    });

    it('a minimum order, told in the public data and enforced', async () => {
      const { shop, item } = await shopWithProduct('fl-min');
      await setLimits(shop, { pickup: { minOrderAmount: 150 } });
      const [outlet] = body<{ minOrder: unknown; managedDates: string[] }[]>(
        await request(http()).get(`/public/${shop.slug}/outlets`).expect(200),
      );
      expect(outlet.minOrder).toEqual({ delivery: null, pickup: '150' });
      // A minimum alone does not start asking for dates.
      expect(outlet.managedDates).toEqual([]);
      expect(message(await fx.storefrontOrder(shop, item, {}, 400))).toMatch(
        /minimum order for pickup is AED 150.*Add AED 50/,
      );
      await fx.storefrontOrder(shop, [{ ...item[0], quantity: 2 }]);
    });

    it('a date with its own delivery fee and minimum', async () => {
      const { shop, item } = await shopWithProduct('fl-fee');
      await request(http())
        .patch(`/outlets/${shop.outletId}`)
        .set(fx.auth(shop))
        .send({
          deliveryEnabled: true,
          latitude: 25.2048,
          longitude: 55.2708,
          deliveryRadiusKm: 50,
        })
        .expect(200);
      await request(http())
        .patch('/shop')
        .set(fx.auth(shop))
        .send({ defaultDeliveryFee: 10, deliveryPaymentCashOnDelivery: true })
        .expect(200);
      await setDay(shop, {
        day: on(4),
        delivery: { feeMode: 'fixed', feeAmount: 40 },
      });
      await setDay(shop, {
        day: on(5),
        delivery: { feeMode: 'extra', feeAmount: 25, minOrderAmount: 200 },
      });
      const list = await days(shop, { orderType: 'delivery' });
      expect(list[4].fee).toEqual({ mode: 'fixed', amount: '40' });
      const slot = list[4].slots[0].slot;
      const delivery = {
        orderType: 'delivery',
        paymentMethod: 'cash_on_delivery',
        customerAddress: 'Villa 1',
        latitude: 25.2048,
        longitude: 55.2708,
      };
      const fee = async (day: string, quantity: number) =>
        Number(
          (
            await order(
              placedId(
                await fx.storefrontOrder(shop, [{ ...item[0], quantity }], {
                  ...delivery,
                  ...at(day, slot),
                }),
              ),
            )
          ).deliveryFee,
        );
      expect(await fee(on(3), 1)).toBe(10);
      expect(await fee(on(4), 1)).toBe(40);
      expect(await fee(on(5), 2)).toBe(35);
      await fx.storefrontOrder(
        shop,
        item,
        { ...delivery, ...at(on(5), slot) },
        400,
      );
      const quote = await request(http())
        .post(`/public/${shop.slug}/delivery-quote`)
        .send({
          outletId: shop.outletId,
          orderType: 'delivery',
          latitude: 25.2048,
          longitude: 55.2708,
          items: item,
          deliveryDate: on(4),
        });
      expect(quote.status).toBeLessThan(300);
      expect(JSON.stringify(quote.body)).toContain('40');
    });

    it('refuses settings that make no sense', async () => {
      const { shop } = await shopWithProduct('fl-bad');
      const other = await shopWithProduct('fl-bad-b');
      await setDay(shop, { day: '2027-02-30' }, 400);
      await setDay(shop, { day: on(-3) }, 400);
      await setDay(shop, { day: on(2), pickup: { openTime: '09:00' } }, 400);
      await setDay(shop, { day: on(2), delivery: { feeMode: 'extra' } }, 400);
      await setDay(
        shop,
        { day: on(2), outletId: other.shop.outletId, delivery: {} },
        404,
      );
      await request(http())
        .put('/shop/fulfilment-limits')
        .set(fx.auth(shop))
        .send({ outletId: other.shop.outletId, delivery: { maxPerDay: 1 } })
        .expect(404);
      await request(http())
        .get('/shop/fulfilment-limits/overview')
        .query({ outletId: other.shop.outletId })
        .set(fx.auth(shop))
        .expect(404);
    });
  });
});
