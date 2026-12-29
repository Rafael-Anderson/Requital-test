import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../src/database/database.service';
import { bootApp, body, makeFixtures, type W5Shop } from './helpers/w5-fixture';
import { BuyingPapersService } from '../src/buying/buying-papers.service';
import { createStaff } from './helpers/staff-login';

jest.setTimeout(240000);

// Buying from the question to the payment, against a real database.
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument */
describe('Buying (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  let b: W5Shop;
  let off: W5Shop;
  let manager: string;
  let branch: string;
  let outlet2: number;
  let today: string;

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = async (
    method: Method,
    path: string,
    token: string,
    send: object | undefined,
    status: number,
  ): Promise<any> => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
    const res = send === undefined ? await req : await req.send(send);
    if (res.status !== status)
      throw new Error(
        `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return body<any>(res);
  };
  const get = (path: string, shop = a, status = 200) =>
    call('get', path, shop.adminToken, undefined, status);
  const post = (
    path: string,
    data: object = {},
    status = 200,
    token = a.adminToken,
  ) => call('post', path, token, data, status);
  const flag = (shop: W5Shop) =>
    db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'buying_plus', 1)`,
      [shop.shopId],
    );
  const supplier = async (currency = 'AED', shop = a, name = 'Farm') =>
    (
      await call(
        'post',
        '/suppliers',
        shop.adminToken,
        { name: `${name} ${f.uniq()}`, currency },
        201,
      )
    ).id as number;
  const item = async (name = 'Rose', shop = a) =>
    (await f.createIngredient(shop, name)).id;
  const order = async (
    supplierId: number,
    lines: object[],
    extra: object = {},
    token = a.adminToken,
  ) =>
    call(
      'post',
      '/purchase-orders',
      token,
      { supplierId, outletId: a.outletId, lines, ...extra },
      201,
    );
  const sent = async (
    supplierId: number,
    lines: object[],
    extra: object = {},
  ) => {
    const po = await order(supplierId, lines, extra);
    await post(`/buying/orders/${po.id}/send`, { how: 'print' });
    return po;
  };
  const receive = (
    po: any,
    quantities: number[],
    key = `k${f.uniq()}`,
    status = 201,
  ) =>
    post(
      `/purchase-orders/${po.id}/receive`,
      {
        lines: po.lines.flatMap((l: any, i: number) =>
          quantities[i] ? [{ lineId: l.id, quantity: quantities[i] }] : [],
        ),
        idempotencyKey: key,
      },
      status,
    );
  const bill = (supplierId: number, lines: object[], extra: object = {}) => ({
    supplierId,
    kind: 'bill',
    billDate: today,
    currency: 'AED',
    lines,
    ...extra,
  });
  const billLine = (
    l: any,
    quantity: number,
    unitPrice: number,
    extra: object = {},
  ) => ({
    poLineId: l.id,
    description: 'Line',
    quantity,
    unitPrice,
    taxKind: 'standard',
    taxRate: 5,
    ...extra,
  });
  const confirmed = async (dto: object) => {
    const draft = await post('/buying/bills', dto, 201);
    return post(`/buying/bills/${draft.id}/confirm`);
  };
  const pay = (parts: object[], extra: object = {}, status = 201) =>
    post(
      '/buying/payments',
      {
        clientKey: `pay-${f.uniq()}`,
        paidOn: today,
        method: 'bank',
        parts,
        ...extra,
      },
      status,
    );

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    f = makeFixtures(app, db);
    [a, b, off] = [
      await f.setupShop('buy-a'),
      await f.setupShop('buy-b'),
      await f.setupShop('buy-off'),
    ];
    await flag(a);
    await flag(b);
    outlet2 = (
      await call(
        'post',
        '/outlets',
        a.adminToken,
        { name: `Second ${f.runId}` },
        201,
      )
    ).id;
    manager = (await createStaff(app, a.adminToken, 'buy', 'manager')).token;
    branch = (await createStaff(app, a.adminToken, 'buy', 'branch', a.outletId))
      .token;
    today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(
      new Date(),
    );
  });
  afterAll(async () => {
    await app.close();
  });

  describe('switched off', () => {
    it('answers 404 everywhere and leaves the old purchase order as it was', async () => {
      for (const p of [
        'overview',
        'settings',
        'requests',
        'bills',
        'payments',
        'agreements',
        'templates',
        'units',
        'complaints',
      ])
        await get(`/buying/${p}`, off, 404);
      const s = await supplier('AED', off);
      const i = await item('Rose', off);
      const make = (line: object, status: number) =>
        call(
          'post',
          '/purchase-orders',
          off.adminToken,
          { supplierId: s, outletId: off.outletId, lines: [line] },
          status,
        );
      await make({ ingredientId: i, quantity: 2, unitPrice: 3 }, 400);
      const po = await make({ ingredientId: i, quantity: 2, unitCost: 3 }, 201);
      expect(po).toMatchObject({ total: '6', taxTotal: null, approval: null });
      expect(po.lines[0]).toMatchObject({
        unitPrice: null,
        unitName: null,
        billPolicy: null,
      });
    });

    it('is closed for a practice shop even when the flag is on', async () => {
      await db.execute(`UPDATE shop SET practiceOfShopId = ? WHERE id = ?`, [
        a.shopId,
        off.shopId,
      ]);
      await flag(off);
      await get('/buying/overview', off, 404);
      await get('/buying/bills', off, 404);
      await db.execute(`UPDATE shop SET practiceOfShopId = NULL WHERE id = ?`, [
        off.shopId,
      ]);
      await db.execute(`DELETE FROM shopfeatureoverride WHERE shopId = ?`, [
        off.shopId,
      ]);
    });
  });

  describe('units and prices', () => {
    it('buys by the box, stocks by the stem and takes the price for the quantity', async () => {
      const s = await supplier();
      const rose = await item();
      const unit = await post(
        `/buying/items/${rose}/units`,
        { name: 'Box', factor: 30 },
        201,
      );
      const box = (await get('/buying/items')).find((i: any) => i.id === rose)
        .units[0];
      expect(unit).toBeTruthy();
      const price = (extra: object) =>
        post(
          `/buying/suppliers/${s}/prices`,
          {
            ingredientId: rose,
            unitId: box.id,
            minQuantity: 1,
            price: 60,
            ...extra,
          },
          201,
        );
      await price({ supplierSku: 'R-30', leadTimeDays: 3 });
      const list = await price({
        minQuantity: 10,
        price: 50,
        discountPercent: 10,
      });
      expect(list).toHaveLength(2);
      const few = await order(s, [
        { ingredientId: rose, unitId: box.id, quantity: 4 },
      ]);
      expect(few).toMatchObject({ total: '240' });
      expect(few.lines[0]).toMatchObject({
        quantityOrdered: 120,
        unitQuantity: 4,
        unitName: 'Box',
        unitPrice: '60',
        unitCost: '2',
        supplierSku: 'R-30',
      });
      const many = await order(s, [
        { ingredientId: rose, unitId: box.id, quantity: 10, taxRate: 5 },
      ]);
      // 10 x 50 less 10 percent, and 5 percent tax.
      expect(many).toMatchObject({
        subtotal: '450',
        taxTotal: '22.5',
        total: '472.5',
      });
      await post(`/buying/orders/${few.id}/send`, { how: 'print' });
      await receive(few, [60]);
      expect(await f.stockOf(a.outletId, rose)).toBe(60);
      expect(await f.ledgerSum(a.outletId, rose)).toBe(60);
    });

    it('refuses a price nobody knows instead of using zero', async () => {
      const s = await supplier();
      await call(
        'post',
        '/purchase-orders',
        a.adminToken,
        {
          supplierId: s,
          outletId: a.outletId,
          lines: [{ ingredientId: await item(), quantity: 1 }],
        },
        400,
      );
    });

    it('exports a price list and reads it back', async () => {
      const s = await supplier();
      const rose = await item('Peony');
      await post(
        `/buying/suppliers/${s}/prices`,
        { ingredientId: rose, minQuantity: 1, price: 4.5 },
        201,
      );
      const res = await request(app.getHttpServer())
        .get(`/buying/suppliers/${s}/prices.csv`)
        .set('Authorization', `Bearer ${a.adminToken}`)
        .expect(200);
      expect(res.text).toContain('Peony');
      const send = (save: string) =>
        request(app.getHttpServer())
          .post(`/buying/suppliers/${s}/prices/import${save}`)
          .set('Authorization', `Bearer ${a.adminToken}`)
          .attach(
            'file',
            Buffer.from(res.text.replace('4.5', '4.75')),
            'prices.csv',
          )
          .expect(200);
      await send('');
      expect((await get(`/buying/suppliers/${s}`)).prices[0].price).toBe('4.5');
      await send('?save=1');
      const after = (await get(`/buying/suppliers/${s}`)).prices;
      expect(after.map((p: any) => p.price)).toContain('4.75');
    });

    it('stops an order for a blocked supplier and only warns for a warning', async () => {
      const s = await supplier();
      const rose = await item();
      const line = [{ ingredientId: rose, quantity: 1, unitPrice: 1 }];
      await post(
        '/buying/notes',
        { supplierId: s, kind: 'warn', text: 'Check the stems' },
        201,
      );
      const po = await order(s, line);
      await post(
        '/buying/notes',
        { supplierId: s, kind: 'block', text: 'Not paid back yet' },
        201,
      );
      const refused = await post(
        `/buying/orders/${po.id}/send`,
        { how: 'print' },
        409,
      );
      expect(refused.code).toBe('buying_blocked');
    });
  });

  describe('asking for a price', () => {
    it('compares two suppliers, orders per line and closes the rest', async () => {
      const [s1, s2, s3] = [
        await supplier(),
        await supplier(),
        await supplier(),
      ];
      const [rose, lily] = [await item('Rose'), await item('Lily')];
      const r = await post(
        '/buying/requests',
        {
          outletId: a.outletId,
          answerBy: today,
          supplierIds: [s1, s2, s3],
          lines: [
            { ingredientId: rose, quantity: 100 },
            { ingredientId: lily, quantity: 50 },
          ],
        },
        201,
      );
      expect(r).toMatchObject({ status: 'draft' });
      const url = `/buying/requests/${r.id}`;
      await post(`${url}/suppliers/${s1}/send`, { how: 'print' });
      await post(`${url}/suppliers/${s2}/send`, {
        how: 'email',
        email: 'farm@example.com',
      });
      const jobs = await db.query<RowDataPacket[]>(
        `SELECT payload FROM job WHERE shopId = ? AND type = 'send_buying_paper'`,
        [a.shopId],
      );
      expect(jobs).toHaveLength(1);
      const [l1, l2] = r.lines.map((l: any) => l.id);
      const answer = (s: number, prices: number[], extra: object = {}) =>
        call(
          'put',
          `${url}/suppliers/${s}/answer`,
          a.adminToken,
          {
            declined: false,
            currency: 'AED',
            prices: prices.map((price, i) => ({ lineId: [l1, l2][i], price })),
            ...extra,
          },
          200,
        );
      await answer(s1, [2, 5], { leadTimeDays: 2, freight: 30 });
      const both = await answer(s2, [2.5, 4]);
      expect(both.answers[0]).toMatchObject({
        total: '480',
        complete: true,
        leadTimeDays: 2,
      });
      expect(both.answers[1]).toMatchObject({ total: '450' });
      expect(both.best).toEqual([
        { lineId: l1, supplierId: s1 },
        { lineId: l2, supplierId: s2 },
      ]);
      const choose = {
        choices: [
          { lineId: l1, supplierId: s1 },
          { lineId: l2, supplierId: s2 },
        ],
        closeOthers: true,
        keepPrices: true,
      };
      const twice = await Promise.all([
        request(app.getHttpServer())
          .post(`${url}/choose`)
          .set('Authorization', `Bearer ${a.adminToken}`)
          .send(choose),
        request(app.getHttpServer())
          .post(`${url}/choose`)
          .set('Authorization', `Bearer ${a.adminToken}`)
          .send(choose),
      ]);
      expect(twice.map((x) => x.status).sort()).toEqual([200, 409]);
      const done = await get(url);
      expect(done.orders).toHaveLength(2);
      expect(done.answers[2].status).toBe('closed');
      const po = await get(`/buying/orders/${done.orders[0].id}`);
      expect(po).toMatchObject({ total: '200', request: { number: r.number } });
      expect(po.steps[0]).toMatchObject({ key: 'ask', state: 'done' });
      expect((await get(`/buying/suppliers/${s1}`)).prices[0]).toMatchObject({
        price: '2',
        leadTimeDays: 2,
      });
    });

    it('prints a PDF without a price, and one for the order', async () => {
      const s = await supplier();
      const rose = await item();
      const r = await post(
        '/buying/requests',
        {
          outletId: a.outletId,
          supplierIds: [s],
          lines: [{ ingredientId: rose, quantity: 5 }],
        },
        201,
      );
      const po = await order(s, [
        { ingredientId: rose, quantity: 5, unitPrice: 2 },
      ]);
      for (const p of [
        `/buying/requests/${r.id}/suppliers/${s}/pdf`,
        `/buying/orders/${po.id}/pdf`,
      ]) {
        const res = await request(app.getHttpServer())
          .get(p)
          .set('Authorization', `Bearer ${a.adminToken}`)
          .expect(200);
        expect(res.headers['content-type']).toBe('application/pdf');
        expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      }
    });
  });

  it('emails the order with the PDF attached, once for two presses', async () => {
    const s = await supplier();
    const po = await order(s, [
      { ingredientId: await item(), quantity: 5, unitPrice: 2 },
    ]);
    const press = () =>
      post(`/buying/orders/${po.id}/send`, {
        how: 'email',
        email: 'farm@example.com',
      });
    await press();
    await press();
    const [job, second] = await db.query<RowDataPacket[]>(
      `SELECT payload FROM job WHERE shopId = ? AND type = 'send_buying_paper' AND JSON_EXTRACT(payload, '$.id') = ? AND JSON_EXTRACT(payload, '$.paper') = 'order'`,
      [a.shopId, po.id],
    );
    expect(second).toBeUndefined();
    const key = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = 're_test_fake';
    const spy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response('{"id":"m1"}', { status: 200 })),
      );
    try {
      await app.get(BuyingPapersService).deliver(a.shopId, job.payload);
      const mail = JSON.parse((spy.mock.calls[0][1] as { body: string }).body);
      expect(mail).toMatchObject({
        to: 'farm@example.com',
        attachments: [{ filename: `${po.poNumber}.pdf` }],
      });
      expect(
        Buffer.from(mail.attachments[0].content, 'base64')
          .subarray(0, 5)
          .toString(),
      ).toBe('%PDF-');
    } finally {
      spy.mockRestore();
      process.env.RESEND_API_KEY = key;
    }
  });

  describe('approval', () => {
    afterAll(() =>
      call(
        'patch',
        '/buying/settings',
        a.adminToken,
        { approvalLimit: null },
        200,
      ),
    );

    it('needs somebody else above the limit, once, and again after a change', async () => {
      await call(
        'patch',
        '/buying/settings',
        manager,
        { approvalLimit: 100 },
        403,
      );
      await call(
        'patch',
        '/buying/settings',
        a.adminToken,
        { approvalLimit: 100 },
        200,
      );
      const s = await supplier();
      const rose = await item();
      const small = await order(s, [
        { ingredientId: rose, quantity: 100, unitPrice: 1 },
      ]);
      await post(`/buying/orders/${small.id}/send`, { how: 'print' });
      const po = await order(
        s,
        [{ ingredientId: rose, quantity: 101, unitPrice: 1 }],
        {},
        branch,
      );
      const url = `/buying/orders/${po.id}`;
      expect(
        (await post(`${url}/send`, { how: 'print' }, 409, branch)).code,
      ).toBe('needs_approval');
      // The old button is behind the same gate.
      await post(`/purchase-orders/${po.id}/send`, {}, 409, branch);
      await post(
        `${url}/ask-approval`,
        { note: 'For the wedding' },
        200,
        branch,
      );
      await post(`${url}/approve`, {}, 403, branch);
      const both = await Promise.all(
        [a.adminToken, manager].map((t) =>
          request(app.getHttpServer())
            .post(`${url}/approve`)
            .set('Authorization', `Bearer ${t}`)
            .send({}),
        ),
      );
      expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
      await call(
        'put',
        `/purchase-orders/${po.id}/lines`,
        branch,
        { lines: [{ ingredientId: rose, quantity: 500, unitPrice: 1 }] },
        200,
      );
      await post(`${url}/send`, { how: 'print' }, 409, branch);
      await post(`${url}/ask-approval`, {}, 200, branch);
      await post(`${url}/approve`, {}, 200, manager);
      expect(
        await post(`${url}/send`, { how: 'print' }, 200, branch),
      ).toMatchObject({ status: 'sent' });
    });

    it('does not let the person who made the order approve it', async () => {
      await call(
        'patch',
        '/buying/settings',
        a.adminToken,
        { approvalLimit: 100 },
        200,
      );
      const po = await order(
        await supplier(),
        [{ ingredientId: await item(), quantity: 1000, unitPrice: 1 }],
        {},
        manager,
      );
      await post(`/buying/orders/${po.id}/ask-approval`, {}, 200, a.adminToken);
      await post(`/buying/orders/${po.id}/approve`, {}, 409, manager);
      await post(`/buying/orders/${po.id}/approve`, {}, 409, a.adminToken);
    });
  });

  describe('receiving', () => {
    it('takes more than ordered only when the shop allows it, and marks it', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 100, unitPrice: 1 },
      ]);
      await receive(po, [105], undefined, 409);
      await call(
        'patch',
        '/buying/settings',
        a.adminToken,
        { overReceivePercent: 5 },
        200,
      );
      await receive(po, [106], undefined, 409);
      await receive(po, [105]);
      const p = await get(`/buying/orders/${po.id}`);
      expect(p.status).toBe('received');
      expect(p.receipts[0]).toMatchObject({ total: '105' });
      expect(p.receipts[0].lines[0].overQuantity).toBe(5);
      await call(
        'patch',
        '/buying/settings',
        a.adminToken,
        { overReceivePercent: null },
        200,
      );
    });

    it('takes a receipt back in parts, once per press, never below what is there', async () => {
      const s = await supplier();
      const rose = await item();
      const po = await sent(s, [
        { ingredientId: rose, quantity: 10, unitPrice: 0.33 },
      ]);
      await receive(po, [10]);
      const [rc] = (await get(`/buying/orders/${po.id}`)).receipts;
      const url = `/buying/orders/${po.id}/receipts/${rc.id}/reverse`;
      const part = {
        reason: 'Broken stems',
        clientKey: 'same-key-1',
        lines: [{ lineId: rc.lines[0].id, quantity: 3 }],
      };
      await Promise.all([post(url, part), post(url, part)]);
      expect(await f.stockOf(a.outletId, rose)).toBe(7);
      const p = await get(`/buying/orders/${po.id}`);
      expect(p).toMatchObject({ status: 'partially_received' });
      expect(p.lines[0].quantityReceived).toBe(7);
      // Six sold in the meantime: one is left, so not all seven can go back.
      await f.stockIngredient(a, rose, -6);
      await post(url, { reason: 'All', clientKey: 'same-key-2' }, 409);
      expect(await f.stockOf(a.outletId, rose)).toBe(1);
      await f.stockIngredient(a, rose, 6);
      await post(url, { reason: 'All', clientKey: 'same-key-3' });
      const end = await get(`/buying/orders/${po.id}`);
      expect(end.status).toBe('sent');
      // The money of all receipts together is nothing again, to the last fils.
      expect(
        end.receipts.reduce(
          (t: number, r: any) => t + Math.round(Number(r.total) * 100),
          0,
        ),
      ).toBe(0);
      expect(await f.ledgerSum(a.outletId, rose)).toBe(
        await f.stockOf(a.outletId, rose),
      );
      await post(url, { reason: 'Again', clientKey: 'same-key-4' }, 409);
    });

    it('closes an order that will not come in full', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 10, unitPrice: 2 },
      ]);
      await post(
        `/buying/orders/${po.id}/close-short`,
        { reason: 'Sold out' },
        409,
      );
      await receive(po, [4]);
      const p = await post(`/buying/orders/${po.id}/close-short`, {
        reason: 'Sold out',
      });
      expect(p.status).toBe('received');
      expect(p.steps[2].text).toBe('Closed, 6 did not come');
      await receive(po, [1], undefined, 409);
    });

    it('shares freight over the lines to the last fils', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 10, unitPrice: 1 },
        { ingredientId: await item(), quantity: 10, unitPrice: 1 },
        { ingredientId: await item(), quantity: 10, unitPrice: 1 },
      ]);
      const p = await post(`/buying/orders/${po.id}/costs`, {
        kind: 'freight',
        amount: 10,
        splitBy: 'value',
      });
      expect(p.lines.map((l: any) => l.sharedCost)).toEqual([
        '3.34',
        '3.33',
        '3.33',
      ]);
      expect(p.lines[0].fullUnitCost).toBe('1.334');
      const after = await call(
        'delete',
        `/buying/orders/${po.id}/costs/${p.costs[0].id}`,
        a.adminToken,
        undefined,
        200,
      );
      expect(after.lines[0].sharedCost).toBeNull();
    });
  });

  describe('bills', () => {
    it('goes from Wait to Pay when the goods arrive, and to Look for a higher price', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 100, unitPrice: 2 },
      ]);
      await receive(po, [40]);
      const x = await confirmed(
        bill(s, [billLine(po.lines[0], 100, 2)], { supplierNumber: 'INV-1' }),
      );
      expect(x).toMatchObject({
        state: 'wait',
        total: '210',
        taxTotal: '10',
        outletId: a.outletId,
      });
      expect(x.lines[0].check).toMatchObject({
        ordered: 100,
        received: 40,
        billed: 100,
        orderPrice: '2',
      });
      await receive(po, [60]);
      expect(await get(`/buying/bills/${x.id}`)).toMatchObject({
        state: 'pay',
        problems: [],
      });

      const dear = await confirmed(
        bill(s, [
          billLine(
            (
              await sent(s, [
                { ingredientId: await item(), quantity: 10, unitPrice: 2 },
              ])
            ).lines[0],
            10,
            2.5,
          ),
        ]),
      );
      expect(dear.state).toBe('look');
      expect(
        (await get('/buying/bills?show=look')).bills.map((q: any) => q.id),
      ).toContain(dear.id);
      await post(`/buying/bills/${dear.id}/looked`, {}, 403, branch);
      const ok = await post(
        `/buying/bills/${dear.id}/looked`,
        { note: 'Agreed by phone' },
        200,
        manager,
      );
      // The price is fine now, the goods are still not here.
      expect(ok.state).toBe('wait');
    });

    it('counts two bills for one order together, and a credit note back', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 10, unitPrice: 10 },
      ]);
      await receive(po, [10]);
      const l = po.lines[0];
      expect(await confirmed(bill(s, [billLine(l, 6, 10)]))).toMatchObject({
        state: 'pay',
      });
      const second = await confirmed(bill(s, [billLine(l, 6, 10)]));
      expect(second.state).toBe('look');
      await confirmed(bill(s, [billLine(l, 2, 10)], { kind: 'credit' }));
      expect((await get(`/buying/bills/${second.id}`)).state).toBe('pay');
      expect(
        (await get(`/buying/orders/${po.id}`)).lines[0].quantityBilled,
      ).toBe(10);
      const open = await get(
        `/buying/bills/to-bill?supplierId=${s}&poId=${po.id}`,
      );
      expect(open[0].toBill).toBe(0);
    });

    it('covers several orders with one bill, rent without an order, and the terms', async () => {
      const s = await supplier();
      await call(
        'patch',
        `/buying/suppliers/${s}`,
        manager,
        { paymentDays: 30, taxNumber: '100 000 000 000 003' },
        200,
      );
      const [p1, p2] = [
        await sent(s, [
          { ingredientId: await item(), quantity: 1, unitPrice: 10 },
        ]),
        await sent(s, [
          { ingredientId: await item(), quantity: 1, unitPrice: 20 },
        ]),
      ];
      const x = await post(
        '/buying/bills',
        bill(s, [billLine(p1.lines[0], 1, 10), billLine(p2.lines[0], 1, 20)]),
        201,
      );
      expect(x.total).toBe('31.5');
      const due = new Date(`${today}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + 30);
      expect(x.dueDate).toBe(due.toISOString().slice(0, 10));
      const rent = await confirmed(
        bill(
          s,
          [
            {
              category: 'rent',
              description: 'Rent January',
              quantity: 1,
              unitPrice: 5000,
              taxKind: 'exempt',
              taxRate: 0,
            },
          ],
          { outletId: null },
        ),
      );
      expect(rent).toMatchObject({
        state: 'pay',
        total: '5000',
        outletId: null,
      });
      await call('get', `/buying/bills/${rent.id}`, branch, undefined, 404);
    });

    it('warns about a number the supplier already used, also when two type it at once', async () => {
      const s = await supplier();
      const line = [
        {
          category: 'fuel',
          description: 'Fuel',
          quantity: 1,
          unitPrice: 10,
          taxKind: 'none',
          taxRate: 0,
        },
      ];
      const go = (n: string, extra: object = {}) =>
        request(app.getHttpServer())
          .post('/buying/bills')
          .set('Authorization', `Bearer ${a.adminToken}`)
          .send(bill(s, line, { supplierNumber: n, ...extra }));
      const two = await Promise.all([go('INV 0012'), go('inv-0012')]);
      expect(two.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(two.find((r) => r.status === 409)!.body).toMatchObject({
        code: 'duplicate_bill',
      });
      expect((await go('Inv/0012', { sameNumberIsFine: true })).status).toBe(
        201,
      );
    });

    it('takes the printed tax when it is a fils away and refuses another tax', async () => {
      const s = await supplier();
      const line = (extra: object = {}) => ({
        category: 'other',
        description: 'Ribbon',
        quantity: 3,
        unitPrice: 3.33,
        taxKind: 'standard',
        taxRate: 5,
        ...extra,
      });
      expect(
        await post(
          '/buying/bills',
          bill(s, [line(), line()], { taxTotal: 0.99 }),
          201,
        ),
      ).toMatchObject({ taxTotal: '0.99', total: '20.97' });
      await post('/buying/bills', bill(s, [line()], { taxTotal: 1.5 }), 400);
      // Reverse charge is worked out but never paid to the supplier.
      const rc = await post(
        '/buying/bills',
        bill(s, [line({ taxKind: 'reverse' })]),
        201,
      );
      expect(rc).toMatchObject({ taxTotal: '0', total: '9.99' });
      expect(rc.lines[0].taxAmount).toBe('0.5');
    });

    it('keeps the paper private and suggests from it without making a bill', async () => {
      const s = await supplier();
      const png = await sharp({
        create: { width: 60, height: 40, channels: 3, background: '#fff' },
      })
        .png()
        .toBuffer();
      const res = await request(app.getHttpServer())
        .post(`/buying/bills/read?supplierId=${s}`)
        .set('Authorization', `Bearer ${a.adminToken}`)
        .attach('file', png, 'bill.png')
        .expect(200);
      const read = body<any>(res);
      expect(read.supplier.id).toBe(s);
      expect(
        (await get(`/buying/bills?show=draft&supplierId=${s}`)).bills,
      ).toHaveLength(0);
      const file = `/buying/bill-files/${read.file.id}`;
      await get(file);
      await get(file, b, 404);
      await call('get', file, branch, undefined, 404);
      const [row] = await db.query<RowDataPacket[]>(
        `SELECT fileKey FROM supplierbillfile WHERE id = ?`,
        [read.file.id],
      );
      await request(app.getHttpServer())
        .get(`/uploads/${row.fileKey as string}`)
        .expect(401);
      await get(`/uploads/${row.fileKey as string}`, a, 404);
      const x = await post(
        '/buying/bills',
        bill(
          s,
          [
            {
              category: 'other',
              description: 'x',
              quantity: 1,
              unitPrice: 1,
              taxKind: 'none',
              taxRate: 0,
            },
          ],
          { fileIds: [read.file.id] },
        ),
        201,
      );
      expect(x.files).toHaveLength(1);
      // Another bill cannot take the same file.
      await post(
        '/buying/bills',
        bill(
          s,
          [
            {
              category: 'other',
              description: 'x',
              quantity: 1,
              unitPrice: 1,
              taxKind: 'none',
              taxRate: 0,
            },
          ],
          { fileIds: [read.file.id] },
        ),
        404,
      );
    });
  });

  describe('paying', () => {
    const rent = async (s: number, amount: number, extra: object = {}) =>
      confirmed(
        bill(
          s,
          [
            {
              category: 'rent',
              description: 'Rent',
              quantity: 1,
              unitPrice: amount,
              taxKind: 'none',
              taxRate: 0,
            },
          ],
          extra,
        ),
      );

    it('pays several bills of two suppliers in one go, in parts, once', async () => {
      const [s1, s2] = [await supplier(), await supplier()];
      const [x, y, z] = [
        await rent(s1, 100),
        await rent(s1, 50),
        await rent(s2, 70),
      ];
      const dto = {
        clientKey: `run-${f.uniq()}`,
        paidOn: today,
        method: 'bank',
        parts: [
          { billId: x.id, amount: 40 },
          { billId: y.id, amount: 50 },
          { billId: z.id, amount: 70 },
        ],
      };
      const [r1, r2] = await Promise.all([
        post('/buying/payments', dto, 201),
        post('/buying/payments', dto, 201),
      ]);
      expect(r1.payments.map((p: any) => p.id).sort()).toEqual(
        r2.payments.map((p: any) => p.id).sort(),
      );
      expect(r1.payments.map((p: any) => p.amount).sort()).toEqual([
        '70',
        '90',
      ]);
      expect(await get(`/buying/bills/${x.id}`)).toMatchObject({
        settled: '40',
        left: '60',
        state: 'pay',
      });
      expect((await get(`/buying/bills/${y.id}`)).state).toBe('paid');
      expect((await pay([{ billId: x.id, amount: 61 }], {}, 409)).code).toBe(
        'more_than_left',
      );
      // Two people paying the rest at the same moment.
      const race = await Promise.all(
        [1, 2].map(() =>
          request(app.getHttpServer())
            .post('/buying/payments')
            .set('Authorization', `Bearer ${a.adminToken}`)
            .send({
              clientKey: `race-${f.uniq()}`,
              paidOn: today,
              method: 'cash',
              parts: [{ billId: x.id, amount: 60 }],
            }),
        ),
      );
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const p = r1.payments.find((q: any) => q.amount === '90');
      await post(`/buying/payments/${p.id}/void`, { reason: 'Bounced' });
      await post(`/buying/payments/${p.id}/void`, { reason: 'Bounced' }, 409);
      expect((await get(`/buying/bills/${x.id}`)).left).toBe('40');
      await post(`/buying/bills/${x.id}/void`, { reason: 'x' }, 409);
    });

    it('asks once more before paying a bill that does not match', async () => {
      const s = await supplier();
      const po = await sent(s, [
        { ingredientId: await item(), quantity: 1, unitPrice: 10 },
      ]);
      const x = await confirmed(bill(s, [billLine(po.lines[0], 1, 12)]));
      expect((await pay([{ billId: x.id, amount: 1 }], {}, 409)).code).toBe(
        'needs_a_look',
      );
      await pay([{ billId: x.id, amount: 12.6 }], { anyway: true });
      expect(await get(`/buying/bills/${x.id}`)).toMatchObject({
        state: 'paid',
        needsLook: false,
        looked: { note: 'Paid anyway' },
      });
    });

    it('uses a credit note on a bill, and takes money back for one', async () => {
      const s = await supplier();
      const x = await rent(s, 100);
      const c = await rent(s, 30, { kind: 'credit' });
      await pay(
        [{ billId: x.id, amount: 31 }],
        { method: 'credit', creditBillId: c.id },
        409,
      );
      await pay([{ billId: x.id, amount: 20 }], {
        method: 'credit',
        creditBillId: c.id,
      });
      expect((await get(`/buying/bills/${c.id}`)).left).toBe('10');
      expect((await get(`/buying/bills/${x.id}`)).left).toBe('80');
      const back = await pay([{ billId: c.id, amount: 10 }]);
      expect(back.payments[0].direction).toBe('in');
      await pay(
        [{ billId: (await rent(await supplier(), 5)).id, amount: 1 }],
        { method: 'credit', creditBillId: c.id },
        400,
      );
    });

    it('never adds two currencies, keeps three decimals, and lists for the bank', async () => {
      const s = await supplier('KWD');
      await call(
        'patch',
        `/buying/suppliers/${s}`,
        a.adminToken,
        { iban: 'AE07 0331 2345 6789 0123 456', accountName: '=Farm' },
        200,
      );
      await call(
        'patch',
        `/buying/suppliers/${s}`,
        a.adminToken,
        { iban: 'AE07 0331 2345 6789 0123 457' },
        400,
      );
      const k = await rent(s, 10.125, { currency: 'KWD' });
      const d = await rent(s, 20, { currency: 'AED' });
      const run = await pay([
        { billId: k.id, amount: 1.125 },
        { billId: d.id, amount: 5 },
      ]);
      expect(
        run.payments.map((p: any) => `${p.amount} ${p.currency}`).sort(),
      ).toEqual(['1.125 KWD', '5 AED']);
      const res = await request(app.getHttpServer())
        .get(`/buying/payments/bank-list.csv?bills=${k.id},${d.id}`)
        .set('Authorization', `Bearer ${a.adminToken}`)
        .expect(200);
      expect(res.text).toContain("'=Farm,AE070331234567890123456,,,9,KWD");
      expect(res.text).toContain('15,AED');
      const o = await get('/buying/overview');
      expect(o.owed.map((q: any) => q.currency).sort()).toEqual(['AED', 'KWD']);
      expect(o.owed.find((q: any) => q.currency === 'KWD').open).toBe('9');
    });

    it('opens the same orders as it counts on the overview', async () => {
      const s = await supplier();
      const rose = await item();
      const make = (expectedAt: string) =>
        sent(s, [{ ingredientId: rose, quantity: 4, unitPrice: 2 }], {
          expectedAt,
        });
      const late = await make('2020-01-05');
      const coming = await make('2099-01-05');
      const here = await make('2099-01-06');
      await receive(here, [4]);
      const o = await get('/buying/overview');
      const list = (todo: string) =>
        get(`/purchase-orders?todo=${todo}&pageSize=100`);
      const ids = async (todo: string) =>
        (await list(todo)).data.map((p: any) => p.id);
      expect((await list('approve')).total).toBe(o.toApprove);
      expect((await list('late')).total).toBe(o.late);
      expect((await list('coming')).total).toBe(o.coming);
      expect((await list('unbilled')).total).toBe(o.receivedNotBilled);
      expect(await ids('late')).toContain(late.id);
      expect(await ids('coming')).toContain(coming.id);
      expect(await ids('late')).not.toContain(coming.id);
      expect(await ids('unbilled')).toContain(here.id);
      expect(await ids('unbilled')).not.toContain(late.id);
    });

    it('is not for a branch, and a branch never sees bank details', async () => {
      const s = await supplier();
      await call(
        'patch',
        `/buying/suppliers/${s}`,
        a.adminToken,
        { iban: 'AE070331234567890123456' },
        200,
      );
      await call('get', '/buying/payments', branch, undefined, 403);
      expect(
        (await call('get', `/buying/suppliers/${s}`, branch, undefined, 200))
          .detail,
      ).not.toHaveProperty('iban');
    });
  });

  describe('agreements, templates and suggestions', () => {
    it('counts down an agreement and refuses more than is left', async () => {
      const s = await supplier();
      const rose = await item();
      const ag = await post(
        '/buying/agreements',
        {
          supplierId: s,
          startsOn: today,
          endsOn: today,
          lines: [{ ingredientId: rose, quantity: 100, price: 1.5 }],
        },
        201,
      );
      const draw = (quantity: number) =>
        request(app.getHttpServer())
          .post(`/buying/agreements/${ag.id}/order`)
          .set('Authorization', `Bearer ${a.adminToken}`)
          .send({
            outletId: a.outletId,
            lines: [{ lineId: ag.lines[0].id, quantity }],
          });
      const two = await Promise.all([draw(60), draw(60)]);
      expect(two.map((r) => r.status).sort()).toEqual([201, 409]);
      const poId = body<any>(two.find((r) => r.status === 201)!).id;
      expect(await get(`/buying/orders/${poId}`)).toMatchObject({
        total: '90',
      });
      const [now] = await get(`/buying/agreements?supplierId=${s}`);
      expect(now.lines[0]).toMatchObject({ agreed: 100, used: 60, left: 40 });
      // An ordinary order takes the agreed price while there is enough left.
      expect(
        (await order(s, [{ ingredientId: rose, quantity: 40 }])).total,
      ).toBe('60');
      await post(`/purchase-orders/${poId}/cancel`, {}, 201);
      expect(
        (await get(`/buying/agreements?supplierId=${s}`))[0].lines[0].left,
      ).toBe(60);
      await post(`/buying/agreements/${ag.id}/end`);
      expect((await draw(1)).status).toBe(409);
    });

    it('orders from a template at today’s price', async () => {
      const s = await supplier();
      const rose = await item();
      await post(
        `/buying/suppliers/${s}/prices`,
        { ingredientId: rose, minQuantity: 1, price: 3 },
        201,
      );
      const t = await post(
        '/buying/templates',
        {
          supplierId: s,
          name: `Monday ${f.uniq()}`,
          lines: [{ ingredientId: rose, quantity: 20 }],
        },
        201,
      );
      const o = await post(
        `/buying/templates/${t.id}/order`,
        { outletId: a.outletId },
        201,
      );
      expect(await get(`/buying/orders/${o.id}`)).toMatchObject({
        total: '60',
        status: 'draft',
      });
      await post(
        '/buying/templates',
        {
          supplierId: s,
          name: t.name,
          lines: [{ ingredientId: rose, quantity: 1 }],
        },
        409,
      );
    });

    it('shows how a suggested quantity is made and orders whole boxes', async () => {
      const s = await supplier();
      const product = await f.stockedProduct(a, 50);
      const [shadow] = await db.query<RowDataPacket[]>(
        `SELECT id FROM ingredient WHERE shadowProductId = ?`,
        [product.id],
      );
      const ing = shadow.id as number;
      const box =
        (await post(
          `/buying/items/${ing}/units`,
          { name: 'Tray', factor: 12 },
          201,
        )) &&
        (await get('/buying/items')).find((i: any) => i.id === ing).units[0];
      await post(
        `/buying/suppliers/${s}/prices`,
        { ingredientId: ing, unitId: box.id, minQuantity: 1, price: 24 },
        201,
      );
      await db.execute(
        `INSERT INTO stockmovement (shopId, ingredientId, type, delta, outletId) VALUES (?, ?, 'CONSUMED', -30, ?), (?, ?, 'CONSUMED', 5, ?), (?, ?, 'ADJUSTMENT', -9, ?)`,
        [
          a.shopId,
          ing,
          a.outletId,
          a.shopId,
          ing,
          a.outletId,
          a.shopId,
          ing,
          a.outletId,
        ],
      );
      const q = `outletId=${a.outletId}&from=${today}&to=${today}&cover=4`;
      const find = async () =>
        (await get(`/buying/suggestions?${q}`)).items.find(
          (i: any) => i.ingredientId === ing,
        );
      const first = await find();
      // 25 sold in one day, four days to cover, 50 on the shelf.
      expect(first).toMatchObject({
        sold: 25,
        days: 1,
        cover: 4,
        stock: 50,
        onOrder: 0,
        quantity: 50,
      });
      expect(first.suppliers[0]).toMatchObject({
        supplierId: s,
        unitName: 'Tray',
        units: 5,
      });
      const made = await post(
        '/buying/suggestions/orders',
        {
          outletId: a.outletId,
          lines: [{ ingredientId: ing, supplierId: s, quantity: 50 }],
        },
        201,
      );
      const po = await get(`/buying/orders/${made.orders[0]}`);
      expect(po).toMatchObject({ status: 'draft', total: '120' });
      expect(await find()).toMatchObject({ onOrder: 60, quantity: 0 });

      // Fewer needed than the supplier sells: it is priced at the least they do sell.
      const big = await supplier();
      await post(
        `/buying/suppliers/${big}/prices`,
        { ingredientId: ing, unitId: box.id, minQuantity: 10, price: 12 },
        201,
      );
      const more = (
        await get(`/buying/suggestions?${q.replace('cover=4', 'cover=5')}`)
      ).items.find((i: any) => i.ingredientId === ing);
      expect(more.quantity).toBe(15);
      expect(
        more.suppliers.find((x: any) => x.supplierId === big),
      ).toMatchObject({
        cost: '1',
        currency: 'AED',
        units: 10,
        sellsFrom: 120,
      });
      const buy = (quantity: number, status: number) =>
        post(
          '/buying/suggestions/orders',
          {
            outletId: a.outletId,
            lines: [{ ingredientId: ing, supplierId: big, quantity }],
          },
          status,
        );
      expect((await buy(15, 400)).message).toContain('from 120');
      const { orders } = await buy(120, 201);
      expect((await get(`/buying/orders/${orders[0]}`)).total).toBe('120');
    });
  });

  it('scores a supplier from what happened, with a complaint and its photo', async () => {
    const s = await supplier();
    const rose = await item();
    const p1 = await sent(
      s,
      [{ ingredientId: rose, quantity: 10, unitPrice: 2 }],
      { expectedAt: today },
    );
    await receive(p1, [10]);
    const p2 = await sent(
      s,
      [{ ingredientId: rose, quantity: 10, unitPrice: 3 }],
      { expectedAt: today },
    );
    await receive(p2, [4]);
    await post(`/buying/orders/${p2.id}/close-short`, { reason: 'No more' });
    const jpg = await sharp({
      create: { width: 30, height: 30, channels: 3, background: '#a00' },
    })
      .jpeg()
      .toBuffer();
    await request(app.getHttpServer())
      .post('/buying/complaints')
      .set('Authorization', `Bearer ${branch}`)
      .field('supplierId', s)
      .field('poId', p2.id as number)
      .field('text', 'Brown petals')
      .attach('photo', jpg, 'x.jpg')
      .expect(201);
    expect(await get(`/buying/suppliers/${s}/score`)).toMatchObject({
      orders: 2,
      delivery: { due: 2, onTime: 1 },
      short: { finished: 2, short: 1 },
      prices: { items: 1, up: 1, down: 0, changes: [{ percent: 50 }] },
      complaints: { total: 1, open: 1 },
    });
    const { complaints } = await get(`/buying/complaints?supplierId=${s}`);
    await get(`/buying/complaints/${complaints[0].id}/photo`);
    await get(`/buying/complaints/${complaints[0].id}/photo`, b, 404);
    await post(`/buying/complaints/${complaints[0].id}/solve`, {
      reason: 'New stems sent',
    });
    await post(
      `/buying/complaints/${complaints[0].id}/solve`,
      { reason: 'Again' },
      409,
    );
  });

  it('keeps another branch’s purchases, bills and requests away from a branch', async () => {
    const s = await supplier();
    const rose = await item();
    const other = { outletId: outlet2 };
    const po = await sent(
      s,
      [{ ingredientId: rose, quantity: 1, unitPrice: 1 }],
      other,
    );
    const r = await post(
      '/buying/requests',
      {
        ...other,
        supplierIds: [s],
        lines: [{ ingredientId: rose, quantity: 1 }],
      },
      201,
    );
    const x = await post(
      '/buying/bills',
      bill(s, [billLine(po.lines[0], 1, 1)]),
      201,
    );
    expect(x.outletId).toBe(outlet2);
    for (const p of [
      `orders/${po.id}`,
      `orders/${po.id}/pdf`,
      `requests/${r.id}`,
      `bills/${x.id}`,
    ])
      await call('get', `/buying/${p}`, branch, undefined, 404);
    await post(`/buying/bills/${x.id}/confirm`, {}, 404, branch);
    await post(
      '/buying/bills',
      bill(s, [billLine(po.lines[0], 1, 1)]),
      404,
      branch,
    );
    // A bill of one branch cannot carry another branch's order.
    await post(
      '/buying/bills',
      bill(s, [billLine(po.lines[0], 1, 1)], { outletId: a.outletId }),
      400,
    );
    expect(
      (
        await call('get', '/buying/bills?show=draft', branch, undefined, 200)
      ).bills.map((q: any) => q.id),
    ).not.toContain(x.id);
  });
});
