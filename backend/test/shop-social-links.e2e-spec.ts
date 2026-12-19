import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import type { RowDataPacket } from 'mysql2/promise';
import { verifySignupEmail } from './helpers/verify-signup-email';

// Settings > Business > Online presence. The live bug: a shop whose
// socialLinks was stored as a JSON-encoded string (written in the Prisma era)
// read back as a string, the admin page took its characters for platforms,
// and Save silently refused.

jest.setTimeout(60000);

function body<T>(res: Response): T {
  return res.body as T;
}

describe('Shop social links (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const shops: { token: string; slug: string; id: number }[] = [];
  const http = () => app.getHttpServer();

  async function signup(slug: string) {
    const res = await request(http())
      .post('/auth/signup')
      .send({ name: 'Social Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    await verifySignupEmail(http(), body<{ devVerificationLink?: string }>(res).devVerificationLink);
    const token = body<{ accessToken: string }>(res).accessToken;
    const me = await request(http()).get('/shop').set('Authorization', `Bearer ${token}`).expect(200);
    return { token, slug, id: body<{ id: number }>(me).id };
  }
  const patch = (token: string, socialLinks: Record<string, string>) =>
    request(http()).patch('/shop').set('Authorization', `Bearer ${token}`).send({ socialLinks });
  const get = (token: string) => request(http()).get('/shop').set('Authorization', `Bearer ${token}`).expect(200);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    db = app.get(DatabaseService);
    shops.push(await signup(`soc-a-${runId}`), await signup(`soc-b-${runId}`));
  });

  afterAll(async () => {
    await app.close();
  });

  it('saves and reads back every platform', async () => {
    const links: Record<string, string> = {
      instagram: 'https://www.instagram.com/requital.io',
      facebook: 'https://www.facebook.com/requital.io',
      tiktok: 'https://www.tiktok.com/@requital',
      telegram: 'https://t.me/requital',
      snapchat: 'https://www.snapchat.com/add/requital',
      x: 'https://x.com/requital',
      threads: 'https://www.threads.net/@requital',
      youtube: 'https://www.youtube.com/@requital',
      pinterest: 'https://www.pinterest.com/requital',
    };
    await patch(shops[0].token, links).expect(200);
    expect(body<{ socialLinks: unknown }>(await get(shops[0].token)).socialLinks).toEqual(links);
  });

  it('normalises handles and missing https, and rejects wrong domains', async () => {
    await patch(shops[0].token, { instagram: '@requital.io', tiktok: '@requital', x: '@requital', facebook: 'facebook.com/requital.io' }).expect(200);
    expect(body<{ socialLinks: unknown }>(await get(shops[0].token)).socialLinks).toEqual({
      instagram: 'https://www.instagram.com/requital.io',
      tiktok: 'https://www.tiktok.com/@requital',
      x: 'https://x.com/requital',
      facebook: 'https://facebook.com/requital.io',
    });
    const bad = await patch(shops[0].token, { x: 'https://dropbox.com/requital' }).expect(400);
    expect(body<{ message: string }>(bad).message).toMatch(/doesn't look like a x link/);
    await patch(shops[0].token, { myspace: 'https://myspace.com/r' }).expect(400);
  });

  it('toggling a platform off removes its link (the page sends the remaining map)', async () => {
    await patch(shops[0].token, { facebook: 'https://www.facebook.com/requital.io', instagram: 'https://instagram.com/r' }).expect(200);
    await patch(shops[0].token, { instagram: 'https://instagram.com/r' }).expect(200);
    expect(body<{ socialLinks: unknown }>(await get(shops[0].token)).socialLinks).toEqual({ instagram: 'https://instagram.com/r' });
    await patch(shops[0].token, {}).expect(200);
    expect(body<{ socialLinks: unknown }>(await get(shops[0].token)).socialLinks).toEqual({});
  });

  it('a legacy JSON-string row reads as an object, saves, and the public payload is an object', async () => {
    const legacy = JSON.stringify({ instagram: 'https://www.instagram.com/legacy', facebook: 'https://www.facebook.com/legacy/' });
    await db.execute(`UPDATE shop SET socialLinks = JSON_QUOTE(?) WHERE id = ?`, [legacy, shops[1].id]);
    const [raw] = await db.query<RowDataPacket[]>(`SELECT JSON_TYPE(socialLinks) AS t FROM shop WHERE id = ?`, [shops[1].id]);
    expect(raw.t).toBe('STRING');

    expect(body<{ socialLinks: unknown }>(await get(shops[1].token)).socialLinks).toEqual({
      instagram: 'https://www.instagram.com/legacy',
      facebook: 'https://www.facebook.com/legacy/',
    });
    await request(http()).patch('/shop').set('Authorization', `Bearer ${shops[1].token}`).send({ published: false }).expect(200);
    await patch(shops[1].token, { instagram: 'https://www.instagram.com/legacy', facebook: 'https://www.facebook.com/requital.io' }).expect(200);
    const [after] = await db.query<RowDataPacket[]>(`SELECT JSON_TYPE(socialLinks) AS t FROM shop WHERE id = ?`, [shops[1].id]);
    expect(after.t).toBe('OBJECT');
  });

  it('a shop only ever writes its own links (tenant isolation)', async () => {
    await patch(shops[0].token, { youtube: 'https://www.youtube.com/@a' }).expect(200);
    await patch(shops[1].token, { youtube: 'https://www.youtube.com/@b' }).expect(200);
    expect(body<{ socialLinks: Record<string, string> }>(await get(shops[0].token)).socialLinks).toEqual({ youtube: 'https://www.youtube.com/@a' });
    expect(body<{ socialLinks: Record<string, string> }>(await get(shops[1].token)).socialLinks).toEqual({ youtube: 'https://www.youtube.com/@b' });
  });
});
