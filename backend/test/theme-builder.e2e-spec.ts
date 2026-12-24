import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { verifySignupEmail } from './helpers/verify-signup-email';
import type { ThemeConfig } from '../src/themes/theme-config.types';

jest.setTimeout(30000);

interface ThemeBody {
  id: number;
  name: string;
  revision: number;
  isPublished: boolean;
  config: ThemeConfig;
  publishedConfig: ThemeConfig | null;
}
interface VersionBody {
  id: number;
  publishedAt: string;
  publishedByName: string | null;
}

// Drafts, publishing, earlier versions and "apply a template" of the theme builder.
describe('Theme builder (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  let a: { token: string; shopId: number; slug: string };
  let b: { token: string; shopId: number; slug: string };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    a = await setupShop('tb-a');
    b = await setupShop('tb-b');
  });

  afterAll(async () => {
    await app.close();
  });

  async function setupShop(prefix: string) {
    const slug = `${prefix}-${runId}`;
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ name: 'Theme Admin', email: `${slug}@test.com`, password: 'password123', shopName: slug, subdomain: slug })
      .expect(201);
    const signupBody = signup.body as { accessToken: string; devVerificationLink?: string };
    await verifySignupEmail(app.getHttpServer(), signupBody.devVerificationLink);
    const [row] = await db.query<RowDataPacket[]>(`SELECT id FROM shop WHERE subdomain = ?`, [slug]);
    return { token: signupBody.accessToken, shopId: row.id as number, slug };
  }

  const call = (shop: { token: string }, method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${shop.token}`);

  async function newTheme(name: string, extra: Record<string, unknown> = {}) {
    const res = await call(a, 'post', '/themes').send({ name, ...extra }).expect(201);
    return res.body as ThemeBody;
  }

  const withHeroText = (theme: ThemeBody, text: string): ThemeConfig => ({
    ...theme.config,
    sections: theme.config.sections.map((s) =>
      s.type === 'hero' ? { ...s, blocks: s.blocks.map((x) => (x.type === 'heading' ? { ...x, settings: { text } } : x)) } : s,
    ),
  });
  const heroText = (config: ThemeConfig) =>
    config.sections.find((s) => s.type === 'hero')?.blocks.find((x) => x.type === 'heading')?.settings.text;

  const versionsOf = async (id: number) =>
    (await call(a, 'get', `/themes/${id}/versions`).expect(200)).body as VersionBody[];

  it('refuses a save made on top of an older draft, and changes nothing', async () => {
    const theme = await newTheme('Two windows');
    const first = await call(a, 'patch', `/themes/${theme.id}`)
      .send({ config: withHeroText(theme, 'From window one'), baseRevision: theme.revision })
      .expect(200);
    expect((first.body as ThemeBody).revision).toBe(theme.revision + 1);
    await call(a, 'patch', `/themes/${theme.id}`)
      .send({ config: withHeroText(theme, 'From window two'), baseRevision: theme.revision })
      .expect(409);
    await call(a, 'post', `/themes/${theme.id}/publish`).send({ baseRevision: theme.revision }).expect(409);
    const now = (await call(a, 'get', `/themes/${theme.id}`).expect(200)).body as ThemeBody;
    expect(heroText(now.config)).toBe('From window one');
    expect(now.isPublished).toBe(false);
  });

  it('saves without a revision, as an older open tab does', async () => {
    const theme = await newTheme('Old tab');
    await call(a, 'patch', `/themes/${theme.id}`).send({ config: withHeroText(theme, 'Still works') }).expect(200);
  });

  it('keeps a version for each publish, not for each save, and gives back what was live', async () => {
    const theme = await newTheme('History');
    expect(await versionsOf(theme.id)).toEqual([]);
    for (const text of ['One', 'Two']) {
      await call(a, 'patch', `/themes/${theme.id}`).send({ config: withHeroText(theme, text) }).expect(200);
      await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    }
    await call(a, 'post', `/themes/${theme.id}/publish`).expect(201); // nothing changed
    await call(a, 'patch', `/themes/${theme.id}`).send({ config: withHeroText(theme, 'Only a draft') }).expect(200);

    const versions = await versionsOf(theme.id);
    expect(versions).toHaveLength(2);
    expect(versions[0].publishedByName).toBe('Theme Admin');
    expect(Object.keys(versions[0]).sort()).toEqual(['id', 'publishedAt', 'publishedByName']);
    const older = await call(a, 'get', `/themes/${theme.id}/versions/${versions[1].id}`).expect(200);
    expect(heroText((older.body as { config: ThemeConfig }).config)).toBe('One');

    const list = (await call(a, 'get', '/themes').expect(200)).body as (ThemeBody & { hasUnpublishedChanges: number })[];
    expect(Number(list.find((t) => t.id === theme.id)?.hasUnpublishedChanges)).toBe(1);
  });

  it('stores what was live before versions existed, the first time such a theme is published again', async () => {
    const theme = await newTheme('Published long ago');
    await db.execute(
      `UPDATE theme SET publishedConfig = ?, publishedAt = '2026-11-01 10:00:00', isPublished = 1 WHERE id = ? AND shopId = ?`,
      [JSON.stringify(withHeroText(theme, 'Long ago')), theme.id, a.shopId],
    );
    await call(a, 'patch', `/themes/${theme.id}`).send({ config: withHeroText(theme, 'New') }).expect(200);
    await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    const versions = await versionsOf(theme.id);
    expect(versions).toHaveLength(2);
    expect(versions[1].publishedAt).toContain('2026-11-01');
    const older = await call(a, 'get', `/themes/${theme.id}/versions/${versions[1].id}`).expect(200);
    expect(heroText((older.body as { config: ThemeConfig }).config)).toBe('Long ago');
  });

  it('keeps the newest 20', async () => {
    const theme = await newTheme('Many');
    for (let i = 0; i < 22; i++) {
      await call(a, 'patch', `/themes/${theme.id}`).send({ config: withHeroText(theme, `V${i}`) }).expect(200);
      await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    }
    const versions = await versionsOf(theme.id);
    expect(versions).toHaveLength(20);
    const newest = await call(a, 'get', `/themes/${theme.id}/versions/${versions[0].id}`).expect(200);
    expect(heroText((newest.body as { config: ThemeConfig }).config)).toBe('V21');
  });

  it('works out a template on top of the draft without saving it', async () => {
    const theme = await newTheme('Template');
    const mine = withHeroText(theme, 'My own words');
    const res = await call(a, 'post', `/themes/${theme.id}/template-preview`)
      .send({ template: 'market', config: mine })
      .expect(201);
    const { config } = res.body as { config: ThemeConfig };
    expect(heroText(config)).toBe('My own words');
    expect(config.globalSettings.buttons.shape).toBe('rounded');
    const now = (await call(a, 'get', `/themes/${theme.id}`).expect(200)).body as ThemeBody;
    expect(now.config).toEqual(theme.config);
    // The result is an ordinary draft: it saves as it is.
    await call(a, 'patch', `/themes/${theme.id}`).send({ config }).expect(200);
    await call(a, 'post', `/themes/${theme.id}/template-preview`).send({ template: 'nope' }).expect(400);
    await call(a, 'post', `/themes/${theme.id}/template-preview`).send({ template: 'market', config: { a: 1 } }).expect(400);
  });

  it("answers the same 404 for another shop's theme and versions as for missing ones", async () => {
    const theme = await newTheme('Private');
    await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    const [version] = await versionsOf(theme.id);
    await call(b, 'get', `/themes/${theme.id}/versions`).expect(404);
    await call(b, 'get', `/themes/${theme.id}/versions/${version.id}`).expect(404);
    await call(b, 'post', `/themes/${theme.id}/template-preview`).send({ template: 'market' }).expect(404);
    await call(b, 'post', `/themes/${theme.id}/publish`).expect(404);
    const own = (await call(b, 'post', '/themes').send({ name: 'Own' }).expect(201)).body as ThemeBody;
    await call(b, 'get', `/themes/${own.id}/versions/${version.id}`).expect(404);
  });

  it('says what the rating is only when the live site shows it, and only from real answers', async () => {
    const summary = async (qs = '') =>
      ((await request(app.getHttpServer()).get(`/public/${a.slug}/reviews/summary${qs}`).expect(200)).body as { summary: unknown }).summary;
    await db.execute(`UPDATE shop SET published = 1 WHERE id = ?`, [a.shopId]);
    const theme = await newTheme('Rated');
    await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    const { previewToken } = (await call(a, 'post', `/themes/${theme.id}/preview-token`).expect(201)).body as { previewToken: string };
    expect(await summary(`?previewToken=${previewToken}`)).toBeNull(); // nobody has rated

    const [outlet] = await db.query<RowDataPacket[]>(`SELECT id FROM outlet WHERE shopId = ? LIMIT 1`, [a.shopId]);
    const answers: [number | null, boolean][] = [[5, true], [4, true], [4, true], [null, true], [1, false]];
    for (const [i, [rating, answered]] of answers.entries()) {
      const order = await db.execute(
        `INSERT INTO \`order\` (shopId, outletId, shopOrderNumber, customerName, customerPhone, customerAddress, currency, total) VALUES (?, ?, ?, 'X', '0500000000', 'X', 'AED', 10)`,
        [a.shopId, outlet.id as number, 9000 + i],
      );
      await db.execute(
        `INSERT INTO surveyresponse (shopId, orderId, token, rating, respondedAt) VALUES (?, ?, ?, ?, ${answered ? 'NOW(3)' : 'NULL'})`,
        [a.shopId, order.insertId, `tb-${runId}-${i}`, rating],
      );
    }
    expect(await summary(`?previewToken=${previewToken}`)).toEqual({ average: 4.3, count: 3 });
    expect(await summary()).toBeNull(); // the live site has no rating block
    expect(await summary('?previewToken=wrong')).toBeNull();

    const config: ThemeConfig = {
      ...theme.config,
      sections: [
        {
          id: 'tb', type: 'trust_bar', visible: true, order: 0, settings: {},
          blocks: [{ id: 'rb', type: 'rating_badge', visible: true, order: 0, settings: {} }],
        },
      ],
    };
    await call(a, 'patch', `/themes/${theme.id}`).send({ config }).expect(200);
    await call(a, 'post', `/themes/${theme.id}/publish`).expect(201);
    expect(await summary()).toEqual({ average: 4.3, count: 3 });
    // Another shop's token opens nothing here.
    const other = (await call(b, 'post', '/themes').send({ name: 'T' }).expect(201)).body as ThemeBody;
    const otherToken = ((await call(b, 'post', `/themes/${other.id}/preview-token`).expect(201)).body as { previewToken: string }).previewToken;
    await request(app.getHttpServer()).get(`/public/${b.slug}/reviews/summary?previewToken=${previewToken}`).expect(404);
    await request(app.getHttpServer()).get(`/public/${b.slug}/reviews/summary?previewToken=${otherToken}`).expect(200);
  });
});
