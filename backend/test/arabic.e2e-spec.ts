import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../src/database/database.service';
import {
  loadOrderEmailData,
  loadOrderLanguage,
} from '../src/orders/order-email-data';
import { body, bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';

// A shop in two languages: what is off stays exactly as it was, what is missing stays
// English, and one shop's Arabic is never another's.

jest.setTimeout(240000);

type Row = Record<string, unknown>;

describe('Arabic (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let fx: ReturnType<typeof makeFixtures>;

  beforeAll(async () => {
    ({ app, db } = await bootApp());
    fx = makeFixtures(app, db);
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => app.getHttpServer();
  const owner = (r: request.Test, shop: W5Shop) =>
    r.set('Authorization', `Bearer ${shop.adminToken}`);
  const read = async <T = Row>(path: string, status = 200) =>
    body<T>(await request(http()).get(path).expect(status));
  const save = (shop: W5Shop, items: { key: string; ar: string }[], s = 200) =>
    owner(request(http()).put('/translations'), shop).send({ items }).expect(s);
  const list = async (shop: W5Shop, group: string, extra = '') =>
    body<{
      data: { key: string; en: string; ar: string | null; outdated: boolean }[];
    }>(
      await owner(
        request(http()).get(`/translations?group=${group}${extra}`),
        shop,
      ).expect(200),
    ).data;

  // What a platform admin does for one shop before the texts are approved.
  const letIn = (shopId: number) =>
    db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'arabic_early_access', 1)`,
      [shopId],
    );

  async function arabicShop(prefix: string, on = true) {
    const shop = await fx.setupShop(prefix);
    const product = await fx.stockedProduct(shop, 50, {
      name: 'Red Roses',
      description: '<p>Twelve red roses</p>',
    });
    const [row] = await db.query<RowDataPacket[]>(
      `SELECT slug FROM product WHERE id = ?`,
      [product.id],
    );
    await fx.publish(shop);
    if (on) {
      await letIn(shop.shopId);
      await owner(request(http()).patch('/shop'), shop)
        .send({ arabicEnabled: true })
        .expect(200);
    }
    return { shop, product, slug: row.slug as string };
  }

  it('is off for a new shop, and the Arabic address then answers in English', async () => {
    const { shop, product } = await arabicShop('ar-off', false);
    await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد أحمر' }]);
    const info = await read(`/public/${shop.slug}`);
    expect(info.arabic).toBeNull();
    const [order] = [
      await fx.storefrontOrder(shop, [{ productId: product.id, quantity: 1 }], {
        customerEmail: 'off@test.com',
      }),
    ];
    expect(order).toBeTruthy();
    const [stored] = await db.query<RowDataPacket[]>(
      `SELECT language FROM \`order\` WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
      [shop.shopId],
    );
    expect(stored.language).toBe('en');
  });

  it('is locked until a platform admin approves the texts, and owners can write meanwhile', async () => {
    const approve = (enabled: boolean) =>
      db.execute(
        `INSERT INTO platformswitch (name, enabled) VALUES ('arabic_texts_approved', ?)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
        [enabled],
      );
    const [was] = await db.query<RowDataPacket[]>(
      `SELECT enabled FROM platformswitch WHERE name = 'arabic_texts_approved'`,
    );
    const { shop, product } = await arabicShop('ar-lock', false);
    const patch = (body: object, status: number) =>
      owner(request(http()).patch('/shop'), shop).send(body).expect(status);
    const summary = async () =>
      body<Row>(
        await owner(
          request(http()).get('/translations/summary'),
          shop,
        ).expect(200),
      );
    try {
      await approve(false);
      expect(await summary()).toMatchObject({
        approved: false,
        mayTurnOn: false,
      });
      const refused = await patch({ arabicEnabled: true }, 400);
      expect(body<Row>(refused).message).toContain('not available yet');
      await patch({ invoiceBilingual: true }, 400);
      // Nothing else in the settings is held back, and the texts can be written.
      await patch({ arabicFirst: false, arabicEnabled: false }, 200);
      await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد' }]);

      await approve(true);
      expect(await summary()).toMatchObject({
        approved: true,
        mayTurnOn: true,
      });
      await patch({ arabicEnabled: true }, 200);
      // Taking the approval back leaves a shop that sells in Arabic alone.
      await approve(false);
      await patch({ arabicEnabled: true, arabicFirst: true }, 200);
      expect((await read(`/public/${shop.slug}`)).arabic).toEqual({
        first: true,
      });
    } finally {
      await approve(Boolean(was?.enabled));
    }
  });

  it('answers in Arabic where there is some and in English where there is none', async () => {
    const { shop, product, slug } = await arabicShop('ar-on');
    await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد أحمر' }]);
    const arabic = await read(
      `/public/${shop.slug}/products/slug/${slug}?lang=ar`,
    );
    const english = await read(`/public/${shop.slug}/products/slug/${slug}`);
    expect(arabic.name).toBe('ورد أحمر');
    expect(arabic.description).toBe(english.description);
    expect(english.name).toBe('Red Roses');
    // The same page otherwise: same id, same price, same address.
    for (const k of ['id', 'price', 'slug'])
      expect(arabic[k]).toEqual(english[k]);
    expect((await read(`/public/${shop.slug}`)).arabic).toEqual({
      first: false,
    });
  });

  it('tells the owner what is missing, and what changed in English since', async () => {
    const { shop, product } = await arabicShop('ar-missing');
    const key = `product:${product.id}:name`;
    const one = async () =>
      (await list(shop, 'products')).find((u) => u.key === key)!;
    expect((await one()).ar).toBeFalsy();
    await save(shop, [{ key, ar: 'ورد أحمر' }]);
    const before = await one();
    expect(before.ar).toBe('ورد أحمر');
    await owner(request(http()).patch(`/products/${product.id}`), shop)
      .send({ name: 'White Roses' })
      .expect(200);
    expect(before.outdated).toBe(false);
    expect((await one()).outdated).toBe(true);
    // Emptying it takes it away.
    await save(shop, [{ key, ar: '' }]);
    expect((await one()).ar).toBeFalsy();
  });

  it('gives a form the Arabic of the thing it edits, only for a shop that has Arabic on', async () => {
    const forms = async (shop: W5Shop, id: number) =>
      body<{ enabled: boolean; items: { key: string }[] }>(
        await owner(
          request(http()).get(`/translations/entity?type=product&id=${id}`),
          shop,
        ).expect(200),
      );
    const on = await arabicShop('ar-form');
    const off = await arabicShop('ar-form-off', false);
    const mine = await forms(on.shop, on.product.id);
    expect(mine.enabled).toBe(true);
    expect(mine.items.map((i) => i.key)).toContain(
      `product:${on.product.id}:name`,
    );
    expect(await forms(off.shop, off.product.id)).toEqual({
      enabled: false,
      items: [],
    });
    // Another shop's product looks like one that does not exist.
    const theirs = await forms(on.shop, off.product.id);
    expect(theirs).toEqual(await forms(on.shop, 999999999));
    expect(theirs.items).toEqual([]);
  });

  it('refuses the texts of another shop, and does not say they exist', async () => {
    const mine = await arabicShop('ar-mine');
    const theirs = await arabicShop('ar-theirs');
    const key = `product:${theirs.product.id}:name`;
    const other = await save(mine.shop, [{ key, ar: 'x' }], 404);
    const none = await save(
      mine.shop,
      [{ key: 'product:999999999:name', ar: 'x' }],
      404,
    );
    expect(body<Row>(other).message).toEqual(body<Row>(none).message);
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM contenttranslation WHERE entityType = 'product' AND entityId = ?`,
      [theirs.product.id],
    );
    expect(rows).toHaveLength(0);
  });

  it('comes back unchanged through a file, and only the owner and managers may', async () => {
    const { shop, product } = await arabicShop('ar-csv');
    await save(shop, [
      { key: `product:${product.id}:name`, ar: 'ورد "أحمر"، كبير' },
    ]);
    const csv = (
      await owner(request(http()).get('/translations/export'), shop).expect(200)
    ).text;
    expect(csv).toContain('ورد ""أحمر""، كبير');
    await save(shop, [{ key: `product:${product.id}:name`, ar: '' }]);
    await owner(request(http()).post('/translations/import/confirm'), shop)
      .attach('file', Buffer.from(csv, 'utf8'), 'arabic.csv')
      .expect(201);
    const back = (await list(shop, 'products')).find(
      (u) => u.key === `product:${product.id}:name`,
    );
    expect(back?.ar).toBe('ورد "أحمر"، كبير');
    await request(http()).get('/translations/summary').expect(401);
  });

  it('names the branch and a custom order to pay in Arabic, and never changes a figure', async () => {
    const { shop, product } = await arabicShop('ar-pay');
    await owner(request(http()).patch(`/outlets/${shop.outletId}`), shop)
      .send({ nameAr: 'فرع المارينا' })
      .expect(200);
    const outlets = `/public/${shop.slug}/outlets`;
    const named = async (path: string) =>
      ((await read(path)) as unknown as { name: string }[])[0].name;
    expect(await named(`${outlets}?lang=ar`)).toBe('فرع المارينا');
    const english = await named(outlets);
    expect(english).not.toBe('فرع المارينا');

    await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد أحمر' }]);
    await owner(request(http()).patch('/payment-settings/stripe'), shop)
      .send({ enabled: false })
      .expect(200);
    await owner(request(http()).patch('/payment-settings/nomod'), shop)
      .send({
        enabled: true,
        credentials: {
          apiKey: 'not-a-key',
          webhookSecret: `whsec_${Buffer.from('not-a-secret-at-all').toString('base64')}`,
        },
      })
      .expect(200);
    const draft = await owner(
      request(http()).post('/shop/draft-orders'),
      shop,
    ).send({
      outletId: shop.outletId,
      customerName: 'Layla',
      customerPhone: '0501234567',
      orderType: 'pickup',
      items: [
        { productId: product.id, quantity: 2 },
        { customName: 'Silk bow', price: 12.5, quantity: 1 },
      ],
    });
    const sent = await owner(
      request(http()).post(
        `/shop/draft-orders/${(draft.body as { id: number }).id}/send-invoice`,
      ),
      shop,
    ).expect(201);
    const token = (sent.body as { payLink: { url: string } }).payLink.url
      .split('/')
      .pop();
    interface Page {
      bill: { total: string; lines: { name: string; lineTotal: string }[] };
      fulfilment: { outletName: string };
    }
    const pay = `/public/${shop.slug}/custom-orders/pay/${token}`;
    const [ar, en] = (await Promise.all([
      read(`${pay}?lang=ar`),
      read(pay),
    ])) as unknown as Page[];
    expect(ar.bill.lines.map((l) => l.name)).toEqual(['ورد أحمر', 'Silk bow']);
    expect(en.bill.lines.map((l) => l.name)).toEqual(['Red Roses', 'Silk bow']);
    expect(ar.fulfilment.outletName).toBe('فرع المارينا');
    expect(en.fulfilment.outletName).toBe(english);
    expect(ar.bill.total).toBe(en.bill.total);
  });

  it('finds Arabic words however they are spelled', async () => {
    const { shop, product } = await arabicShop('ar-find');
    await save(shop, [
      { key: `product:${product.id}:name`, ar: 'هدية ورود أنيقة' },
    ]);
    for (const q of ['هديه', 'انيقه', 'ورود', 'الورود', 'red roses']) {
      const res = await request(http())
        .get(`/public/${shop.slug}/search`)
        .query({ q, lang: 'ar' })
        .expect(200);
      expect(`${q}: ${JSON.stringify(res.body)}`).toContain(
        `"id":${product.id}`,
      );
    }
  });

  it('writes to the customer in the language of the order, with the message untouched', async () => {
    const { shop, product } = await arabicShop('ar-mail');
    await owner(request(http()).patch('/shop'), shop)
      .send({ notifyEmail: true })
      .expect(200);
    await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد أحمر' }]);
    const send = (lang: string, email: string) =>
      request(http())
        .post(`/public/${shop.slug}/orders${lang}`)
        .send({
          customerName: 'ليلى',
          customerPhone: '0501234567',
          customerEmail: email,
          customerAddress: 'Pickup',
          outletId: shop.outletId,
          orderType: 'pickup',
          paymentMethod: 'cash_on_pickup',
          receiverMessage: 'كل عام وأنتِ بخير  Mum',
          items: [{ productId: product.id, quantity: 1 }],
        })
        .expect(201);
    await send('?lang=ar', 'layla@test.com');
    await send('', 'eng@test.com');
    // The email is queued after the answer has gone out.
    const to = async (email: string) => {
      for (let i = 0; i < 40; i++) {
        const [job] = await db.query<RowDataPacket[]>(
          `SELECT payload FROM job WHERE shopId = ? AND type = 'send_email'
              AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.to')) = ?`,
          [shop.shopId, email],
        );
        if (job) return job.payload as Record<string, string>;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no email to ${email}`);
    };
    const arabic = await to('layla@test.com');
    expect(arabic.subject).toMatch(/^تأكيد الطلب رقم \d+$/);
    expect(arabic.html).toContain('dir="rtl" lang="ar"');
    expect(arabic.html).toContain('ورد أحمر');
    expect(arabic.html).toContain('كل عام وأنتِ بخير  Mum');
    expect(arabic.html).toContain(`/ar/orders/`);
    const english = await to('eng@test.com');
    expect(english.subject).toMatch(/^Order confirmation #\d+$/);
    expect(english.html).toContain('Red Roses');
    expect(english.html).not.toContain('/ar/orders/');

    // Arabic off: the order keeps its language, and its links lead to a page that exists.
    const orders = await db.query<RowDataPacket[]>(
      `SELECT id FROM \`order\` WHERE shopId = ? ORDER BY id`,
      [shop.shopId],
    );
    await owner(request(http()).patch('/shop'), shop)
      .send({ arabicEnabled: false })
      .expect(200);
    const [ar, en] = await Promise.all(
      orders.map((o) => loadOrderEmailData(db, shop.shopId, o.id as number)),
    );
    expect(ar).toMatchObject({ lang: 'ar', rtl: true });
    expect(ar!.lines[0].name).toBe('ورد أحمر');
    expect(ar!.trackUrl).not.toContain('/ar/');
    expect(en).toMatchObject({ lang: 'en', rtl: false });
    expect(
      await loadOrderLanguage(db, shop.shopId, orders[0].id as number),
    ).toMatchObject({ lang: 'ar', linkLang: 'en' });
  });

  it('prints the invoice in both languages only when asked, and freezes it', async () => {
    const { shop, product } = await arabicShop('ar-inv');
    await save(shop, [{ key: `product:${product.id}:name`, ar: 'ورد أحمر' }]);
    await owner(request(http()).patch('/shop'), shop)
      .send({ invoiceBilingual: true, trn: '100123456700003' })
      .expect(200);
    const order = await fx.adminOrder(shop, [
      { productId: product.id, quantity: 1 },
    ]);
    const made = await owner(request(http()).post('/invoices'), shop)
      .send({ orderId: order.id, type: 'INVOICE' })
      .expect(201);
    const id = body<{ id: number }>(made).id;
    const html = async () =>
      (
        await owner(request(http()).get(`/invoices/${id}/pdf`), shop).expect(
          200,
        )
      ).text;
    const first = await html();
    expect(first).toContain('فاتورة');
    expect(first).toContain('ورد أحمر');
    expect(first).toContain('TRN: 100123456700003');
    expect(first).toContain(
      'Tax Invoice <span class="ar" lang="ar" dir="rtl">فاتورة ضريبية</span>',
    );
    await owner(request(http()).patch('/shop'), shop)
      .send({ invoiceBilingual: false })
      .expect(200);
    await save(shop, [{ key: `product:${product.id}:name`, ar: 'اسم آخر' }]);
    expect(await html()).toBe(first);
  });
});
