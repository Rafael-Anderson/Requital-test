/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { addDays, todayIn } from '../src/fulfilment-limits/day-plan';
import { PosBookingsService } from '../src/pos/pos-bookings.service';
import { createStaffToken } from './helpers/staff-login';
import {
  addProduct,
  newKey,
  openTill,
  signUpPosShop,
  type PosShop,
} from './helpers/pos';

describe('Guests of the point of sale (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let other: PosShop;
  let waiter: string;
  let soup: number;
  let secret: number;
  let tables: number[];
  let codes: string[];
  let kiosk: string;
  let shiftId: number;
  const run = Date.now();
  const slug = `gst-${run}`;
  const otherSlug = `gstb-${run}`;

  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
    token = shop.token,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const guest = (method: 'get' | 'post', path: string, body?: object) => {
    const r = request(app.getHttpServer())[method](`/public/${slug}/${path}`);
    return body ? r.send(body) : r;
  };
  const settings = (body: object) =>
    call('put', '/pos/settings', body).expect(200);
  const requests = async (token = shop.token) =>
    (
      await call(
        'get',
        `/pos/guests?outletId=${shop.outletId}`,
        undefined,
        token,
      ).expect(200)
    ).body;
  const order = (productId = soup, quantity = 2, total = 40, extra = {}) => ({
    key: newKey('guest'),
    items: [{ productId, quantity }],
    expectedTotal: total,
    ...extra,
  });
  const billAt = async (table: number) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT t.id, t.clientKey, t.label FROM postabtable x JOIN postab t ON t.id = x.tabId
          WHERE x.tableId = ? AND t.status = 'open' ORDER BY t.id`,
        [table],
      )
    )[0];
  const linesOf = async (key: string) =>
    (await call('get', `/pos/tabs/${key}`).expect(200)).body.lines.map(
      (l: any) => [l.name, l.quantity],
    );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, slug);
    other = await signUpPosShop(app, db, otherSlug);
    soup = await addProduct(app, shop.token, 'Soup', 20);
    secret = await addProduct(app, shop.token, 'Staff meal', 5);
    shiftId = await openTill(app, shop);
    await settings({ mode: 'restaurant' });
    waiter = await createStaffToken(
      app,
      shop.token,
      `gst${run}`,
      'waiter',
      shop.outletId,
    );
    const plan = await call('put', '/pos/plan', {
      outletId: shop.outletId,
      floors: [
        {
          name: 'Inside',
          tables: [2, 4, 6].map((seats, i) => ({
            name: `${i + 1}`,
            seats,
            shape: 'square',
            x: i * 2,
            y: 0,
            w: 2,
            h: 2,
          })),
        },
      ],
    }).expect(200);
    tables = plan.body.floors[0].tables.map((t: any) => t.id);
    const made = await call('post', '/pos/codes', {
      outletId: shop.outletId,
    }).expect(200);
    const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;
    codes = tables.map((id) =>
      tokenOf(made.body.tables.find((t: any) => t.id === id).url),
    );
    kiosk = tokenOf(made.body.kiosk);
  });
  afterAll(() => app.close());

  describe('a phone at a table', () => {
    it('works only once the owner switched it on, and only with a code of this shop', async () => {
      await guest('get', `table?token=${codes[0]}`).expect(404);
      await settings({ guestOrders: 'menu' });
      const { body } = await guest('get', `table?token=${codes[0]}`).expect(
        200,
      );
      expect(body.table).toBe('1');
      expect(body.ordering).toBe(false);
      expect(body.products.map((p: any) => p.name).sort()).toEqual([
        'Soup',
        'Staff meal',
      ]);
      // Nothing about stock numbers, codes or costs.
      expect(Object.keys(body.products[0]).sort()).toEqual([
        'about',
        'categories',
        'choices',
        'id',
        'image',
        'name',
        'price',
        'soldOut',
        'variants',
        'wasPrice',
      ]);
      await guest('post', `table/orders?token=${codes[0]}`, order()).expect(
        400,
      );
      await guest('get', 'table').expect(404);
      await guest('get', `table?token=${'0'.repeat(32)}`).expect(404);
      await request(app.getHttpServer())
        .get(`/public/${otherSlug}/table?token=${codes[0]}`)
        .expect(404);
    });

    it('waits for the staff, who put it on the bill once', async () => {
      await settings({ guestOrders: 'ask' });
      const mine = order(soup, 2, 40, {
        items: [{ productId: soup, quantity: 2, note: 'No salt' }],
      });
      const sent = await Promise.all([
        guest('post', `table/orders?token=${codes[0]}`, mine),
        guest('post', `table/orders?token=${codes[0]}`, mine),
      ]);
      expect(sent.map((r) => [r.status, r.body.status])).toEqual([
        [200, 'waiting'],
        [200, 'waiting'],
      ]);
      expect(await billAt(tables[0])).toBeUndefined();
      const list = (await requests(waiter)).requests;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        kind: 'order',
        table: { name: '1' },
        total: '40',
        items: [{ name: 'Soup', quantity: 2, note: 'No salt' }],
      });
      // Another shop knows nothing of it.
      await call(
        'post',
        `/pos/guests/${list[0].id}/accept`,
        {},
        other.token,
      ).expect(404);
      const both = await Promise.all([
        call('post', `/pos/guests/${list[0].id}/accept`, {}, waiter),
        call('post', `/pos/guests/${list[0].id}/accept`, {}),
      ]);
      expect(both.some((r) => r.status === 200)).toBe(true);
      const bill = await billAt(tables[0]);
      expect(await linesOf(bill.clientKey as string)).toEqual([['Soup', 2]]);
      const state = await guest(
        'get',
        `table/orders?token=${codes[0]}&keys=${mine.key}`,
      ).expect(200);
      expect(state.body).toEqual([
        {
          key: mine.key,
          kind: 'order',
          status: 'accepted',
          leftOut: [],
          reason: null,
        },
      ]);
      // Another table's phone cannot ask about it.
      const elsewhere = await guest(
        'get',
        `table/orders?token=${codes[1]}&keys=${mine.key}`,
      ).expect(200);
      expect(elsewhere.body).toEqual([]);
    });

    it('goes straight to the bill only where staff opened the table', async () => {
      await settings({ guestOrders: 'direct' });
      const seated = await guest(
        'post',
        `table/orders?token=${codes[0]}`,
        order(soup, 1, 20),
      ).expect(200);
      expect(seated.body.status).toBe('accepted');
      const empty = await guest(
        'post',
        `table/orders?token=${codes[1]}`,
        order(soup, 1, 20),
      ).expect(200);
      expect(empty.body.status).toBe('waiting');
      expect(await billAt(tables[1])).toBeUndefined();
      const bill = await billAt(tables[0]);
      expect(await linesOf(bill.clientKey as string)).toEqual([
        ['Soup', 2],
        ['Soup', 1],
      ]);
      const [waiting] = (await requests()).requests;
      await call('post', `/pos/guests/${waiting.id}/refuse`, {
        reason: 'The kitchen is closed',
      }).expect(200);
      await call('post', `/pos/guests/${waiting.id}/accept`, {}).expect(409);
      const told = await guest(
        'get',
        `table/orders?token=${codes[1]}&keys=${empty.body.key}`,
      ).expect(200);
      expect(told.body[0]).toMatchObject({
        status: 'refused',
        reason: 'The kitchen is closed',
      });
    });

    it('never takes the price from the phone', async () => {
      const wrong = await guest(
        'post',
        `table/orders?token=${codes[0]}`,
        order(soup, 1, 1),
      ).expect(409);
      expect(wrong.body.code).toBe('guest_menu_changed');
    });

    it('sells only the categories the owner shows', async () => {
      const drinks = (
        await call('post', '/collections', { name: 'Shown' }).expect(201)
      ).body.id;
      await db.query(
        `INSERT INTO productcollection (productId, collectionId) VALUES (?, ?)`,
        [soup, drinks],
      );
      await call(
        'put',
        '/pos/guest-menu',
        { collectionIds: [drinks] },
        other.token,
      ).expect(404);
      await call('put', '/pos/guest-menu', { collectionIds: [drinks] }).expect(
        200,
      );
      const { body } = await guest('get', `table?token=${codes[0]}`).expect(
        200,
      );
      expect(body.products.map((p: any) => p.name)).toEqual(['Soup']);
      expect(body.categories.map((c: any) => c.name)).toEqual(['Shown']);
      await guest(
        'post',
        `table/orders?token=${codes[0]}`,
        order(secret, 1, 5),
      ).expect(409);
      await call('put', '/pos/guest-menu', { collectionIds: [] }).expect(200);
    });

    it('rings for the bill once, however often it is pressed', async () => {
      const ask = () =>
        guest('post', `table/call?token=${codes[0]}`, {
          key: newKey('call'),
          kind: 'bill',
        }).expect(200);
      const first = await ask();
      expect((await ask()).body.key).toBe(first.body.key);
      const [bell, ...rest] = (await requests(waiter)).requests;
      expect([bell.kind, rest.length]).toEqual(['bill', 0]);
      await call('post', `/pos/guests/${bell.id}/done`, {}, waiter).expect(200);
      expect((await requests()).requests).toEqual([]);
    });

    it('stops a phone that sends order after order', async () => {
      await settings({ guestOrders: 'ask' });
      const send = () =>
        guest('post', `table/orders?token=${codes[2]}`, order(soup, 1, 20));
      for (let i = 0; i < 5; i++) await send().expect(200);
      await send().expect(409);
      for (const r of (await requests()).requests)
        await call('post', `/pos/guests/${r.id}/refuse`, {}).expect(200);
    });

    it('ends an old code when a new one is made', async () => {
      const { body } = await call(
        'post',
        `/pos/codes/table/${tables[2]}`,
        {},
      ).expect(200);
      const now = new URL(
        body.tables.find((t: any) => t.id === tables[2]).url,
      ).searchParams.get('token');
      await guest('get', `table?token=${codes[2]}`).expect(404);
      await guest('get', `table?token=${now}`).expect(200);
      await call(
        'post',
        `/pos/codes/table/${tables[2]}`,
        {},
        other.token,
      ).expect(404);
    });
  });

  describe('the kiosk', () => {
    it('makes one bill at the till with a number, paid there', async () => {
      await guest('get', `kiosk?token=${kiosk}`).expect(404);
      await settings({ kioskOn: true });
      const menu = await guest('get', `kiosk?token=${kiosk}`).expect(200);
      expect(menu.body.eatHere).toBe(true);
      const mine = order(soup, 2, 40, { takeAway: false, place: '7' });
      const sent = await Promise.all([
        guest('post', `kiosk/orders?token=${kiosk}`, mine),
        guest('post', `kiosk/orders?token=${kiosk}`, mine),
      ]);
      for (const r of sent)
        expect([r.status, r.body.number, Number(r.body.total)]).toEqual([
          200, 1, 40,
        ]);
      const next = await guest(
        'post',
        `kiosk/orders?token=${kiosk}`,
        order(soup, 1, 20, { takeAway: true }),
      ).expect(200);
      expect(next.body.number).toBe(2);
      const held = await call(
        'get',
        `/pos/tabs?outletId=${shop.outletId}`,
      ).expect(200);
      const labels = held.body.map((t: any) => t.label);
      expect(labels).toEqual(
        expect.arrayContaining(['Kiosk 1, stand 7', 'Kiosk 2, takeaway']),
      );
      const bill = held.body.find((t: any) => t.label === 'Kiosk 1, stand 7');
      expect(await linesOf(bill.key)).toEqual([['Soup', 2]]);
      const paid = await call('post', `/pos/tabs/${bill.key}/payments`, {
        key: newKey('pay'),
        shiftId,
        method: 'cash',
        amount: 40,
        tendered: 40,
        expectedDue: 40,
      });
      expect(paid.status).toBe(200);
    });
  });

  describe('booking a table', () => {
    const day = addDays(todayIn('Asia/Dubai'), 3);
    const times = (guests: number, on = day) =>
      guest(
        'get',
        `booking/times?outletId=${shop.outletId}&day=${on}&guests=${guests}`,
      ).expect(200);
    const booking = (startsAt: string, extra = {}) => ({
      key: newKey('book'),
      outletId: shop.outletId,
      startsAt,
      guests: 2,
      name: 'Sara',
      phone: `05${String(Math.random()).slice(2, 10)}`,
      ...extra,
    });

    beforeAll(async () => {
      await db.query(
        `UPDATE shop SET published = 1, timezone = 'Asia/Dubai', countryCode = 'AE' WHERE id = ?`,
        [shop.shopId],
      );
      const open = { open: '12:00', close: '15:00', closed: false };
      await db.query(
        `UPDATE outlet SET businessHours = ? WHERE id = ? AND shopId = ?`,
        [
          JSON.stringify(
            Object.fromEntries(
              ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
                d,
                open,
              ]),
            ),
          ),
          shop.outletId,
          shop.shopId,
        ],
      );
    });

    it('is closed until the owner opens it', async () => {
      await guest('get', 'booking').expect(404);
      await settings({ bookingOn: true });
      const { body } = await guest('get', 'booking').expect(200);
      expect(body.outlets).toEqual([
        expect.objectContaining({ id: shop.outletId, maxGuests: 6 }),
      ]);
      expect((await times(2)).body.times).toHaveLength(5);
      expect((await times(7)).body.times).toEqual([]);
      await request(app.getHttpServer())
        .get(`/public/${otherSlug}/booking`)
        .expect(404);
    });

    it('gives the last table to one of two guests who press together', async () => {
      const at = (await times(6)).body.times[0] as string;
      const got = await Promise.all(
        [1, 2, 3].map(() =>
          guest('post', 'booking', booking(at, { guests: 6 })),
        ),
      );
      expect(got.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(got.find((r) => r.status === 409)!.body.code).toBe(
        'booking_taken',
      );
      expect((await times(6)).body.times).not.toContain(at);
      // Two people still fit at a smaller table.
      expect((await times(2)).body.times).toContain(at);
    });

    it('is booked once when it is sent twice, and shows only itself', async () => {
      const at = (await times(2)).body.times[0] as string;
      const mine = booking(at);
      const [a, b] = await Promise.all([
        guest('post', 'booking', mine).expect(200),
        guest('post', 'booking', mine).expect(200),
      ]);
      expect(a.body.token).toBe(b.body.token);
      const seen = await guest(
        'get',
        `booking/mine?token=${a.body.token}`,
      ).expect(200);
      expect(seen.body).toMatchObject({ status: 'waiting', guests: 2 });
      expect(JSON.stringify(seen.body)).not.toContain('Sara');
      await guest('get', `booking/mine?token=${'A'.repeat(32)}`).expect(404);
      const gone = await guest(
        'post',
        `booking/cancel?token=${a.body.token}`,
      ).expect(200);
      expect(gone.body.status).toBe('cancelled');
    });

    it('refuses a time the restaurant is not open, or a day staff closed', async () => {
      await guest('post', 'booking', booking(`${day}T03:00:00.000Z`)).expect(
        409,
      );
      const at = (await times(2)).body.times[0] as string;
      const close = (closed: boolean) =>
        call('put', '/pos/bookings/day', {
          outletId: shop.outletId,
          day,
          closed,
        }).expect(200);
      expect((await close(true)).body.closed).toBe(true);
      expect((await times(2)).body.times).toEqual([]);
      await guest('post', 'booking', booking(at)).expect(409);
      expect((await close(false)).body.closed).toBe(false);
    });

    it('lets one phone number hold three tables at most', async () => {
      const phone = '0501234567';
      for (const d of [4, 5, 6]) {
        const at = (await times(2, addDays(day, d))).body.times[0];
        await guest('post', 'booking', booking(at, { phone })).expect(200);
      }
      const at = (await times(2, addDays(day, 7))).body.times[0];
      await guest('post', 'booking', booking(at, { phone })).expect(409);
    });

    it('is answered by staff, with the text for WhatsApp and no number for the waiter', async () => {
      const at = (await times(2)).body.times[1] as string;
      await guest('post', 'booking?lang=ar', booking(at, { guests: 3 })).expect(
        200,
      );
      const list = async () =>
        (
          await call(
            'get',
            `/pos/bookings?outletId=${shop.outletId}&day=${day}`,
          ).expect(200)
        ).body.bookings;
      const one = (await list()).find((b: any) => b.guests === 3);
      expect([one.status, one.table.name, one.message]).toEqual([
        'waiting',
        '2',
        null,
      ]);
      await call(
        'post',
        `/pos/bookings/${one.id}/status`,
        { status: 'confirmed' },
        other.token,
      ).expect(404);
      await call('post', `/pos/bookings/${one.id}/status`, {
        status: 'confirmed',
      }).expect(200);
      const now = (await list()).find((b: any) => b.id === one.id);
      expect(now.message).toContain('Sara');
      expect(now.message).toMatch(/book-a-table\?token=[0-9A-F]{32}/);
      await call(
        'get',
        `/pos/bookings?outletId=${shop.outletId}`,
        undefined,
        waiter,
      ).expect(403);
      // Refusing after saying yes is a cancellation.
      await call('post', `/pos/bookings/${one.id}/status`, {
        status: 'refused',
      }).expect(409);
    });

    it('is taken by staff, moved, and opens the table when they arrive', async () => {
      const wall = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dubai',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date());
      const mine = {
        key: newKey('book'),
        outletId: shop.outletId,
        day: todayIn('Asia/Dubai'),
        time: wall,
        guests: 2,
        name: 'Omar',
        tableId: tables[1],
      };
      await call('post', '/pos/bookings', mine).expect(200);
      // The same table at the same time.
      await call('post', '/pos/bookings', {
        ...mine,
        key: newKey('book'),
      }).expect(409);
      const soon = (await requests(waiter)).bookings;
      const omar = soon.soon.find((b: any) => b.name === 'Omar');
      expect(omar).toMatchObject({ tableId: tables[1], sure: true });
      expect(omar).not.toHaveProperty('phone');
      await call('put', `/pos/bookings/${omar.id}/table`, {
        tableId: tables[2],
      }).expect(200);
      // Table 1 has people at it.
      await call(
        'post',
        `/pos/bookings/${omar.id}/seat`,
        { key: newKey('tab'), tableId: tables[0] },
        waiter,
      ).expect(409);
      const seated = await call(
        'post',
        `/pos/bookings/${omar.id}/seat`,
        { key: newKey('tab'), tableId: tables[2] },
        waiter,
      ).expect(200);
      expect(seated.body).toMatchObject({ guests: 2, label: 'Omar' });
      await call('post', `/pos/bookings/${omar.id}/seat`, {
        key: newKey('tab'),
        tableId: tables[1],
      }).expect(409);
      expect(await billAt(tables[1])).toBeUndefined();
    });

    it('forgets names and numbers ninety days after the visit', async () => {
      await db.query(
        `UPDATE posbooking SET startsAt = startsAt - INTERVAL 200 DAY WHERE shopId = ? AND name = 'Omar'`,
        [shop.shopId],
      );
      await app.get(PosBookingsService).forgetOld();
      const rows = await db.query<RowDataPacket[]>(
        `SELECT name, phone FROM posbooking WHERE shopId = ? AND startsAt < NOW() - INTERVAL 90 DAY`,
        [shop.shopId],
      );
      expect(rows).toEqual([{ name: null, phone: null }]);
    });
  });
});
