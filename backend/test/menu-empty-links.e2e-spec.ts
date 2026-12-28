import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';

const run = Date.now().toString(36);

describe('Menu links to empty collections, and old template promises (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const http = () => request(app.getHttpServer());
  const tokens: string[] = [];
  const slugs = [`menu-a-${run}`, `menu-b-${run}`];
  let shopId = 0;
  let empty = 0;
  const as = (shop: number) => ({ Authorization: `Bearer ${tokens[shop]}` });
  const labels = async () =>
    (
      (await http().get(`/public/${slugs[0]}/menu`).expect(200)).body as {
        label: string;
      }[]
    ).map((m) => m.label);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    db = app.get(DatabaseService);
    for (const slug of slugs) {
      const signup = await http()
        .post('/auth/signup')
        .send({
          name: 'Owner',
          email: `${slug}@test.com`,
          password: 'password123',
          shopName: slug,
          subdomain: slug,
        })
        .expect(201);
      tokens.push((signup.body as { accessToken: string }).accessToken);
      await db.execute(`UPDATE user SET emailVerified = 1 WHERE email = ?`, [
        `${slug}@test.com`,
      ]);
      await db.execute(`UPDATE shop SET published = 1 WHERE subdomain = ?`, [
        slug,
      ]);
    }
    const [shop] = await db.query(`SELECT id FROM shop WHERE subdomain = ?`, [
      slugs[0],
    ]);
    shopId = (shop as { id: number }).id;
    const collection = async (name: string, type = 'manual') =>
      (
        await db.execute(
          `INSERT INTO collection (shopId, name, slug, collectionType, matchMode) VALUES (?, ?, ?, ?, 'all')`,
          [shopId, name, name.toLowerCase(), type],
        )
      ).insertId;
    const full = await collection('Full');
    empty = await collection('Empty');
    const byRule = await collection('Dear', 'automated');
    const byRuleEmpty = await collection('Cheap', 'automated');
    for (const [id, operator] of [
      [byRule, 'gt'],
      [byRuleEmpty, 'lt'],
    ])
      await db.execute(
        `INSERT INTO collectionrule (shopId, collectionId, position, field, operator, value) VALUES (?, ?, 0, 'price', ?, '50')`,
        [shopId, id, operator],
      );
    for (const [name, status, to] of [
      ['Rose', 'Available', full],
      ['Hidden', 'Unavailable', empty],
    ] as const) {
      const p = await db.execute(
        `INSERT INTO product (shopId, name, slug, sku, price, status, thumbnail) VALUES (?, ?, ?, ?, 100, ?, '')`,
        [shopId, name, name.toLowerCase(), `${name}-${run}`, status],
      );
      await db.execute(
        `INSERT INTO productcollection (productId, collectionId) VALUES (?, ?)`,
        [p.insertId, to],
      );
    }
    for (const [label, id] of [
      ['Full', full],
      ['Empty', empty],
      ['Dear', byRule],
      ['Cheap', byRuleEmpty],
    ] as const)
      await http()
        .post('/menu-items')
        .set(as(0))
        .send({ label, type: 'LINK', collectionId: id })
        .expect(201);
    await http()
      .post('/menu-items')
      .set(as(0))
      .send({
        label: 'More',
        type: 'DROPDOWN',
        collections: [{ collectionId: empty, sortOrder: 0 }],
      })
      .expect(201);
  });
  afterAll(() => app.close());

  it('shows every link until the owner asks, and names the empty ones', async () => {
    expect((await labels()).sort()).toEqual([
      'Cheap',
      'Dear',
      'Empty',
      'Full',
      'More',
    ]);
    const { body } = await http()
      .get('/menu-items/settings')
      .set(as(0))
      .expect(200);
    const s = body as {
      hideEmptyMenuLinks: boolean;
      emptyCollectionIds: number[];
    };
    expect(s.hideEmptyMenuLinks).toBe(false);
    expect(s.emptyCollectionIds).toHaveLength(2);
    expect(s.emptyCollectionIds).toContain(empty);
  });

  it('hides them once switched on, and a link comes back with its product', async () => {
    await http()
      .patch('/menu-items/settings')
      .set(as(0))
      .send({ hideEmptyMenuLinks: true })
      .expect(200);
    expect((await labels()).sort()).toEqual(['Dear', 'Full']);
    await db.execute(
      `UPDATE product SET status = 'Available' WHERE shopId = ? AND name = 'Hidden'`,
      [shopId],
    );
    expect((await labels()).sort()).toEqual(['Dear', 'Empty', 'Full', 'More']);
  });

  it('changes only the shop of the person who asks', async () => {
    const { body } = await http()
      .get('/menu-items/settings')
      .set(as(1))
      .expect(200);
    expect(body).toEqual({ hideEmptyMenuLinks: false, emptyCollectionIds: [] });
    await http()
      .patch('/menu-items/settings')
      .set(as(1))
      .send({ hideEmptyMenuLinks: 'yes' })
      .expect(400);
    await http().get('/menu-items/settings').expect(401);
  });

  it('takes a promise off the live theme without publishing the draft', async () => {
    const part = (id: string, text: string) => ({
      id,
      type: 'text',
      visible: true,
      settings: { text },
    });
    const config = (title: string) => ({
      header: { blocks: [] },
      footer: { blocks: [] },
      sections: [
        {
          id: 's1',
          type: 'trust_bar',
          visible: true,
          settings: {},
          blocks: [
            part('p1', 'Next-day delivery'),
            part('p2', 'Thousands of 5-star gifts'),
            part('p3', title),
          ],
        },
      ],
    });
    const theme = await db.execute(
      `INSERT INTO theme (shopId, name, config, publishedConfig, isPublished, publishedAt, createdAt, updatedAt)
       VALUES (?, 'Live', ?, ?, 1, NOW(3), NOW(3), NOW(3))`,
      [
        shopId,
        JSON.stringify(config('Not published yet')),
        JSON.stringify(config('Published')),
      ],
    );
    const before = await http()
      .get('/themes/starter-claims')
      .set(as(0))
      .expect(200);
    expect(before.body).toMatchObject({
      themeId: theme.insertId,
      claims: [{ id: 'p1' }, { id: 'p2' }],
    });
    // Another shop is told there is no such thing.
    await http()
      .post(`/themes/${theme.insertId}/starter-claims`)
      .set(as(1))
      .send({ part: 'p1', answer: 'remove' })
      .expect(404);
    await http()
      .post(`/themes/${theme.insertId}/starter-claims`)
      .set(as(0))
      .send({ part: 'p1', answer: 'remove' })
      .expect(201);
    const after = await http()
      .post(`/themes/${theme.insertId}/starter-claims`)
      .set(as(0))
      .send({ part: 'p2', answer: 'keep' })
      .expect(201);
    expect((after.body as { claims: unknown[] }).claims).toEqual([]);
    const [row] = await db.query(
      `SELECT config, publishedConfig FROM theme WHERE id = ?`,
      [theme.insertId],
    );
    const live = JSON.stringify(
      (row as { publishedConfig: unknown }).publishedConfig,
    );
    const draft = JSON.stringify((row as { config: unknown }).config);
    expect(live).toContain('Published');
    expect(live).toContain('Thousands of 5-star gifts');
    expect(live).not.toContain('Next-day delivery');
    expect(live).not.toContain('Not published yet');
    expect(draft).toContain('Not published yet');
    expect(draft).not.toContain('Next-day delivery');
    const [kept] = await db.query(
      `SELECT COUNT(*) AS n FROM themeversion WHERE themeId = ?`,
      [theme.insertId],
    );
    expect(Number((kept as { n: number }).n)).toBeGreaterThan(0);
  });
});
