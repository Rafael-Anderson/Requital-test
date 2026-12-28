import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import * as bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { verifySignupEmail } from './helpers/verify-signup-email';

interface AuthResponse {
  accessToken: string;
  refreshToken?: string | null;
  accessTokenExpiresIn?: number;
  devVerificationLink?: string;
}
interface PlatformLoginResponse {
  admin: { id: number; email: string; name: string };
}
interface PlatformShop {
  id: number;
  status: 'active' | 'suspended';
}
interface PaginatedPlatformShops {
  data: PlatformShop[];
  page: number;
  pageSize: number;
  total: number;
}
interface PlatformShopDetail {
  integrations: { whatsappConfigured: boolean };
}
interface MeResponse {
  impersonating?: boolean;
  shopId: number;
}
interface PlatformSettingsResponse {
  envVars: { name: string; configured: boolean }[];
  webhookUrls: { slider: string };
}
interface PlatformLoginErrorBody {
  message: string | string[];
}
interface AuditLogEntry {
  action: string;
}

function body<T>(res: Response): T {
  return res.body as T;
}

// Session-cookie migration (security audit finding #1, phase 1): the
// platform-auth session lives in an httpOnly cookie now, not a bearer
// token in the JSON body — see PlatformAuthController/platform-auth.
// constants.ts. supertest has no built-in cookie jar, so these two helpers
// do by hand what a browser does automatically: pull the Set-Cookie values
// off a login response and replay them as a single Cookie header on later
// requests in the same "session".
function extractCookies(res: Response): Record<string, string> {
  const lines = res.get('Set-Cookie') ?? [];
  const cookies: Record<string, string> = {};
  for (const line of lines) {
    const pair = line.split(';')[0];
    const idx = pair.indexOf('=');
    cookies[pair.slice(0, idx)] = pair.slice(idx + 1);
  }
  return cookies;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

// Covers the scope's three required checks: platform token cannot access
// merchant routes and vice versa (separate JWT scope), impersonation writes
// an audit entry, and no secret values appear in any platform-admin
// response. Also covers suspend/unsuspend, since this spec is the natural
// home for the access-model coverage the Slider spec's own 404 test points
// back to.
describe('Platform admin (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const runId = Date.now();
  const shopSlug = `platform-admin-test-${runId}`;
  const platformEmail = `platform-admin-${runId}@test.com`;
  const platformPassword = 'platform-password-123';

  let shopId: number;
  let adminToken: string;
  // Cookie header string + the CSRF token value, replayed on every
  // platform-auth/platform-admin request the way a browser would replay
  // its cookie jar automatically. GET requests only need the cookie; any
  // state-changing request also needs the X-CSRF-Token header (see the
  // 'CSRF protection' describe block below for what happens without it).
  let platformCookie: string;
  let platformCsrfToken: string;
  let platformAdminId: number;

  async function platformLogin() {
    const res = await request(app.getHttpServer())
      .post('/platform-auth/login')
      .send({ email: platformEmail, password: platformPassword })
      .expect(201);
    const cookies = extractCookies(res);
    return {
      cookieHeaderStr: cookieHeader(cookies),
      csrfToken: cookies['req-platform-csrf'],
    };
  }

  beforeAll(async () => {
    // PLATFORM_JWT_SECRET must come from .env (loaded by the 'dotenv/config'
    // import at the top of this file), not set here — PlatformAuthModule's
    // JwtModule.register(...) reads process.env.PLATFORM_JWT_SECRET at
    // class-decorator/import time, which runs before this beforeAll ever
    // does (import { AppModule } below already triggered it).
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = moduleFixture.get(DatabaseService);

    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        name: 'Platform Test Merchant Admin',
        email: `platform-merchant-${runId}@test.com`,
        password: 'password123',
        shopName: 'Platform Test Shop',
        subdomain: shopSlug,
      })
      .expect(201);
    adminToken = body<AuthResponse>(signup).accessToken;
    await verifySignupEmail(
      app.getHttpServer(),
      body<AuthResponse>(signup).devVerificationLink,
    );
    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    shopId = body<{ shopId: number }>(me).shopId;

    const passwordHash = await bcrypt.hash(platformPassword, 10);
    const insertResult = await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [platformEmail, passwordHash, 'Platform Test Admin'],
    );
    platformAdminId = insertResult.insertId;

    const session = await platformLogin();
    platformCookie = session.cookieHeaderStr;
    platformCsrfToken = session.csrfToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('separate JWT scope', () => {
    it('a platform session cookie cannot access a merchant route', async () => {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Cookie', platformCookie)
        .expect(401);
    });

    it('a merchant token cannot access a platform-admin route', async () => {
      await request(app.getHttpServer())
        .get('/platform-admin/shops')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('an unauthenticated request to a platform-admin route 404s, not 401/403', async () => {
      await request(app.getHttpServer())
        .get('/platform-admin/shops')
        .expect(404);
      await request(app.getHttpServer())
        .get(`/platform-admin/shops/${shopId}`)
        .expect(404);
    });
  });

  describe('shops list/detail', () => {
    it('lists the seeded shop and reveals no secret values', async () => {
      const res = await request(app.getHttpServer())
        .get('/platform-admin/shops?pageSize=100')
        .set('Cookie', platformCookie)
        .expect(200);
      const page = body<PaginatedPlatformShops>(res);
      expect(page.data.some((s) => s.id === shopId)).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    });

    it('tells two shops with the same name apart by their web address', async () => {
      const marker = `twin${runId}`;
      const db = app.get(DatabaseService);
      const ids: number[] = [];
      for (const n of [1, 2])
        ids.push(
          (
            await db.execute(
              `INSERT INTO shop (name, subdomain, domainType, customDomain, customDomainStatus) VALUES (?, ?, ?, ?, ?)`,
              n === 1
                ? [marker, `${marker}-1`, 'subdomain', null, null]
                : [
                    marker,
                    `${marker}-2`,
                    'custom',
                    `${marker}.example.com`,
                    'verified',
                  ],
            )
          ).insertId,
        );
      const get = (query: string) =>
        request(app.getHttpServer())
          .get(`/platform-admin/shops/names?${query}`)
          .set('Cookie', platformCookie);
      const both = await get(`ids=${ids.join(',')}`).expect(200);
      const addresses = body<{ id: number; name: string; address: string }[]>(
        both,
      ).map((x) => x.address);
      expect(addresses[0]).toContain(`${marker}-1.`);
      expect(addresses[1]).toBe(`${marker}.example.com`);
      expect(
        body<unknown[]>(await get(`q=${marker}.example`).expect(200)),
      ).toEqual([
        { id: ids[1], name: marker, address: `${marker}.example.com` },
      ]);
      expect(body<unknown[]>(await get('').expect(200))).toEqual([]);
      await get('ids=1;2').expect(400);
      await request(app.getHttpServer())
        .get(`/platform-admin/shops/names?ids=${ids[0]}`)
        .expect(404);
    });

    // The endpoint used to return every shop row. Against a database with a
    // real shop count that is a crash, not a slow page, so the cap is asserted
    // rather than assumed: pageSize is honoured, total counts past the page,
    // and page 2 is a different slice than page 1.
    // GET /platform-admin/shops lists EVERY shop on the platform, ordered by
    // createdAt DESC, and the suite runs specs concurrently - every setupShop
    // anywhere signs up another shop. An offset-paged view of a table that is
    // being appended to is not stable across two requests: one insert between
    // page 1 and page 2 shifts every row down, so page 2 returns what page 1
    // just returned. Demonstrated: with a single interleaved signup, both
    // pages came back as shop id 45876.
    //
    // So the paging assertion is scoped with `q` to shops this test created
    // and named itself. No concurrent spec can match that marker, which makes
    // the window deterministic rather than merely usually-correct.
    it('paginates rather than returning every shop', async () => {
      const marker = `pgmark${runId}`;
      for (const n of [1, 2]) {
        await request(app.getHttpServer())
          .post('/auth/signup')
          .send({
            name: 'Pagination Fixture',
            email: `${marker}-${n}@test.com`,
            password: 'password123',
            shopName: `${marker} Shop ${n}`,
            subdomain: `${marker}-${n}`,
          })
          .expect(201);
      }

      const page = async (n: number) =>
        body<PaginatedPlatformShops>(
          await request(app.getHttpServer())
            .get(`/platform-admin/shops?q=${marker}&page=${n}&pageSize=1`)
            .set('Cookie', platformCookie)
            .expect(200),
        );

      const first = await page(1);
      expect(first.data).toHaveLength(1);
      expect(first.page).toBe(1);
      expect(first.pageSize).toBe(1);
      // The marker is unique to this test, so the count is exact rather than
      // "at least" - which also proves pageSize really limited the rows
      // instead of the filter happening to match one.
      expect(first.total).toBe(2);

      const second = await page(2);
      expect(second.data).toHaveLength(1);
      expect(second.data[0].id).not.toBe(first.data[0].id);

      // Past the end: an empty page, not a wrapped-around repeat of page 1.
      const third = await page(3);
      expect(third.data).toHaveLength(0);
      expect(third.total).toBe(2);
    });

    it('rejects a pageSize above the cap instead of silently honouring it', async () => {
      await request(app.getHttpServer())
        .get('/platform-admin/shops?pageSize=5000')
        .set('Cookie', platformCookie)
        .expect(400);
    });

    it('shop detail shows integration status by name only, never credential values', async () => {
      // Give the shop a WhatsApp credential to prove it stays out of this
      // response entirely, not just masked.
      await request(app.getHttpServer())
        .patch('/whatsapp-settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          phoneNumberId: '1234567890',
          accessToken: 'super-secret-token-value',
        })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get(`/platform-admin/shops/${shopId}`)
        .set('Cookie', platformCookie)
        .expect(200);
      expect(
        body<PlatformShopDetail>(res).integrations.whatsappConfigured,
      ).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain(
        'super-secret-token-value',
      );
      expect(JSON.stringify(res.body)).not.toContain('1234567890');
    });
  });

  describe('CSRF protection', () => {
    // Double-submit cookie: a state-changing platform-admin request with a
    // valid session cookie but no X-CSRF-Token header must be rejected —
    // this is what stops a same-site-but-cross-origin page (a merchant's
    // own self-signed-up *.requital.io shop) from riding a logged-in
    // platform admin's cookies. Neither case here has a side effect: the
    // CSRF middleware runs before the request ever reaches the controller.
    it('rejects a state-changing request with a valid cookie but no CSRF header', async () => {
      const res = await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/suspend`)
        .set('Cookie', platformCookie)
        .expect(403);
      expect(body<{ message: string }>(res).message).toBe('invalid csrf token');
    });

    it('rejects a state-changing request with a wrong CSRF header value', async () => {
      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/suspend`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', 'not-the-real-token')
        .expect(403);
    });

    it('accepts the request once the real CSRF header is echoed back', async () => {
      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/suspend`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', platformCsrfToken)
        .expect(201);
      // Undo, so the suspend/unsuspend describe block below starts clean.
      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/unsuspend`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', platformCsrfToken)
        .expect(201);
    });

    // The real fix behind the CSRF-cookie httpOnly change above: a brand
    // new tab (only the session cookie in its jar, no CSRF value left over
    // from a login response — the realistic "returning admin, fresh page
    // load" case, not just a same-tab-continues-a-session one) must still
    // be able to obtain a working CSRF token via GET /platform-auth/me's
    // response header, with no document.cookie read involved anywhere.
    it('GET /platform-auth/me hands back a working CSRF token via the response header, for a session with no CSRF value yet', async () => {
      const accessCookieOnly = `req-platform-at=${platformCookie.match(/req-platform-at=([^;]+)/)![1]}`;
      const meRes = await request(app.getHttpServer())
        .get('/platform-auth/me')
        .set('Cookie', accessCookieOnly)
        .expect(200);
      const freshCsrfToken = meRes.get('X-CSRF-Token');
      expect(freshCsrfToken).toBeTruthy();
      // The /me call above minted a brand new CSRF cookie value (this
      // request had none yet) — the follow-up request must carry THAT
      // cookie, not the stale one captured at login time, or the
      // double-submit comparison mismatches against its own fresh header.
      const freshCsrfCookie = extractCookies(meRes)['req-platform-csrf'];
      const cookieWithFreshCsrf = `${accessCookieOnly}; req-platform-csrf=${freshCsrfCookie}`;

      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/suspend`)
        .set('Cookie', cookieWithFreshCsrf)
        .set('X-CSRF-Token', freshCsrfToken!)
        .expect(201);
      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/unsuspend`)
        .set('Cookie', cookieWithFreshCsrf)
        .set('X-CSRF-Token', freshCsrfToken!)
        .expect(201);
    });
  });

  describe('suspend / unsuspend', () => {
    it('suspending a shop blocks merchant login and takes the storefront offline, reversibly', async () => {
      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/suspend`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', platformCsrfToken)
        .expect(201);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `platform-merchant-${runId}@test.com`,
          password: 'password123',
        })
        .expect(403);

      // An already-issued token is also rejected on its very next request,
      // not just at login — see AuthGuard's per-request suspendedAt check.
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);

      await request(app.getHttpServer()).get(`/public/${shopSlug}`).expect(404);

      await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/unsuspend`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', platformCsrfToken)
        .expect(201);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `platform-merchant-${runId}@test.com`,
          password: 'password123',
        })
        .expect(201);
    });
  });

  describe('impersonation', () => {
    it('mints a short-lived, non-refreshable token and writes the audit entry before returning', async () => {
      const res = await request(app.getHttpServer())
        .post(`/platform-admin/shops/${shopId}/impersonate`)
        .set('Cookie', platformCookie)
        .set('X-CSRF-Token', platformCsrfToken)
        .expect(201);
      const session = body<AuthResponse>(res);
      expect(session.refreshToken).toBeNull();
      expect(session.accessTokenExpiresIn).toBe(60 * 60);

      // The audit row must exist immediately — not deferred to some later
      // "end impersonation" call this test never makes.
      const rows = await db.query<RowDataPacket[]>(
        `SELECT * FROM platformauditlogentry WHERE platformAdminId = ? AND shopId = ? AND action = 'shop.impersonate' ORDER BY id DESC LIMIT 1`,
        [platformAdminId, shopId],
      );
      expect(rows.length).toBe(1);

      // Impersonation mints a real merchant session — still bearer-token-
      // shaped in the JSON body (staff auth isn't cookie-based until phase
      // 2 of the cookie migration), unrelated to the platform session's own
      // cookie/CSRF mechanism exercised above.
      const me = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(200);
      const meBody = body<MeResponse>(me);
      expect(meBody.impersonating).toBe(true);
      expect(meBody.shopId).toBe(shopId);
    });

    it('also appears in GET /platform-admin/audit-log', async () => {
      const res = await request(app.getHttpServer())
        .get(`/platform-admin/audit-log?shopId=${shopId}`)
        .set('Cookie', platformCookie)
        .expect(200);
      const entries = body<AuditLogEntry[]>(res);
      expect(entries.some((e) => e.action === 'shop.impersonate')).toBe(true);
    });
  });

  describe('platform settings', () => {
    it('reports configured/not-configured only, never a value', async () => {
      const res = await request(app.getHttpServer())
        .get('/platform-admin/settings')
        .set('Cookie', platformCookie)
        .expect(200);
      const settings = body<PlatformSettingsResponse>(res);
      expect(Array.isArray(settings.envVars)).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain(
        process.env.JWT_SECRET ?? '__unset__',
      );
      for (const entry of settings.envVars) {
        expect(typeof entry.configured).toBe('boolean');
      }
      expect(settings.webhookUrls.slider).toContain('/slider/webhook');
    });
  });

  describe('platform login', () => {
    it('rejects a wrong password without revealing whether the email exists', async () => {
      const res = await request(app.getHttpServer())
        .post('/platform-auth/login')
        .send({ email: platformEmail, password: 'wrong' })
        .expect(401);
      const res2 = await request(app.getHttpServer())
        .post('/platform-auth/login')
        .send({ email: 'no-such-platform-admin@test.com', password: 'wrong' })
        .expect(401);
      expect(body<PlatformLoginErrorBody>(res).message).toEqual(
        body<PlatformLoginErrorBody>(res2).message,
      );
    });

    it('sets httpOnly, SameSite=Strict access and CSRF cookies, with no token in the body — the CSRF value itself rides the X-CSRF-Token response header instead', async () => {
      const res = await request(app.getHttpServer())
        .post('/platform-auth/login')
        .send({ email: platformEmail, password: platformPassword })
        .expect(201);
      expect(body<PlatformLoginResponse>(res).admin.email).toBe(platformEmail);
      expect(JSON.stringify(res.body)).not.toMatch(/eyJ/); // no raw JWT anywhere in the body

      const lines = res.get('Set-Cookie') ?? [];
      const atCookie = lines.find((l) => l.startsWith('req-platform-at='));
      const csrfCookie = lines.find((l) => l.startsWith('req-platform-csrf='));
      expect(atCookie).toBeDefined();
      expect(atCookie).toMatch(/HttpOnly/);
      expect(atCookie).toMatch(/SameSite=Strict/i);
      expect(csrfCookie).toBeDefined();
      // httpOnly here too, as of a fix found rolling out the staff/customer
      // tiers (2026-08-27): a non-httpOnly CSRF cookie only ever worked in
      // local dev, where every app shares the bare `localhost` hostname —
      // in production, admin.requital.io can never read a cookie set by
      // api.requital.io via document.cookie regardless of this attribute,
      // cookies don't cross hostnames. See common/csrf.ts's own
      // CSRF_RESPONSE_HEADER comment for the real distribution channel.
      expect(csrfCookie).toMatch(/HttpOnly/);
      expect(csrfCookie).toMatch(/SameSite=Strict/i);
      expect(res.get('X-CSRF-Token')).toBeTruthy();
    });
  });

  describe('logout', () => {
    it('clears the access cookie via an expired Set-Cookie directive', async () => {
      const session = await platformLogin();

      const res = await request(app.getHttpServer())
        .post('/platform-auth/logout')
        .set('Cookie', session.cookieHeaderStr)
        .set('X-CSRF-Token', session.csrfToken)
        .expect(201);

      const lines = res.get('Set-Cookie') ?? [];
      const cleared = lines.find((l) => l.startsWith('req-platform-at='));
      expect(cleared).toBeDefined();
      expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    });

    it('is itself CSRF-protected', async () => {
      const session = await platformLogin();
      await request(app.getHttpServer())
        .post('/platform-auth/logout')
        .set('Cookie', session.cookieHeaderStr)
        .expect(403);
    });
  });
});
