import 'dotenv/config';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { CompanyCoreService } from '../src/company-sales/company-core.service';
import { CompanyJobsService } from '../src/company-sales/company-jobs.service';
import { DatabaseService } from '../src/database/database.service';
import { NomodClient } from '../src/payments/nomod/nomod-client';
import {
  asCustomer,
  registerCustomer,
  type CustomerSession,
} from './helpers/customer-session';
import { createStaff } from './helpers/staff-login';
import { body, makeFixtures, type W5Shop } from './helpers/w5-fixture';

jest.setTimeout(240000);

// Company sales from the first quote to the last payment, against a real database. The
// card company is a small fake: no call leaves the machine.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument */
const checkouts = new Map<
  string,
  { status: string; amount: string; currency: string; referenceId: string }
>();
let seq = 0;
const card = {
  createCheckout: jest.fn((_c: unknown, input: any) => {
    const id = `chk_cs_${process.pid}_${++seq}`;
    checkouts.set(id, {
      status: 'created',
      amount: input.amounts.amount,
      currency: input.amounts.currency,
      referenceId: input.referenceId,
    });
    return Promise.resolve({
      id,
      url: `https://pay.nomod.test/${id}`,
      status: 'created',
      amount: input.amounts.amount,
      currency: input.amounts.currency,
      referenceId: input.referenceId,
    });
  }),
  getCheckout: jest.fn((_c: unknown, id: string) => {
    const c = checkouts.get(id);
    return c
      ? Promise.resolve({ id, url: null, ...c })
      : Promise.reject(new Error('unknown checkout'));
  }),
  refund: jest.fn(),
  testConnection: jest
    .fn()
    .mockResolvedValue({ ok: true, rejected: false, message: 'ok' }),
};

