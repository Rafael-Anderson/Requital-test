import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { ReadyToSellService } from '../src/ready-to-sell/ready-to-sell.service';
import { WebLook } from '../src/ready-to-sell/web-look';

const run = Date.now().toString(36);

describe('What stops a shop from selling (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let ready: ReadyToSellService;
  let region: number;
  const web = {
    page: jest.fn((url: string) =>
      Promise.resolve({
        status: 200,
        body: url.endsWith('.xml')
          ? '<urlset></urlset>'
          : '<title>Shop</title>',
      }),
    ),
    certificate: jest.fn(() =>
      Promise.resolve(new Date(Date.now() + 60 * 86_400_000)),
    ),
    image: jest.fn(() => Promise.resolve('ok')),
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(WebLook)
      .useValue(web)
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    db = app.get(DatabaseService);
    ready = app.get(ReadyToSellService);
    const [r] = await db.query<RowDataPacket[]>(
      `SELECT id FROM region WHERE countryCode = 'AE' AND nameEn = 'Dubai'`,
    );
    region = r.id as number;
  });
  afterAll(() => app.close());

  // A shop where everything a shopper needs is there.
  const good = async (name: string) => {
    const shop = await db.execute(
      `INSERT INTO shop (name, subdomain, published, currency, country, countryCode, email, whatsappNumber,
                         trn, notifyEmail, deliveryPaymentCashOnDelivery, pickupPaymentCashOnPickup)
       VALUES (?, ?, 1, 'AED', 'United Arab Emirates', 'AE', 'shop@example.com', '501112233', '100000000000003', 1, 1, 1)`,
      [name, `${name}-${run}`],
    );
    const id = shop.insertId;
    await db.execute(
      `INSERT INTO user (shopId, name, email, passwordHash, role, isOwner, emailVerified) VALUES (?, 'Owner', ?, 'x', 'admin', 1, 1)`,
      [id, `${name}-${run}@example.com`],
    );
    const outlet = await db.execute(
      `INSERT INTO outlet (shopId, name, active, deliveryEnabled, pickupEnabled, whatsapp)
       VALUES (?, 'Main', 1, 1, 0, '+971501112233')`,
      [id],
    );
    const zone = await db.execute(
      `INSERT INTO deliveryzone (outletId, name, fee, isActive, mappingConfirmedAt) VALUES (?, 'City', 20, 1, NOW())`,
      [outlet.insertId],
    );
    await db.execute(
      `INSERT INTO deliveryzoneregion (zoneId, regionId) VALUES (?, ?)`,
      [zone.insertId, region],
    );
    const product = await db.execute(
      `INSERT INTO product (shopId, name, slug, sku, thumbnail, price, status, description, trackInventory)
       VALUES (?, 'Roses', 'roses', ?, 'https://img.example.com/r.jpg', 100, 'Available', 'Twelve roses', 0)`,
      [id, `r-${name}-${run}`],
    );
    const collection = await db.execute(
      `INSERT INTO collection (shopId, name, slug) VALUES (?, 'Flowers', 'flowers')`,
      [id],
    );
    await db.execute(
      `INSERT INTO productcollection (productId, collectionId) VALUES (?, ?)`,
      [product.insertId, collection.insertId],
    );
    for (const type of ['TERMS', 'PRIVACY', 'REFUND'])
      await db.execute(
        `INSERT INTO policypage (shopId, type, content, updatedAt) VALUES (?, ?, 'Text', NOW())`,
        [id, type],
      );
    return {
      id,
      outlet: outlet.insertId,
      zone: zone.insertId,
      product: product.insertId,
      collection: collection.insertId,
    };
  };
  const keys = async (id: number, level?: string) =>
    (await ready.shop(id, true)).problems
      .filter((p) => !level || p.level === level)
      .map((p) => p.key);

  it('is for platform admins only', async () => {
    // Everyone else is told there is no such page.
    const http = request(app.getHttpServer());
    await http.get('/platform-admin/ready-to-sell').expect(404);
    await http.get('/platform-admin/ready-to-sell/1').expect(404);
  });

  it('finds nothing that stops a shop that can sell, and writes nothing', async () => {
    const s = await good('rts-good');
    const tables = ['order', 'auditlog', 'urlredirect', 'backgroundjob'];
    const rows = async () => {
      const out: number[] = [];
      for (const t of tables) {
        const [r] = await db.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?`,
          [t],
        );
        if (!Number(r.n)) continue;
        const [c] = await db.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM \`${t}\` WHERE shopId = ?`,
          [s.id],
        );
        out.push(Number(c.n));
      }
      return out;
    };
    const before = await rows();
    const answer = await ready.shop(s.id, true);
    expect(answer.notChecked).toEqual([]);
    expect(answer.problems.filter((p) => p.level === 'stop')).toEqual([]);
    const lose = answer.problems.filter((p) => p.level === 'lose');
    // No look is published, and nobody has alerts on.
    expect(lose.map((p) => p.key).sort()).toEqual(['no_app_alert', 'no_look']);
    const some = answer.problems.find((p) => p.key === 'some_regions');
    expect(some?.title).toContain('1 of');
    expect(await rows()).toEqual(before);
  });

  it('says when no address is accepted, although there is a delivery area', async () => {
    const s = await good('rts-area');
    await db.execute(`DELETE FROM deliveryzoneregion WHERE zoneId = ?`, [
      s.zone,
    ]);
    expect(await keys(s.id, 'stop')).toEqual(['no_area']);
    await db.execute(`UPDATE outlet SET deliveryRadiusKm = 20 WHERE id = ?`, [
      s.outlet,
    ]);
    expect(await keys(s.id, 'stop')).toEqual([]);
  });

  it('says when there is no day, no way to pay or nothing to buy', async () => {
    const s = await good('rts-stop');
    const shut = Object.fromEntries(
      ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
        d,
        { open: '09:00', close: '18:00', closed: true },
      ]),
    );
    await db.execute(
      `UPDATE shop SET deliveryHours = ?, deliveryPaymentCashOnDelivery = 0, deliveryPaymentCardOnline = 0 WHERE id = ?`,
      [JSON.stringify(shut), s.id],
    );
    expect((await keys(s.id, 'stop')).sort()).toEqual([
      'no_day_delivery',
      'no_payment_delivery',
    ]);
    await db.execute(`UPDATE product SET trackInventory = 1 WHERE id = ?`, [
      s.product,
    ]);
    const ing = await db.execute(
      `INSERT INTO ingredient (shopId, name, unit, shadowProductId) VALUES (?, 'Roses', 'pc', ?)`,
      [s.id, s.product],
    );
    await db.execute(
      `INSERT INTO outletingredientstock (outletId, ingredientId, stockQuantity) VALUES (?, ?, 0)`,
      [s.outlet, ing.insertId],
    );
    const all = await keys(s.id);
    expect(all).toEqual(expect.arrayContaining(['nothing_to_buy', 'sold_out']));
  });

  it('finds weak products, photos that do not load and links that go nowhere', async () => {
    const s = await good('rts-weak');
    await db.execute(
      `INSERT INTO product (shopId, name, slug, sku, thumbnail, price, status, trackInventory)
       VALUES (?, 'Mystery', 'mystery', ?, '', 0, 'Available', 0),
              (?, 'Gone', 'gone', ?, '/uploads/products/none.jpg', 50, 'Available', 0),
              (?, 'Hidden', 'hidden', ?, '', 0, 'Draft', 0)`,
      [s.id, `a-${run}`, s.id, `b-${run}`, s.id, `c-${run}`],
    );
    await db.execute(
      `INSERT INTO collection (shopId, name, slug) VALUES (?, 'Empty', 'empty')`,
      [s.id],
    );
    await db.execute(
      `INSERT INTO menuitem (shopId, label, type, collectionId)
       SELECT shopId, 'To nothing', 'LINK', id FROM collection WHERE shopId = ? AND slug = 'empty'`,
      [s.id],
    );
    await db.execute(
      `INSERT INTO theme (shopId, name, isPublished, config, publishedConfig, updatedAt) VALUES (?, 'T', 1, '{}', ?, NOW())`,
      [
        s.id,
        JSON.stringify({
          sections: [
            {
              type: 'hero',
              visible: true,
              settings: { linkUrl: '/collections/no-such' },
            },
            {
              type: 'image',
              visible: false,
              settings: { linkUrl: '/products/not-shown' },
            },
            { type: 'cta', settings: { linkUrl: '/collections/flowers' } },
          ],
        }),
      ],
    );
    const { problems } = await ready.shop(s.id, true);
    const by = (key: string) => problems.find((p) => p.key === key);
    expect(by('no_price')?.examples).toEqual(['Mystery']);
    expect(by('no_photo')?.examples).toEqual(['Mystery']);
    expect(by('photo_missing')?.examples).toEqual(['Gone']);
    expect(by('no_collection')?.title).toBe(
      'In no collection: 2 of 3 products',
    );
    expect(by('dead_links')?.examples).toEqual([
      'Look of the shop: hero (/collections/no-such)',
    ]);
    expect(by('empty_links')?.examples).toEqual(['Menu: To nothing']);
  });

  it('says when nobody would hear about an order, and counts orders left waiting', async () => {
    const s = await good('rts-quiet');
    await db.execute(`UPDATE outlet SET whatsapp = NULL WHERE id = ?`, [
      s.outlet,
    ]);
    await db.execute(`UPDATE user SET disabledAt = NOW() WHERE shopId = ?`, [
      s.id,
    ]);
    await db.execute(
      `INSERT INTO \`order\` (shopId, shopOrderNumber, outletId, customerName, customerPhone, customerAddress, status, paymentStatus, total, currency, createdAt)
       VALUES (?, 1, ?, 'A', '1', 'x', 'pending', 'unpaid', 10, 'AED', ?)`,
      [s.id, s.outlet, new Date(Date.now() - 5 * 3_600_000)],
    );
    const { problems } = await ready.shop(s.id, true);
    expect(problems[0].key).toBe('no_alert');
    expect(problems.find((p) => p.key === 'waiting')?.title).toBe(
      '1 order waiting to be accepted for over 2 hours',
    );
  });

  it('keeps a look for a while and still answers when the web cannot be reached', async () => {
    const s = await good('rts-web');
    web.page.mockResolvedValueOnce(null as never);
    const first = await ready.shop(s.id, true);
    expect(first.notChecked).toEqual(['The home page could not be opened.']);
    expect(await ready.shop(s.id)).toBe(first);
  });
});
