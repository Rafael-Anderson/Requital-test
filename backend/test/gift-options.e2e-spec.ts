import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../src/database/database.service';
import { giveOrderTo } from './helpers/customer-session';
import { OccasionRemindersService } from '../src/gift-recipients/occasion-reminders.service';
import { clearRecipientsOnOrders } from '../src/gift-recipients/recipient-privacy';
import { PaymentSettingsService } from '../src/payments/payment-settings.service';
import { PaymentProviderRegistry } from '../src/payments/payment-provider.registry';
import { body, bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

// Gifts: what the recipient must not learn, whose the saved people are, and who
// gets a reminder.

jest.setTimeout(240000);

type Row = Record<string, unknown>;
interface Session {
  cookie: string;
  csrf: string;
  id: number;
  email: string;
}

describe('Gift options (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let fx: ReturnType<typeof makeFixtures>;
  let reminders: OccasionRemindersService;
  let mails: string[];
  // Shops that can be paid online. No gateway is ever called.
  const online = new Set<number>();

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    fx = makeFixtures(app, db);
    reminders = app.get(OccasionRemindersService);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    mails = [];
    jest
      .spyOn(app.get(PaymentSettingsService), 'isUsable')
      .mockImplementation((id, provider) =>
        Promise.resolve(online.has(id) && provider === 'stripe'),
      );
    jest
      .spyOn(
        app.get(PaymentProviderRegistry).get('stripe'),
        'createCheckoutSession',
      )
      .mockImplementation((p) =>
        Promise.resolve({
          checkoutUrl: 'https://pay.example.test/session',
          providerReference: `cs_gift_${p.orderId}`,
        }),
      );
    jest.spyOn(console, 'log').mockImplementation((line: unknown) => {
      if (String(line).startsWith('[email:stub]')) mails.push(String(line));
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const http = () => app.getHttpServer();

  async function giftShop(prefix: string, on = true) {
    const shop = await fx.setupShop(prefix);
    const product = await fx.stockedProduct(shop, 500);
    await fx.publish(shop);
    if (on) {
      await fx.setShop(shop, {
        giftOptionsEnabled: true,
        occasionRemindersEnabled: true,
      });
      await db.execute(
        `UPDATE shop SET paymentGateway = 'stripe', pickupPaymentCardOnline = 1,
            deliveryPaymentCardOnline = 1 WHERE id = ?`,
        [shop.shopId],
      );
      online.add(shop.shopId);
    }
    return { shop, product, item: [{ productId: product.id, quantity: 1 }] };
  }

  let n = 0;
  async function customer(shop: W5Shop, phone?: string): Promise<Session> {
    const email = `gift-${Date.now()}-${++n}@test.com`;
    const res = await request(http())
      .post(`/public/${shop.slug}/auth/register`)
      .send({
        name: 'Omar Buyer',
        phone: phone ?? `05088${String(10000 + n)}`,
        email,
        password: 'password123',
      })
      .expect(201);
    const pairs = (res.get('Set-Cookie') ?? []).map((l) => l.split(';')[0]);
    const csrf = pairs.find((p) => p.startsWith('req-customer-csrf'))!;
    const id = body<{ customer: { id: number } }>(res).customer.id;
    await db.execute(`UPDATE customer SET verifiedEmail = email WHERE id = ?`, [
      id,
    ]);
    return {
      cookie: pairs.join('; '),
      csrf: csrf.slice(csrf.indexOf('=') + 1),
      id,
      email,
    };
  }
  const as = (r: request.Test, s: Session) =>
    r.set('Cookie', s.cookie).set('X-CSRF-Token', s.csrf);
  const people = (shop: W5Shop) => `/public/${shop.slug}/account/recipients`;
  const mum = {
    name: 'Mariam Recipient',
    phone: '0501234567',
    address: 'Villa 9, Street 2',
  };
  const gift = {
    paymentMethod: 'card_online',
    isGift: true,
    giftHidePrices: true,
    giftHideSender: true,
    receiverName: mum.name,
    receiverPhone: mum.phone,
    receiverMessage: 'With love',
    customerName: 'Omar Buyer',
    customerPhone: '0559998877',
    customerEmail: 'omar.buyer@test.com',
    customerAddress: mum.address,
    cartNote: 'Do not say it is from Omar',
  };
  const orderId = (res: request.Response) =>
    body<{ order: { id: number } }>(res).order.id;
  const said = (res: request.Response) => String(body<Row>(res).message);
  async function slip(shop: W5Shop, id: number) {
    await fx.asPlacedBefore(id);
    const made = await request(http())
      .post('/invoices')
      .set(fx.auth(shop))
      .send({ orderId: id, type: 'PACKING_SLIP' })
      .expect(201);
    const res = await request(http())
      .get(`/invoices/${body<{ id: number }>(made).id}/pdf`)
      .set(fx.auth(shop))
      .expect(200);
    return res.text.slice(res.text.indexOf('<body>'));
  }

  describe('at checkout', () => {
    it('starts off, and an ordinary order is no gift', async () => {
      const { shop, item } = await giftShop('gift-off', false);
      const res = await request(http()).get(`/public/${shop.slug}`).expect(200);
      expect(body<Row>(res).giftOptions).toBe(false);
      const id = orderId(await fx.storefrontOrder(shop, item));
      expect(await fx.orderRow(id)).toMatchObject({
        isGift: false,
        giftHidePrices: false,
        giftHideSender: false,
      });
      expect(await slip(shop, id)).toContain('Bill To');
    });

    it('keeps prices and the sender off the paper in the parcel', async () => {
      const { shop, item } = await giftShop('gift-slip');
      const id = orderId(await fx.storefrontOrder(shop, item, gift));
      const paper = await slip(shop, id);
      expect(paper).toContain(mum.name);
      expect(paper).toContain('With love');
      for (const secret of ['Omar', '0559998877', 'omar.buyer', 'AED', 'CASH'])
        expect(paper).not.toContain(secret);
      const named = orderId(
        await fx.storefrontOrder(shop, item, {
          ...gift,
          giftHideSender: false,
        }),
      );
      const signed = await slip(shop, named);
      expect(signed).toContain('Omar Buyer');
      expect(signed).not.toContain('0559998877');
    });

    it('prints no cash for a gift with hidden prices even if staff made it cash later', async () => {
      const { shop, item } = await giftShop('gift-cash');
      const id = orderId(await fx.storefrontOrder(shop, item, gift));
      await db.execute(
        `UPDATE \`order\` SET paymentMethod = 'cash_on_delivery' WHERE id = ?`,
        [id],
      );
      const paper = await slip(shop, id);
      expect(paper).not.toMatch(/CASH|AED|PAID/);
    });

    it('needs a recipient for a delivery', async () => {
      const { shop, item } = await giftShop('gift-who');
      await db.execute(`UPDATE outlet SET deliveryEnabled = 1 WHERE id = ?`, [
        shop.outletId,
      ]);
      const nobody = await fx.storefrontOrderRaw(shop, item, {
        orderType: 'delivery',
        paymentMethod: 'card_online',
        isGift: true,
      });
      expect(nobody.status).toBe(400);
      expect(said(nobody)).toContain('gets the gift');
    });

    it('never asks the person receiving it for money while the shop can be paid online', async () => {
      const { shop, item } = await giftShop('gift-cod');
      await db.execute(`UPDATE outlet SET deliveryEnabled = 1 WHERE id = ?`, [
        shop.outletId,
      ]);
      await fx.setShop(shop, { deliveryPaymentCashOnDelivery: true });
      const open = { giftHidePrices: false, giftHideSender: false };
      for (const door of [
        { orderType: 'delivery', paymentMethod: 'cash_on_delivery' },
        { orderType: 'pickup', paymentMethod: 'cash_on_pickup' },
      ]) {
        const res = await fx.storefrontOrderRaw(shop, item, {
          ...gift,
          ...open,
          ...door,
        });
        expect(res.status).toBe(400);
        expect(said(res)).toContain('is paid online');
      }
      // Collected by the buyer, it is their own cash.
      await fx.storefrontOrder(shop, item, { isGift: true });
    });

    it('promises nothing in a shop that is only paid at the door', async () => {
      const { shop, item } = await giftShop('gift-door');
      online.delete(shop.shopId);
      const door = { ...gift, paymentMethod: 'cash_on_pickup' };
      const price = await fx.storefrontOrderRaw(shop, item, door);
      expect(price.status).toBe(400);
      expect(said(price)).toContain('show them the price');
      const sender = await fx.storefrontOrderRaw(shop, item, {
        ...door,
        giftHidePrices: false,
      });
      expect(sender.status).toBe(400);
      expect(said(sender)).toContain('cannot be a surprise');
      const id = orderId(
        await fx.storefrontOrder(shop, item, {
          ...door,
          giftHidePrices: false,
          giftHideSender: false,
        }),
      );
      expect(await fx.orderRow(id)).toMatchObject({
        isGift: true,
        paymentMethod: 'cash_on_pickup',
      });
    });
  });

  describe('taken by staff', () => {
    const drafts = '/shop/draft-orders';
    async function draft(shop: W5Shop, item: Row[], over: Row = {}) {
      const res = await request(http())
        .post(drafts)
        .set(fx.auth(shop))
        .send({
          outletId: shop.outletId,
          orderType: 'pickup',
          customerName: gift.customerName,
          customerPhone: gift.customerPhone,
          receiverName: mum.name,
          receiverPhone: mum.phone,
          isGift: true,
          giftHidePrices: true,
          giftHideSender: true,
          items: item,
          ...over,
        })
        .expect(201);
      return body<{ id: number; cashProblem: string | null }>(res);
    }
    const press = (shop: W5Shop, id: number, what: string, send: Row = {}) =>
      request(http())
        .post(`${drafts}/${id}/${what}`)
        .set(fx.auth(shop))
        .send(send);
    const placed = async (res: request.Response) =>
      fx.orderRow(body<{ convertedOrderId: number }>(res).convertedOrderId);

    it('refuses cash from the receiver, and takes one already paid with its promises', async () => {
      const { shop, item } = await giftShop('gift-staff');
      const d = await draft(shop, item);
      expect(d.cashProblem).toContain('payment link');
      const cash = await press(shop, d.id, 'cod');
      expect(cash.status).toBe(400);
      expect(said(cash)).toContain('would be asked for the money');
      const paid = await press(shop, d.id, 'mark-paid', { method: 'cash' });
      expect(paid.status).toBe(201);
      expect(await placed(paid)).toMatchObject({
        isGift: true,
        giftHidePrices: true,
        giftHideSender: true,
        paymentStatus: 'paid',
      });
    });

    it('takes cash at the door only when nothing was promised and the shop has no other way', async () => {
      const { shop, item } = await giftShop('gift-staff-door');
      online.delete(shop.shopId);
      const secret = await draft(shop, item);
      expect((await press(shop, secret.id, 'cod')).status).toBe(400);
      const plain = await draft(shop, item, {
        giftHidePrices: false,
        giftHideSender: false,
      });
      expect(plain.cashProblem).toBeNull();
      const ok = await press(shop, plain.id, 'cod');
      expect(ok.status).toBe(201);
      expect(await placed(ok)).toMatchObject({ isGift: true });
    });

    it('is no gift once the receiver is taken off, or while gift options are off', async () => {
      const { shop, item } = await giftShop('gift-staff-off');
      const d = await draft(shop, item);
      const edited = await request(http())
        .patch(`${drafts}/${d.id}`)
        .set(fx.auth(shop))
        .send({ receiverName: null, receiverPhone: null, isGift: false })
        .expect(200);
      expect(edited.body).toMatchObject({
        receiverName: null,
        isGift: false,
        giftHideSender: false,
        cashProblem: null,
      });
      await fx.setShop(shop, { giftOptionsEnabled: false });
      const off = await draft(shop, item);
      expect(off).toMatchObject({ isGift: false, cashProblem: null });
      expect((await press(shop, off.id, 'cod')).status).toBe(201);
    });
  });

  describe('saved recipients', () => {
    it('belong to one customer of one shop', async () => {
      const { shop } = await giftShop('gift-own');
      const other = await giftShop('gift-own-b');
      const a = await customer(shop);
      const b = await customer(shop);
      const c = await customer(other.shop);
      const made = await as(request(http()).post(people(shop)), a)
        .send({
          ...mum,
          occasions: [{ name: 'Birthday', month: 2, day: 14, remind: true }],
        })
        .expect(201);
      const id = body<{ id: number }>(made).id;
      for (const s of [b, c]) {
        const base = people(s === b ? shop : other.shop);
        const list = await as(request(http()).get(base), s).expect(200);
        expect(body<{ recipients: unknown[] }>(list).recipients).toEqual([]);
        await as(request(http()).put(`${base}/${id}`), s)
          .send(mum)
          .expect(404);
        await as(request(http()).delete(`${base}/${id}`), s).expect(404);
        await as(request(http()).get(`${base}/${id}/last-order`), s).expect(
          404,
        );
      }
      await request(http()).get(people(shop)).expect(401);
      await as(request(http()).post(people(shop)), a)
        .send({
          ...mum,
          occasions: [{ name: 'X', month: 2, day: 31, remind: false }],
        })
        .expect(400);
    });

    it('are kept from checkout only when asked, and can be ordered for again', async () => {
      const { shop, item, product } = await giftShop('gift-save');
      const s = await customer(shop);
      const place = (extra: Row) =>
        as(request(http()).post(`/public/${shop.slug}/orders`), s)
          .send({
            outletId: shop.outletId,
            orderType: 'pickup',
            items: item,
            ...gift,
            ...extra,
          })
          .expect(201);
      const list = async () =>
        body<{ recipients: Row[] }>(
          await as(request(http()).get(people(shop)), s).expect(200),
        ).recipients;
      await place({});
      expect(await list()).toHaveLength(0);
      await place({ saveRecipient: true });
      await place({ saveRecipient: true });
      // Not paid: there is no order to repeat yet.
      expect((await list())[0].hasOrder).toBe(false);
      for (const o of await fx.shopOrderIds(shop)) await fx.asPlacedBefore(o);
      const [saved, ...rest] = await list();
      expect(rest).toHaveLength(0);
      expect(saved).toMatchObject({ name: mum.name, hasOrder: true });
      const last = await as(
        request(http()).get(`${people(shop)}/${String(saved.id)}/last-order`),
        s,
      ).expect(200);
      expect(body<Row>(last).items).toEqual([
        { productId: product.id, variantId: null, quantity: 1 },
      ]);
      // Without a session nothing is saved and the order still goes through.
      await fx.storefrontOrder(shop, item, { ...gift, saveRecipient: true });
      expect(await list()).toHaveLength(1);
    });
  });

  describe('reminders', () => {
    // 10 February 2027, 10:00 in Dubai: four days before the date.
    const now = new Date('2027-02-10T06:00:00Z');
    async function withDate(prefix: string, over: Row = {}) {
      const { shop } = await giftShop(prefix);
      const s = await customer(shop);
      await as(request(http()).post(people(shop)), s)
        .send({
          ...mum,
          occasions: [
            { name: 'Birthday', month: 2, day: 14, remind: true, ...over },
          ],
        })
        .expect(201);
      return { shop, s };
    }
    const send = (shop: W5Shop, at = now) => reminders.sendDue(at, shop.shopId);

    it('go out once, to the customer, and stop with one tap', async () => {
      const { shop, s } = await withDate('gift-rem');
      const sent = await Promise.all([send(shop), send(shop), send(shop)]);
      expect(sent.reduce((a, b) => a + b, 0)).toBe(1);
      expect(mails).toHaveLength(1);
      expect(mails[0]).toContain(`to=${s.email}`);
      expect(mails[0]).toContain('Mariam Recipient: Birthday on 14 February');
      expect(mails[0]).toContain('List-Unsubscribe-Post');
      const [k] = await db.query<RowDataPacket[]>(
        `SELECT token FROM giftreminderconsent WHERE customerId = ?`,
        [s.id],
      );
      const stop = `/public/reminders/stop?token=${String(k.token)}`;
      // Opening the link changes nothing.
      await request(http()).get(stop).expect(200);
      const nextYear = new Date('2028-02-10T06:00:00Z');
      await request(http()).post(stop).expect(201);
      await request(http()).post(stop).expect(201);
      expect(await send(shop, nextYear)).toBe(0);
      await request(http())
        .post(`/public/reminders/stop?token=${'0'.repeat(64)}`)
        .expect(404);
    });

    it('come back the next year', async () => {
      const { shop } = await withDate('gift-rem-year');
      expect(await send(shop)).toBe(1);
      expect(await send(shop, new Date('2028-02-10T06:00:00Z'))).toBe(1);
    });

    it.each([
      ['was not asked for', { remind: false }, null],
      ['is not due yet', { remindDaysBefore: 3 }, null],
      [
        'has an address nobody confirmed',
        {},
        `UPDATE customer SET verifiedEmail = NULL WHERE id = ?`,
      ],
    ])('stay away when the date %s', async (_n, over, sql) => {
      const { shop, s } = await withDate(`gift-rem-no${++n}`, over);
      if (sql) await db.execute(sql, [s.id]);
      expect(await send(shop)).toBe(0);
    });

    it('wait for the daytime, and stop when the shop turns them off', async () => {
      const { shop } = await withDate('gift-rem-night');
      expect(await send(shop, new Date('2027-02-10T00:00:00Z'))).toBe(0);
      await fx.setShop(shop, { occasionRemindersEnabled: false });
      expect(await send(shop)).toBe(0);
    });
  });

  describe('privacy', () => {
    it('exports the recipients, and deletes them with the account', async () => {
      const { shop, item } = await giftShop('gift-gdpr');
      const s = await customer(shop, '0559998877');
      await as(request(http()).post(people(shop)), s)
        .send({
          ...mum,
          occasions: [{ name: 'Birthday', month: 5, day: 1, remind: true }],
        })
        .expect(201);
      const done = orderId(await fx.storefrontOrder(shop, item, gift));
      const open = orderId(await fx.storefrontOrder(shop, item, gift));
      for (const id of [done, open])
        await giveOrderTo(db, await fx.asPlacedBefore(id), s.id);
      await slip(shop, done);
      await request(http())
        .post('/invoices')
        .set(fx.auth(shop))
        .send({ orderId: done, type: 'INVOICE' })
        .expect(201);
      await db.execute(
        `UPDATE \`order\` SET status = 'delivered' WHERE id = ?`,
        [done],
      );
      const account = `/public/${shop.slug}/account`;
      const out = JSON.stringify(
        (await as(request(http()).get(`${account}/export`), s).expect(200))
          .body,
      );
      expect(out).toContain('"recipients":[{');
      expect(out).toContain('With love');
      expect(out).toContain('reminderConsent');

      const asked = await as(request(http()).delete(`${account}/me`), s).expect(
        202,
      );
      const token = body<{ confirmationToken: string }>(
        asked,
      ).confirmationToken;
      await as(
        request(http()).delete(`${account}/me/confirm?token=${token}`),
        s,
      ).expect(200);
      const left = await db.query<RowDataPacket[]>(
        `SELECT id FROM giftrecipient WHERE customerId = ?`,
        [s.id],
      );
      expect(left).toHaveLength(0);
      const gone = {
        receiverName: null,
        receiverPhone: null,
        receiverMessage: null,
        customerAddress: '',
      };
      expect(await fx.orderRow(done)).toMatchObject(gone);
      const [inv] = await db.query<RowDataPacket[]>(
        `SELECT snapshotJson FROM invoice WHERE orderId = ? AND type = 'INVOICE'`,
        [done],
      );
      expect(JSON.stringify(inv.snapshotJson)).not.toContain('Mariam');
      // Still on its way: the rider needs it. Cleared once it has arrived.
      expect(await fx.orderRow(open)).toMatchObject({ receiverName: mum.name });
      await db.execute(
        `UPDATE \`order\` SET status = 'delivered' WHERE id = ?`,
        [open],
      );
      await clearRecipientsOnOrders(db, null);
      expect(await fx.orderRow(open)).toMatchObject(gone);
    });

    it('moves the recipients when two customers are merged', async () => {
      const { shop } = await giftShop('gift-merge');
      const keep = await customer(shop);
      const dup = await customer(shop);
      await as(request(http()).post(people(shop)), dup)
        .send(mum)
        .expect(201);
      // Only one of the two may have a login of its own.
      await db.execute(`UPDATE customer SET passwordHash = NULL WHERE id = ?`, [
        dup.id,
      ]);
      await request(http())
        .post(`/customers/${keep.id}/merge`)
        .set(fx.auth(shop))
        .send({ duplicateIds: [dup.id], confirm: 'MERGE' })
        .expect(201);
      const list = await as(request(http()).get(people(shop)), keep).expect(
        200,
      );
      expect(body<{ recipients: Row[] }>(list).recipients).toHaveLength(1);
    });
  });
});