describe('Company sales (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  let b: W5Shop;
  let off: W5Shop;
  let manager: string;
  let clerk: string;
  let branch: string;
  let cashier: string;
  let clerkId: number;
  let outlet2: number;
  let rose: number;
  let today: string;
  let regionId: number;
  let webhook: { path: string; secret: string };

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = async (
    method: Method,
    path: string,
    token: string | null,
    send: object | undefined,
    status: number,
  ): Promise<any> => {
    let req = request(app.getHttpServer())[method](path);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    const res = send === undefined ? await req : await req.send(send);
    if (res.status !== status)
      throw new Error(
        `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return body<any>(res);
  };
  const CS = '/company-sales';
  const get = (path: string, token = a.adminToken, status = 200) =>
    call('get', `${CS}${path}`, token, undefined, status);
  const post = (
    path: string,
    data: object = {},
    status = 200,
    token = a.adminToken,
  ) => call('post', `${CS}${path}`, token, data, status);
  const put = (
    path: string,
    data: object,
    status = 200,
    token = a.adminToken,
  ) => call('put', `${CS}${path}`, token, data, status);
  const settings = (data: object, token = a.adminToken, status = 200) =>
    call('patch', `${CS}/settings`, token, data, status);
  const page = (path: string, data?: object, status = 200, shop = a) =>
    call(
      data ? 'post' : 'get',
      `/public/${shop.slug}${path}`,
      null,
      data,
      status,
    );
  const key = () => randomUUID();
  const day = (n: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const sql = (q: string, params: (string | number)[] = []) =>
    db.query<RowDataPacket[]>(q, params);

  const company = async (extra: object = {}, token = a.adminToken) =>
    (
      await post(
        '/companies',
        {
          kind: 'company',
          name: `Hotel ${f.uniq()}`,
          phone: '0501112233',
          ...extra,
        },
        201,
        token,
      )
    ).id as number;
  const line = (id: string, over: object = {}) => ({
    id,
    kind: 'item',
    text: null,
    productId: null,
    variantId: null,
    name: `Thing ${id}`,
    variantLabel: null,
    photo: null,
    quantity: 1,
    price: 100,
    autoPrice: false,
    discountPercent: 0,
    optional: false,
    taxable: true,
    ...over,
  });
  const content = (lines: object[], over: object = {}) => ({
    v: 1,
    intro: null,
    terms: null,
    lines,
    showDiscounts: true,
    discount: null,
    deposit: null,
    photos: [],
    orderType: 'pickup',
    address: null,
    regionId: null,
    area: null,
    deliveryDate: null,
    deliveryTimeSlot: null,
    receiverName: null,
    receiverPhone: null,
    note: null,
    poNumber: null,
    deliveryFee: null,
    ...over,
  });
  // A quote with these lines, saved and not sent.
  const quote = async (
    companyId: number,
    lines: object[],
    over: object = {},
    shop = a,
    fields: object = {},
  ) => {
    const q = await post(
      '/quotes',
      { companyId, outletId: shop.outletId },
      201,
      shop.adminToken,
    );
    return put(
      `/quotes/${q.id}`,
      {
        updatedAt: q.updatedAt,
        title: 'Lobby flowers',
        validUntil: q.validUntil,
        outletId: shop.outletId,
        content: content(lines, over),
        ...fields,
      },
      200,
      shop.adminToken,
    );
  };
  const tokenOf = (q: { link: string }) => q.link.split('/').pop()!;
  const sent = async (...args: Parameters<typeof quote>) => {
    const q = await quote(...args);
    return post(`/quotes/${q.id}/send`, {}, 200, (args[3] ?? a).adminToken);
  };
  const yes = (extras: string[], total: number, over: object = {}) => ({
    version: 1,
    extras,
    total,
    name: 'Mona Buyer',
    typed: 'Mona Buyer',
    ...over,
  });
  // A company order of one line of 100 for each piece, through a quote.
  const order = async (
    companyId: number,
    quantity = 1,
    price = 100,
    shop = a,
  ): Promise<{ id: number; number: number }> => {
    const q = await quote(
      companyId,
      [line('a', { quantity, price })],
      {},
      shop,
    );
    return (
      await post(
        `/quotes/${q.id}/accept`,
        { extras: [], name: 'By phone' },
        200,
        shop.adminToken,
      )
    ).order;
  };
  const invoice = (
    companyId: number,
    orders: object[],
    over: object = {},
    status = 201,
    token = a.adminToken,
  ) =>
    post(
      '/invoices',
      { kind: 'invoice', companyId, orders, clientKey: key(), ...over },
      status,
      token,
    );
  const pay = (
    companyId: number,
    amount: number,
    over: object = {},
    status = 201,
  ) =>
    post(
      `/companies/${companyId}/payments`,
      {
        direction: 'in',
        paidOn: today,
        method: 'bank',
        amount,
        currency: 'AED',
        clientKey: key(),
        ...over,
      },
      status,
    );
  const paidState = async (orderId: number) =>
    (
      await sql(`SELECT paymentStatus FROM \`order\` WHERE id = ?`, [orderId])
    )[0].paymentStatus as string;
  const deliver = (
    referenceId: string,
    total: string,
    eventId = randomUUID(),
  ) => {
    const raw = JSON.stringify({
      type: 'charge.completed',
      eventId,
      objectId: `chg_${eventId}`,
      data: { total, currency: 'AED', status: 'paid', referenceId },
    });
    const id = `msg_${randomUUID()}`;
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac(
      'sha256',
      Buffer.from(webhook.secret.replace(/^whsec_/, ''), 'base64'),
    )
      .update(`${id}.${ts}.${raw}`)
      .digest('base64');
    return request(app.getHttpServer())
      .post(webhook.path)
      .set('Content-Type', 'application/json')
      .set('svix-id', id)
      .set('svix-timestamp', String(ts))
      .set('svix-signature', `v1,${sig}`)
      .send(raw);
  };
  const lastCheckout = () => [...checkouts.values()].pop()!;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NomodClient)
      .useValue(card)
      .compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    f = makeFixtures(app, db);
    a = await f.setupShop('csa');
    b = await f.setupShop('csb');
    off = await f.setupShop('csoff');
    for (const s of [a, b])
      await db.execute(
        `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'company_sales', 1)`,
        [s.shopId],
      );
    // Shop a adds the tax, shop b has it in the price.
    await db.execute(
      `UPDATE shop SET taxInclusive = 0, trn = '100123456700003', legalName = 'A Shop LLC' WHERE id = ?`,
      [a.shopId],
    );
    for (const s of [a, b]) {
      await db.execute(
        `UPDATE shop SET currency = 'AED', timezone = 'Asia/Dubai', countryCode = 'AE' WHERE id = ?`,
        [s.shopId],
      );
      await db.execute(
        `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
        [s.shopId],
      );
    }
    for (const s of [a, b, off]) {
      const p = await f.createProduct(s, { name: 'Rose box', price: 80 });
      if (s === a) rose = p.id;
      await f.publish(s);
    }
    outlet2 = (
      await call('post', '/outlets', a.adminToken, { name: 'Second' }, 201)
    ).id;
    manager = (await createStaff(app, a.adminToken, 'cs-mgr', 'manager')).token;
    const c = await createStaff(app, a.adminToken, 'cs-clerk', 'order_manager');
    clerk = c.token;
    clerkId = c.userId;
    branch = (await createStaff(app, a.adminToken, 'cs-br', 'branch', outlet2))
      .token;
    cashier = (
      await createStaff(app, a.adminToken, 'cs-cash', 'cashier', a.outletId)
    ).token;
    regionId = (
      await sql(
        `SELECT id FROM region WHERE countryCode = 'AE' ORDER BY sortOrder LIMIT 1`,
      )
    )[0].id as number;
    webhook = {
      path: '',
      secret: `whsec_${randomBytes(24).toString('base64')}`,
    };
    await call(
      'patch',
      '/payment-settings/stripe',
      a.adminToken,
      { enabled: false },
      200,
    );
    webhook.path = (
      await call(
        'patch',
        '/payment-settings/nomod',
        a.adminToken,
        {
          enabled: true,
          credentials: { apiKey: 'key-cs', webhookSecret: webhook.secret },
        },
        200,
      )
    ).find((r: any) => r.provider === 'nomod').webhookPath;
    today = (await get('/overview')).today;
  });

  afterAll(async () => {
    await db.execute(
      `UPDATE companycharge SET status = 'expired' WHERE shopId = ? AND status = 'open'`,
      [a.shopId],
    );
    await app.close();
  });

  describe('who may see what', () => {
    it('does not exist for a shop without the feature', async () => {
      await get('/companies', off.adminToken, 404);
      await get('/quotes', off.adminToken, 404);
      await page(`/quotes/${'0'.repeat(32)}`, undefined, 404, off);
      await page(`/company-invoices/${'0'.repeat(32)}`, undefined, 404, off);
    });

    it('keeps the cashier out, and money away from the order desk and a branch', async () => {
      const c = await company();
      await get('/companies', cashier, 403);
      await get('/quotes', cashier, 403);
      for (const token of [clerk, branch]) {
        await get(`/companies/${c}`, token);
        for (const path of [
          '/owed',
          '/payments',
          '/invoices',
          '/waiting',
          '/sales-report?month=2026-12',
          `/companies/${c}/statement?from=${today}&to=${today}`,
        ])
          await get(path, token, 403);
      }
      await get('/owed', manager);
      await settings({ paymentDays: 5 }, manager, 403);
    });

    it('does not let the order desk set terms, limit or price list', async () => {
      const made = await call(
        'post',
        `${CS}/companies`,
        clerk,
        { kind: 'company', name: 'Desk', creditLimit: 9000 },
        403,
      );
      expect(made.message).toBeTruthy();
      const c = await company({ paymentDays: 30, creditLimit: 500 });
      const seen = await get(`/companies/${c}`, clerk);
      // Saved by the desk with the same money fields: nothing is lost.
      await put(
        `/companies/${c}`,
        { kind: 'company', name: seen.name, phone: '0501112233' },
        200,
        clerk,
      );
      const after = await get(`/companies/${c}`);
      expect([after.paymentDays, after.creditLimit]).toEqual([30, 500]);
    });

    it("answers another shop's rows like missing ones", async () => {
      const c = await company();
      const q = await sent(c, [line('a')]);
      await get(`/companies/${c}`, b.adminToken, 404);
      await get(`/quotes/${q.id}`, b.adminToken, 404);
      await post(
        '/quotes',
        { companyId: c, outletId: b.outletId },
        404,
        b.adminToken,
      );
      await page(`/quotes/${tokenOf(q)}`, undefined, 404, b);
      const mine = await company({}, b.adminToken);
      await post(
        '/quotes',
        { companyId: mine, outletId: a.outletId },
        404,
        b.adminToken,
      );
    });

    it('keeps a branch at its own quotes', async () => {
      const c = await company();
      const q = await quote(c, [line('a')]);
      await get(`/quotes/${q.id}`, branch, 404);
      await post(
        '/quotes',
        { companyId: c, outletId: a.outletId },
        404,
        branch,
      );
      const own = await post(
        '/quotes',
        { companyId: c, outletId: outlet2 },
        201,
        branch,
      );
      expect(own.margin).toBeNull();
      const list = await get('/quotes', branch);
      expect(list.data.map((x: any) => x.id)).toEqual([own.id]);
    });

    it('checks the shape of a tax number', async () => {
      await post(
        '/companies',
        { kind: 'company', name: 'Wrong', trn: '12345' },
        400,
      );
      const c = await company({ trn: '100 1234 5670 0003' });
      expect((await get(`/companies/${c}`)).trn).toBe('100123456700003');
    });
  });

  describe('quotes', () => {
    it('goes from the builder to the customer to one normal order', async () => {
      const c = await company({ legalName: 'Hotel LLC' });
      const q = await sent(
        c,
        [
          line('s', { kind: 'section', text: 'The lobby', name: null }),
          line('a', { quantity: 3, price: 100, discountPercent: 10 }),
          line('x', { optional: true, price: 50 }),
          line('n', { kind: 'note', text: 'Fresh every week', name: null }),
        ],
        {
          terms: 'Pay in 30 days',
          discount: { type: 'fixed', value: 20 },
          deposit: { type: 'percent', value: 50 },
          poNumber: 'PO-77',
        },
      );
      // 3 x 90 = 270, less 20 = 250, tax 12.50.
      expect(Number(q.bill.total)).toBe(262.5);
      const token = tokenOf(q);
      expect(token).toMatch(/^[0-9a-f]{32}$/);
      const p = await page(`/quotes/${token}`);
      expect(p.state).toBe('sent');
      expect(p.quote.bill).toEqual({
        subtotal: 270,
        discount: 20,
        deliveryFee: 0,
        tax: 12.5,
        total: 262.5,
        deposit: 131.25,
      });
      expect(p.quote.lines[1]).toMatchObject({
        fullPrice: 100,
        discountPercent: 10,
        price: 90,
        amount: 270,
      });
      // Reading the page counts only when the page says so.
      expect((await get(`/quotes/${q.id}`)).state).toBe('sent');
      await page(`/quotes/${token}/seen`, { version: 1 });
      await page(`/quotes/${token}/seen`, { version: 1 });
      expect((await get(`/quotes/${q.id}`)).state).toBe('seen');
      const withExtra = await page(`/quotes/${token}/price`, {
        version: 1,
        extras: ['x'],
      });
      expect(withExtra.total).toBe(315);
      await page(`/quotes/${token}/price`, { version: 1, extras: ['a'] }, 400);
      await page(`/quotes/${token}/accept`, yes(['x'], 262.5), 409);
      await page(
        `/quotes/${token}/accept`,
        yes(['x'], 315, { drawn: [[[1, 1]]] }),
        400,
      );
      const done = await page(`/quotes/${token}/accept`, yes(['x'], 315));
      expect(done.state).toBe('accepted');
      expect(done.accepted).toMatchObject({
        name: 'Mona Buyer',
        version: 1,
        extras: ['x'],
      });
      expect(done.quote.bill.total).toBe(315);
      const staff = await get(`/quotes/${q.id}`);
      expect(staff.orderProblem).toBeNull();
      // The list says what they agreed to, with the extra.
      const { data } = await get(`/quotes?companyId=${c}`);
      expect(data.find((x: any) => x.id === q.id).total).toBe(315);
      expect(staff.order).toMatchObject({
        total: 315,
        paymentStatus: 'unpaid',
      });
      expect(
        staff.events.filter((e: any) => e.kind === 'accepted')[0],
      ).toMatchObject({
        by: 'Mona Buyer',
        byStaff: false,
        version: 1,
        signature: { typed: 'Mona Buyer' },
      });
      const [o] = await sql(
        `SELECT o.*, co.poNumber, co.companyId FROM \`order\` o JOIN companyorder co ON co.orderId = o.id WHERE o.id = ?`,
        [staff.order.id],
      );
      expect(o).toMatchObject({
        paymentMethod: 'on_account',
        poNumber: 'PO-77',
        companyId: c,
      });
      await page(`/quotes/${token}/accept`, yes(['x'], 315), 409);
      await post(`/quotes/${q.id}/cancel`, {}, 409);
    });

    it('says yes once when it is pressed several times together', async () => {
      const q = await sent(await company(), [line('a')]);
      const token = tokenOf(q);
      const res = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app.getHttpServer())
            .post(`/public/${a.slug}/quotes/${token}/accept`)
            .send(yes([], 105)),
        ),
      );
      expect(res.filter((r) => r.status === 200)).toHaveLength(1);
      const [n] = await sql(
        `SELECT COUNT(*) AS n FROM companyorder WHERE quoteId = ?`,
        [q.id],
      );
      expect(Number(n.n)).toBe(1);
      const again = await Promise.all(
        [1, 2, 3].map(() => post(`/quotes/${q.id}/order`)),
      );
      expect(new Set(again.map((x) => x.order.id)).size).toBe(1);
    });

    it('shows nothing about cost, margin or staff to the customer', async () => {
      const q = await sent(await company({ notes: 'slow payer' }), [
        line('a', { productId: rose, name: null, autoPrice: true }),
      ]);
      expect(q.margin).not.toBeNull();
      const text = JSON.stringify(await page(`/quotes/${tokenOf(q)}`));
      for (const word of [
        'margin',
        'unitCost',
        'priceListId',
        'slow payer',
        'autoPrice',
        'salesperson',
        'byUserId',
        'stockWarnings',
      ])
        expect(text).not.toContain(word);
    });

    it('hides line discounts when the shop wants that', async () => {
      const q = await sent(
        await company(),
        [line('a', { discountPercent: 25 })],
        { showDiscounts: false },
      );
      const p = await page(`/quotes/${tokenOf(q)}`);
      expect(p.quote.lines[0]).toMatchObject({
        fullPrice: null,
        discountPercent: null,
        price: 75,
      });
      // Only these: the name of a test shop has digits of its own.
      expect(JSON.stringify([p.quote.lines, p.quote.bill])).not.toContain('25');
    });

    it('keeps the sent version until a new one is sent', async () => {
      const q = await sent(await company(), [line('a')]);
      const token = tokenOf(q);
      const edited = await put(`/quotes/${q.id}`, {
        updatedAt: q.updatedAt,
        validUntil: q.validUntil,
        outletId: a.outletId,
        content: content([line('a', { price: 200 })]),
      });
      expect(edited.isChanged).toBe(true);
      expect((await page(`/quotes/${token}`)).quote.bill.total).toBe(105);
      // The second editor had the old page open.
      const old = await put(
        `/quotes/${q.id}`,
        {
          updatedAt: q.updatedAt,
          validUntil: q.validUntil,
          outletId: a.outletId,
          content: content([line('a', { price: 1 })]),
        },
        409,
      );
      expect(old.code).toBe('quote_changed');
      await post(`/quotes/${q.id}/send`);
      const p = await page(`/quotes/${token}`);
      expect([p.version, p.quote.bill.total]).toEqual([2, 210]);
      await page(`/quotes/${token}/accept`, yes([], 105), 409);
      // Sent again without a change: still version 2.
      expect((await post(`/quotes/${q.id}/send`)).version).toBe(2);
    });

    it('takes a question, an answer and a no with a reason', async () => {
      const q = await sent(await company(), [line('a')]);
      const token = tokenOf(q);
      await page(`/quotes/${token}/question`, {
        name: 'Mona',
        text: 'Can it be white?',
      });
      await post(`/quotes/${q.id}/answer`, { text: 'Yes, of course' });
      const p = await page(`/quotes/${token}`);
      expect(p.talk.map((t: any) => [t.fromShop, t.text])).toEqual([
        [false, 'Can it be white?'],
        [true, 'Yes, of course'],
      ]);
      const no = await page(`/quotes/${token}/decline`, {
        version: 1,
        reason: 'Too expensive',
      });
      expect(no.state).toBe('declined');
      await page(`/quotes/${token}/accept`, yes([], 105), 409);
      const staff = await get(`/quotes/${q.id}`);
      expect(staff.events.pop()).toMatchObject({
        kind: 'declined',
        text: 'Too expensive',
      });
    });

    it('is over after its last day', async () => {
      const q = await sent(await company(), [line('a')]);
      await db.execute(`UPDATE quote SET validUntil = ? WHERE id = ?`, [
        day(-1),
        q.id,
      ]);
      const token = tokenOf(q);
      expect((await page(`/quotes/${token}`)).state).toBe('expired');
      expect(
        (await page(`/quotes/${token}/accept`, yes([], 105), 409)).code,
      ).toBe('quote_expired');
      expect(
        (await get('/quotes?state=expired')).data.map((x: any) => x.id),
      ).toContain(q.id);
      await post(`/quotes/${q.id}/send`, {}, 400);
    });

    it('uses the price list of the company until the price is typed', async () => {
      const id = (
        await db.execute(
          `INSERT INTO pospricelist (shopId, name) VALUES (?, ?)`,
          [a.shopId, `Hotels ${f.uniq()}`],
        )
      ).insertId;
      await db.execute(
        `INSERT INTO pospricelistprice (priceListId, productId, price) VALUES (?, ?, 60)`,
        [id, rose],
      );
      const c = await company({ priceListId: id });
      const q = await quote(c, [
        line('a', { productId: rose, name: null, autoPrice: true, price: 0 }),
        line('b', { productId: rose, name: null, price: 71 }),
      ]);
      expect(q.content.lines.map((l: any) => l.price)).toEqual([60, 71]);
    });

    it('keeps an accepted quote when the order cannot be made yet', async () => {
      const c = await company();
      const q = await sent(c, [line('a')], {
        orderType: 'delivery',
        regionId,
        deliveryFee: 20,
      });
      // Tax on 100; the shop puts none on the delivery.
      expect(Number(q.bill.total)).toBe(125);
      // The region it goes to is gone from the shop's country by the time of the yes.
      await db.execute(`UPDATE shop SET countryCode = 'KW' WHERE id = ?`, [
        a.shopId,
      ]);
      const p = await page(`/quotes/${tokenOf(q)}/accept`, yes([], 125));
      expect([p.state, p.pay]).toEqual(['accepted', null]);
      const stuck = await get(`/quotes/${q.id}`);
      expect(stuck.order).toBeNull();
      expect(stuck.orderProblem).toBeTruthy();
      expect((await get('/overview')).problems.map((x: any) => x.id)).toContain(
        q.id,
      );
      await db.execute(`UPDATE shop SET countryCode = 'AE' WHERE id = ?`, [
        a.shopId,
      ]);
      const made = await post(`/quotes/${q.id}/order`);
      expect(made.order.total).toBe(125);
      expect(made.orderProblem).toBeNull();
    });

    it('prints the quote with its signature', async () => {
      const q = await sent(await company(), [line('a')]);
      const stroke = Array.from({ length: 12 }, (_, i) => [i * 40, 200 + i]);
      const token = tokenOf(q);
      await page(
        `/quotes/${token}/accept`,
        yes([], 105, {
          typed: undefined,
          drawn: [stroke],
        }),
      );
      for (const [path, auth] of [
        [`/public/${a.slug}/quotes/${token}/pdf`, null],
        [`${CS}/quotes/${q.id}/pdf`, a.adminToken],
      ] as const) {
        let r = request(app.getHttpServer()).get(path);
        if (auth) r = r.set('Authorization', `Bearer ${auth}`);
        const res = await r.expect(200);
        expect(res.headers['content-type']).toBe('application/pdf');
        expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      }
    });

    it('is saved as a template without who and when', async () => {
      const q = await quote(await company(), [line('a')], {
        deliveryDate: day(5),
        poNumber: 'PO-1',
        intro: 'Dear guest',
      });
      const list = await post(
        '/quote-templates',
        { quoteId: q.id, name: `Wedding ${f.uniq()}` },
        201,
      );
      const t = list.saved[list.saved.length - 1];
      const from = await post(
        '/quotes',
        {
          companyId: await company(),
          outletId: a.outletId,
          templateId: t.id,
        },
        201,
      );
      expect(from.content).toMatchObject({
        intro: 'Dear guest',
        deliveryDate: null,
        poNumber: null,
      });
      await post(
        '/quote-templates',
        { quoteId: q.id, name: 'No' },
        404,
        branch,
      ).catch(() =>
        post('/quote-templates', { quoteId: q.id, name: 'No' }, 403, branch),
      );
    });

    it('starts a quote from one of the ready texts, with every price still open', async () => {
      const { starters } = await get('/quote-templates');
      expect(starters.map((s: any) => s.key)).toEqual([
        'wedding',
        'weekly',
        'gifts',
      ]);
      for (const { key: starter, name } of starters) {
        const q = await post(
          '/quotes',
          { companyId: await company(), outletId: a.outletId, starter },
          201,
        );
        expect(q.title).toBe(name);
        const items = q.content.lines.filter((l: any) => l.kind === 'item');
        expect(items.length).toBeGreaterThan(2);
        expect(items.every((l: any) => l.price === 0)).toBe(true);
        expect(items.some((l: any) => l.optional)).toBe(true);
      }
      await post(
        '/quotes',
        { companyId: await company(), outletId: a.outletId, starter: 'other' },
        400,
      );
    });
  });

  describe('invoices', () => {
    it('makes one invoice for several orders and marks them paid when it is paid', async () => {
      const c = await company({ paymentDays: 30, trn: '100123456700003' });
      const one = await order(c, 2);
      const two = await order(c, 1, 50);
      const waiting = await get(`/waiting?companyId=${c}`);
      expect(waiting[0].orders.map((o: any) => o.left)).toEqual([210, 52.5]);
      const i = await invoice(c, [{ orderId: one.id }, { orderId: two.id }]);
      expect(i).toMatchObject({
        kind: 'invoice',
        net: 250,
        tax: 12.5,
        total: 262.5,
        open: 262.5,
        dueOn: day(30),
      });
      expect(i.lines.reduce((n: number, l: any) => n + l.total, 0)).toBe(262.5);
      await invoice(c, [{ orderId: one.id }], {}, 409);
      await pay(c, 200);
      expect(await paidState(one.id)).toBe('unpaid');
      await pay(c, 62.5);
      expect([await paidState(one.id), await paidState(two.id)]).toEqual([
        'paid',
        'paid',
      ]);
    });

    it('numbers and writes an invoice once when two people press together', async () => {
      const c = await company();
      const o = await order(c, 4);
      const k = key();
      const same = await Promise.all(
        [1, 2, 3].map(() => invoice(c, [{ orderId: o.id }], { clientKey: k })),
      );
      expect(new Set(same.map((x) => x.id)).size).toBe(1);
      const o2 = await order(c, 4);
      const res = await Promise.allSettled(
        [1, 2, 3].map(() => invoice(c, [{ orderId: o2.id }])),
      );
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });

    it('invoices a part, and the parts add up to the order exactly', async () => {
      const c = await company();
      const o = await order(c, 3, 33.33);
      const w = (await get(`/waiting?companyId=${c}`))[0].orders[0];
      const itemId = w.lines[0].itemId;
      let sum = 0;
      for (let n = 0; n < 3; n++)
        sum += Math.round(
          (
            await invoice(c, [
              { orderId: o.id, lines: [{ itemId, quantity: 1 }] },
            ])
          ).total * 100,
        );
      expect(sum).toBe(Math.round(w.total * 100));
      await invoice(
        c,
        [{ orderId: o.id, lines: [{ itemId, quantity: 1 }] }],
        {},
        409,
      );
    });

    it('waits for the delivery when the company is billed for what was delivered', async () => {
      const c = await company({ invoicePolicy: 'delivered' });
      const o = await order(c);
      expect((await get(`/waiting?companyId=${c}`))[0].orders[0].waitsFor).toBe(
        'delivery',
      );
      await invoice(c, [{ orderId: o.id }], {}, 409);
      await db.execute(
        `UPDATE \`order\` SET status = 'delivered' WHERE id = ?`,
        [o.id],
      );
      await invoice(c, [{ orderId: o.id }]);
    });

    it('takes a deposit off the final invoice with its tax', async () => {
      const c = await company();
      const o = await order(c, 4);
      const d = await post(
        '/deposits',
        { orderId: o.id, type: 'percent', value: 25, clientKey: key() },
        201,
      );
      expect(d).toMatchObject({
        kind: 'deposit',
        net: 100,
        tax: 5,
        total: 105,
        dueOn: today,
      });
      await pay(c, 105);
      expect(await paidState(o.id)).toBe('unpaid');
      const i = await invoice(c, [{ orderId: o.id }]);
      expect(i).toMatchObject({ net: 300, tax: 15, total: 315 });
      expect(i.lines.find((l: any) => l.kind === 'deposit_off')).toMatchObject({
        net: -100,
        tax: -5,
      });
      await pay(c, 315);
      expect(await paidState(o.id)).toBe('paid');
      await post(
        '/deposits',
        { orderId: o.id, type: 'amount', value: 1, clientKey: key() },
        409,
      );
    });

    it('credits a mistake so it can be invoiced again, and a return so it cannot', async () => {
      const c = await company();
      const o = await order(c, 2);
      const i = await invoice(c, [{ orderId: o.id }]);
      await pay(c, 210);
      const back = await post(
        `/invoices/${i.id}/credit`,
        { reason: 'Wrong name', billAgain: true, clientKey: key() },
        201,
      );
      expect(back).toMatchObject({ kind: 'credit', total: 210 });
      expect(await paidState(o.id)).toBe('unpaid');
      // What they paid is there for the new invoice.
      const again = await invoice(c, [{ orderId: o.id }]);
      expect(again.total).toBe(210);
      expect(
        await post(`/companies/${c}/use-credit`, { currency: 'AED' }),
      ).toEqual({ used: 210, currency: 'AED' });
      expect(await paidState(o.id)).toBe('paid');
      await post(
        `/invoices/${again.id}/credit`,
        {
          reason: 'One came back',
          billAgain: false,
          lines: [{ lineId: again.lines[0].id, quantity: 1 }],
          clientKey: key(),
        },
        201,
      );
      expect((await get(`/waiting?companyId=${c}`)).length).toBe(0);
      await pay(c, 200, { direction: 'out' }, 409);
      await pay(c, 105, { direction: 'out' });
      await post(
        `/invoices/${again.id}/credit`,
        {
          reason: 'x',
          billAgain: false,
          lines: [{ lineId: again.lines[0].id, quantity: 2 }],
          clientKey: key(),
        },
        400,
      );
    });

    it('makes a pro forma that nobody owes and that is not a tax invoice', async () => {
      const c = await company();
      const o = await order(c);
      const p = await invoice(c, [{ orderId: o.id }], { kind: 'proforma' });
      expect(p).toMatchObject({ kind: 'proforma', open: 0, dueOn: null });
      expect(p.number).toMatch(/^PF-/);
      const [r] = await sql(`SELECT token FROM companyinvoice WHERE id = ?`, [
        p.id,
      ]);
      const view = await page(`/company-invoices/${r.token as string}`);
      expect(view.title.toLowerCase()).toContain('pro forma');
      expect(view.title.toLowerCase()).not.toContain('tax invoice');
      expect(view.card).toBe(false);
      await invoice(c, [{ orderId: o.id }]);
    });

    it('does not let an invoiced order be edited, cancelled or refunded past its papers', async () => {
      const c = await company();
      const o = await order(c);
      const i = await invoice(c, [{ orderId: o.id }]);
      await call(
        'patch',
        `/orders/${o.id}/status`,
        a.adminToken,
        { status: 'cancelled' },
        409,
      );
      await post(
        `/invoices/${i.id}/credit`,
        { reason: 'Cancelled', billAgain: true, clientKey: key() },
        201,
      );
      await call(
        'patch',
        `/orders/${o.id}/status`,
        a.adminToken,
        { status: 'cancelled' },
        200,
      );
      expect((await get(`/waiting?companyId=${c}`)).length).toBe(0);
    });

    it('keeps the tax inside the price for a shop that sells like that', async () => {
      const c = await company({}, b.adminToken);
      const o = await order(c, 3, 100, b);
      const i = await invoice(c, [{ orderId: o.id }], {}, 201, b.adminToken);
      expect(i).toMatchObject({ net: 285.71, tax: 14.29, total: 300 });
    });
  });

  describe('money', () => {
    it('puts a payment on the oldest invoices, writes a retry once and can be taken back', async () => {
      const c = await company();
      const i1 = await invoice(c, [{ orderId: (await order(c)).id }]);
      const i2 = await invoice(c, [{ orderId: (await order(c)).id }]);
      const k = key();
      const [p, same] = await Promise.all([
        pay(c, 150, { clientKey: k }),
        pay(c, 150, { clientKey: k }),
      ]);
      expect(same.id).toBe(p.id);
      expect(p.parts).toEqual([
        { invoiceId: i1.id, number: i1.number, amount: 105 },
        { invoiceId: i2.id, number: i2.number, amount: 45 },
      ]);
      await post(`/payments/${p.id}/take-back`, { reason: 'Typed twice' });
      await post(`/payments/${p.id}/take-back`, { reason: 'Again' }, 409);
      expect((await get(`/invoices/${i1.id}`)).open).toBe(105);
      await pay(c, 50, { parts: [{ invoiceId: i2.id, amount: 60 }] }, 400);
      await pay(c, 200, { parts: [{ invoiceId: i2.id, amount: 200 }] }, 409);
    });

    it('never uses the same money twice', async () => {
      const c = await company();
      await invoice(c, [{ orderId: (await order(c, 3)).id }]);
      const res = await Promise.allSettled(
        Array.from({ length: 6 }, () => pay(c, 105)),
      );
      expect(res.every((r) => r.status === 'fulfilled')).toBe(true);
      const [n] = await sql(
        `SELECT SUM(paidAmount) AS paid, SUM(total) AS total FROM companyinvoice WHERE companyId = ?`,
        [c],
      );
      expect([Number(n.paid), Number(n.total)]).toEqual([315, 315]);
      const s = await get(
        `/companies/${c}/statement?from=${today}&to=${today}`,
      );
      expect([s.before, s.after]).toEqual([0, -315]);
      expect(s.lines).toHaveLength(7);
    });

    it('sorts what is owed by how late it is', async () => {
      const c = await company();
      const late = [0, -1, -31, -61, -91];
      for (const n of late) {
        const i = await invoice(c, [{ orderId: (await order(c)).id }]);
        await db.execute(`UPDATE companyinvoice SET dueOn = ? WHERE id = ?`, [
          day(n),
          i.id,
        ]);
      }
      const owed = await get('/owed');
      const mine = owed.currencies
        .find((x: any) => x.currency === 'AED')
        .companies.find((x: any) => x.id === c);
      expect(mine).toMatchObject({
        notDue: 105,
        d30: 105,
        d60: 105,
        d90: 105,
        older: 105,
        all: 525,
      });
    });

    it('warns above the credit limit and blocks only when the shop chose that', async () => {
      const c = await company({ creditLimit: 150 });
      await order(c);
      const q = await quote(c, [line('a')]);
      const warned = await post(
        `/quotes/${q.id}/accept`,
        { extras: [], name: 'Phone' },
        409,
      );
      expect(warned.code).toMatch(/credit/);
      expect(
        (await post(`/quotes/${q.id}/order`, { allowOverCredit: true })).order,
      ).not.toBeNull();
      await settings({ creditLimitAction: 'block' });
      const q2 = await quote(c, [line('a')]);
      await post(
        `/quotes/${q2.id}/accept`,
        { extras: [], name: 'Phone', allowOverCredit: true },
        409,
      );
      await settings({ creditLimitAction: 'warn' });
    });
  });

  describe('card payments', () => {
    it('takes a deposit and then the rest by card, each once', async () => {
      const c = await company();
      const q = await sent(c, [line('a', { quantity: 2 })], {
        deposit: { type: 'percent', value: 50 },
      });
      const token = tokenOf(q);
      const p = await page(`/quotes/${token}/accept`, yes([], 210));
      expect(p.pay).toMatchObject({ open: 210, deposit: 105, card: true });
      const first = await page(`/quotes/${token}/pay`, { what: 'deposit' });
      expect(first.checkoutUrl).toMatch(/^https:\/\/pay\.nomod\.test\//);
      const ref = lastCheckout();
      expect(Number(ref.amount)).toBe(105);
      const event = randomUUID();
      const res = await Promise.all([
        deliver(ref.referenceId, '105.00', event),
        deliver(ref.referenceId, '105.00', event),
        deliver(ref.referenceId, '105.00'),
      ]);
      expect(res.every((r) => r.status < 300)).toBe(true);
      const after = await page(`/quotes/${token}`);
      expect(after.pay).toMatchObject({ open: 105, deposit: null });
      const [n] = await sql(
        `SELECT COUNT(*) AS n, SUM(amount) AS sum FROM companypayment WHERE companyId = ?`,
        [c],
      );
      expect([Number(n.n), Number(n.sum)]).toEqual([1, 105]);
      await page(`/quotes/${token}/pay`, { what: 'all' });
      const rest = lastCheckout();
      expect(Number(rest.amount)).toBe(105);
      // The message never came: the customer's own page asks.
      rest.status = 'paid';
      const done = await page(`/quotes/${token}/check`, {});
      expect(done.pay.open).toBe(0);
      const staff = await get(`/quotes/${q.id}`);
      expect(staff.order.paymentStatus).toBe('paid');
      expect(await page(`/quotes/${token}/pay`, { what: 'all' })).toEqual({
        alreadyPaid: true,
      });
      const papers = await get(`/invoices?companyId=${c}`);
      expect(papers.data.map((i: any) => [i.kind, i.total, i.open])).toEqual([
        ['invoice', 105, 0],
        ['deposit', 105, 0],
      ]);
    });

    it('pays an invoice from its own link', async () => {
      const c = await company();
      const i = await invoice(c, [{ orderId: (await order(c)).id }]);
      const [r] = await sql(`SELECT token FROM companyinvoice WHERE id = ?`, [
        i.id,
      ]);
      const path = `/company-invoices/${r.token as string}`;
      expect(await page(path)).toMatchObject({ open: 105, card: true });
      await page(`${path}/pay`, {});
      const ref = lastCheckout();
      await deliver(ref.referenceId, '105.00').expect((x) => {
        if (x.status >= 300) throw new Error(JSON.stringify(x.body));
      });
      expect(await page(path)).toMatchObject({ open: 0, card: false });
      await request(app.getHttpServer())
        .get(`/public/${a.slug}${path}/pdf`)
        .expect(200)
        .expect('Content-Type', 'application/pdf');
    });
  });

  describe('repeating orders', () => {
    const series = (companyId: number, over: object = {}) => ({
      companyId,
      outletId: a.outletId,
      name: 'Weekly lobby',
      every: 'week',
      everyCount: 1,
      weekdays: [],
      startsOn: today,
      endsOn: null,
      leadDays: 8,
      content: content([line('a', { quantity: 2 })]),
      ...over,
    });
    it('puts each day on a list, and staff turn it into one order', async () => {
      const c = await company();
      const s = await post('/standing-orders', series(c), 201);
      const runs = await sql(
        `SELECT id, DATE_FORMAT(runOn, '%Y-%m-%d') AS runOn, state FROM standingrun WHERE standingOrderId = ? ORDER BY runOn`,
        [s.id],
      );
      expect(runs.map((r) => [r.runOn, r.state])).toEqual([
        [today, 'waiting'],
        [day(7), 'waiting'],
      ]);
      const res = await Promise.allSettled(
        [1, 2, 3].map(() => post(`/standing-runs/${runs[0].id}/confirm`)),
      );
      expect(res.some((r) => r.status === 'fulfilled')).toBe(true);
      const [n] = await sql(
        `SELECT COUNT(*) AS n, MAX(o.total) AS total FROM companyorder co JOIN \`order\` o ON o.id = co.orderId WHERE co.companyId = ?`,
        [c],
      );
      expect([Number(n.n), Number(n.total)]).toEqual([1, 210]);
      const next = async () =>
        (await get('/standing-orders')).orders.find((o: any) => o.id === s.id)
          .next;
      expect(await next()).toBe(day(7));
      await post(`/standing-runs/${runs[1].id}/skip`);
      expect(await next()).toBe(day(14));
      await post(`/standing-runs/${runs[1].id}/confirm`, {}, 409);
      // The job runs as often as it likes.
      await app.get(CompanyJobsService).run(new Date(), a.shopId);
      const [m] = await sql(
        `SELECT COUNT(*) AS n FROM standingrun WHERE standingOrderId = ?`,
        [s.id],
      );
      expect(Number(m.n)).toBe(2);
    });

    it('stops while it is paused', async () => {
      const c = await company();
      const s = await post('/standing-orders', series(c), 201);
      await post(`/standing-orders/${s.id}/pause`, { paused: true });
      await app.get(CompanyJobsService).run(new Date(), a.shopId);
      const [m] = await sql(
        `SELECT COUNT(*) AS n FROM standingrun WHERE standingOrderId = ?`,
        [s.id],
      );
      expect(Number(m.n)).toBe(0);
    });
  });

  describe('reminders', () => {
    // Noon in Dubai on a day.
    const noon = (d: string) => new Date(`${d}T08:00:00Z`);
    it('writes to nobody until the owner turns a step on, then once', async () => {
      const c = await company({ email: 'pay@hotel.example' });
      const i = await invoice(c, [{ orderId: (await order(c)).id }]);
      const jobs = app.get(CompanyJobsService);
      const step = await post(
        '/reminder-steps',
        {
          days: 3,
          subject: 'Invoice {number}',
          body: 'Please pay {amount}.',
          isOn: false,
        },
        201,
      );
      const id = (Array.isArray(step) ? step : [step]).find(
        (s: any) => s.days === 3,
      ).id;
      await jobs.run(noon(day(3)), a.shopId);
      const count = async () =>
        Number(
          (
            await sql(
              `SELECT COUNT(*) AS n FROM duereminder WHERE invoiceId = ?`,
              [i.id],
            )
          )[0].n,
        );
      expect(await count()).toBe(0);
      await put(`/reminder-steps/${id}`, {
        days: 3,
        subject: 'Invoice {number}',
        body: 'Please pay {amount}.',
        isOn: true,
      });
      await Promise.all([
        jobs.run(noon(day(3)), a.shopId),
        jobs.run(noon(day(3)), a.shopId),
      ]);
      expect(await count()).toBe(1);
      const [r] = await sql(
        `SELECT sentTo FROM duereminder WHERE invoiceId = ?`,
        [i.id],
      );
      expect(r.sentTo).toBe('pay@hotel.example');
    });

    it('leaves a paid invoice and a company that wants none alone', async () => {
      const jobs = app.get(CompanyJobsService);
      const quiet = await company({ email: 'q@h.example', noReminders: true });
      const i = await invoice(quiet, [{ orderId: (await order(quiet)).id }]);
      const paid = await company({ email: 'p@h.example' });
      const j = await invoice(paid, [{ orderId: (await order(paid)).id }]);
      await pay(paid, 105);
      await jobs.run(noon(day(3)), a.shopId);
      const rows = await sql(
        `SELECT id FROM duereminder WHERE invoiceId IN (?, ?)`,
        [i.id, j.id],
      );
      expect(rows).toHaveLength(0);
    });
  });

  describe('the customer area', () => {
    let s: CustomerSession;
    let c: number;
    beforeAll(async () => {
      s = await registerCustomer(
        app.getHttpServer(),
        a.slug,
        `05${String(Date.now()).slice(-8)}`,
        `buyer-${Date.now()}@hotel.example`,
      );
      c = await company();
    });
    const mine = (method: 'get' | 'post', path: string, data?: object) => {
      const r = asCustomer(
        app.getHttpServer(),
        s,
        method,
        `/public/${a.slug}/account/companies${path}`,
      );
      return data ? r.send(data) : r;
    };
    it('shows a company only to people staff linked, and money only with a yes', async () => {
      expect((await mine('get', '').expect(200)).body).toEqual([]);
      await mine('get', `/${c}`).expect(404);
      await post(
        `/companies/${c}/people`,
        { name: 'Desk person', customerId: s.customerId },
        403,
        clerk,
      );
      const withPerson = await post(
        `/companies/${c}/people`,
        { name: 'Buyer', customerId: s.customerId },
        201,
      );
      const person = withPerson.people.find((p: any) => p.name === 'Buyer');
      const i = await invoice(c, [{ orderId: (await order(c)).id }]);
      const plain = (await mine('get', `/${c}`).expect(200)).body as any;
      expect([plain.seesMoney, plain.invoices, plain.owed]).toEqual([
        false,
        [],
        [],
      ]);
      expect(plain.orders).toEqual([]);
      await mine('get', `/${c}/statement?from=${today}&to=${today}`).expect(
        404,
      );
      await mine('post', `/${c}/pay`, { invoiceIds: [i.id] }).expect(404);
      // The account stays with the person when something else is changed.
      await put(`/companies/${c}/people/${person.id}`, {
        name: 'Buyer',
        seesMoney: true,
      });
      const full = (await mine('get', `/${c}`).expect(200)).body as any;
      expect(full.owed).toEqual([{ currency: 'AED', amount: 105 }]);
      expect(full.orders).toHaveLength(1);
      await mine('get', `/${c}/statement?from=${today}&to=${today}`)
        .expect(200)
        .expect('Content-Type', 'application/pdf');
      const go = (
        await mine('post', `/${c}/pay`, { invoiceIds: [i.id] }).expect(200)
      ).body as any;
      expect(go.checkoutUrl).toBeTruthy();
      const other = await invoice(await company(), [], {}, 400).catch(
        () => null,
      );
      expect(other).toBeTruthy();
      await mine('post', `/${c}/pay`, { invoiceIds: [999999999] }).expect(404);
    });
  });

  it('offers staff the shop account with the same email', async () => {
    const c = await company();
    const email = `found-${Date.now()}@hotel.example`;
    const k = await registerCustomer(
      app.getHttpServer(),
      a.slug,
      `05${String(Date.now()).slice(-8)}`,
      email,
    );
    const found = async (token?: string) =>
      (
        await post(
          `/companies/${c}/people`,
          { name: `P ${Math.random()}`, email },
          201,
          token,
        )
      ).people[0].found;
    expect(await found()).toMatchObject({ id: k.customerId, proven: false });
    await sql(
      `UPDATE customer SET verifiedEmail = email, emailVerifiedAt = NOW(3) WHERE id = ?`,
      [k.customerId],
    );
    expect(await found()).toMatchObject({ id: k.customerId, proven: true });
    expect(await found(clerk)).toBeNull();
  });

  describe('salespeople', () => {
    it('reports paid orders without tax, with the commission that was agreed', async () => {
      const c = await company({ salespersonUserId: clerkId });
      const o = await order(c, 3);
      await put(
        `/salespeople/${clerkId}`,
        { commissionPercent: 5 },
        403,
        manager,
      );
      await put(`/salespeople/${clerkId}`, { commissionPercent: 5 });
      const month = today.slice(0, 7);
      await put(`/salespeople/${clerkId}/target`, { month, amount: 1000 });
      const row = async () =>
        JSON.stringify(await get(`/sales-report?month=${month}`));
      expect(await row()).not.toContain('"commission":15');
      await invoice(c, [{ orderId: o.id }]);
      await pay(c, 315);
      expect(await row()).toContain('"commission":15');
    });
  });

  it('does not reach a practice shop', async () => {
    const practice = await db.execute(
      `INSERT INTO shop (name, subdomain, practiceOfShopId, currency) SELECT 'Practice', ?, id, currency FROM shop WHERE id = ?`,
      [`practice-${f.uniq()}`, a.shopId],
    );
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'company_sales', 1)`,
      [practice.insertId],
    );
    await expect(
      app.get(CompanyCoreService).assertOn(practice.insertId),
    ).rejects.toThrow();
    await db.execute(`DELETE FROM shop WHERE id = ?`, [practice.insertId]);
  });
});
