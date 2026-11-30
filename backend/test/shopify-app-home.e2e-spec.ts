import 'dotenv/config';
import { createHmac } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { ShopifyHttp, type FetchLike } from '../src/shopify/shopify-http';
import { verifySignupEmail } from './helpers/verify-signup-email';

jest.setTimeout(180000);

// The embedded Shopify App Home and the link-code flow (App Store install path),
// against the real AppModule and DB. Every Shopify call goes to the fake below;
// ID tokens are minted here and signed like Shopify signs them.
const SECRET = 'app-home-test-secret';
const API_KEY = 'app-home-test-client-id';

class Fake {
  calls: { url: string; body: Record<string, string> }[] = [];
  exchangeStatus = 200;
  scope = 'write_orders,write_merchant_managed_fulfillment_orders';
  seq = 0;
  fetch: FetchLike = (url, init) => {
    const body =
      init.body && !init.body.trim().startsWith('{')
        ? Object.fromEntries(new URLSearchParams(init.body))
        : {};
    this.calls.push({ url, body });
    const res = (status: number, j: unknown) =>
      Promise.resolve({
        status,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify(j)),
      });
    if (url.endsWith('/admin/oauth/access_token')) {
      if (this.exchangeStatus !== 200)
        return res(this.exchangeStatus, { error: 'invalid_subject_token' });
      this.seq += 1;
      return res(200, {
        access_token: `shpat_${this.seq}`,
        scope: this.scope,
        expires_in: 3600,
        refresh_token: `shprt_${this.seq}`,
        refresh_token_expires_in: 7776000,
      });
    }
    const q = init.body
      ? String((JSON.parse(init.body) as { query?: string }).query ?? '')
      : '';
    if (q.includes('shop { name }'))
      return res(200, { data: { shop: { name: 'Fake Store' } } });
    if (q.includes('webhookSubscriptionCreate'))
      return res(200, {
        data: {
          webhookSubscriptionCreate: {
            webhookSubscription: { id: 'w' },
            userErrors: [],
          },
        },
      });
    return res(200, { data: {} });
  };
  exchanges() {
    return this.calls.filter((c) =>
      c.url.endsWith('/admin/oauth/access_token'),
    );
  }
}

function token(
  domain: string,
  over: Record<string, unknown> = {},
  secret = SECRET,
) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString('base64url');
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64({
    iss: `https://${domain}/admin`,
    dest: `https://${domain}`,
    aud: API_KEY,
    sub: '7',
    exp: now + 60,
    nbf: now - 1,
    iat: now - 1,
    jti: String(Math.random()),
    sid: 's',
    ...over,
  });
  return `Bearer ${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}

describe('Shopify App Home (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const fake = new Fake();
  const runId = Date.now();
  const saved: Record<string, string | undefined> = {};
  interface Shop {
    slug: string;
    shopId: number;
    token: string;
    domain: string;
  }
  let S: Shop;
  let T: Shop;
  const server = () => app.getHttpServer();
  const auth = (s: Shop) => ({ Authorization: `Bearer ${s.token}` });

  beforeAll(async () => {
    for (const k of [
      'SHOPIFY_API_KEY',
      'SHOPIFY_API_SECRET',
      'SHOPIFY_APP_URL',
      'SHOPIFY_SCOPES',
      'SHOPIFY_APP_HANDLE',
      'SHOPIFY_APP_STORE_URL',
    ])
      saved[k] = process.env[k];
    process.env.SHOPIFY_API_KEY = API_KEY;
    process.env.SHOPIFY_API_SECRET = SECRET;
    process.env.SHOPIFY_APP_URL = 'https://api.example.test';
    process.env.SHOPIFY_APP_HANDLE = 'requital';
    process.env.SHOPIFY_APP_STORE_URL = 'https://apps.shopify.com/requital';
    delete process.env.SHOPIFY_SCOPES;
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    app.get(ShopifyHttp).useFetch(fake.fetch);
    S = await setupShop('aphs');
    T = await setupShop('apht');
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
  });

  async function setupShop(prefix: string): Promise<Shop> {
    const slug = `${prefix}-${runId}`;
    const signup = await request(server())
      .post('/auth/signup')
      .send({
        name: 'Home Admin',
        email: `${slug}@test.com`,
        password: 'password123',
        shopName: `${slug} Shop`,
        subdomain: slug,
      })
      .expect(201);
    await verifySignupEmail(
      server(),
      (signup.body as { devVerificationLink?: string }).devVerificationLink,
    );
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE subdomain = ?`,
      [slug],
    );
    const shopId = rows[0].id as number;
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'shopify_integration', 1)`,
      [shopId],
    );
    return {
      slug,
      shopId,
      token: (signup.body as { accessToken: string }).accessToken,
      domain: `${slug}.myshopify.com`,
    };
  }

  async function code(s: Shop): Promise<string> {
    const r = await request(server())
      .post('/shopify/link-code')
      .set(auth(s))
      .send({})
      .expect(201);
    return (r.body as { code: string }).code;
  }
  // Every successful link starts a 60-day backfill; this spec does not test it,
  // and e2e specs share one DB, so park it at once.
  const parkBackfills = () =>
    db.execute(
      `UPDATE shopifystore SET backfillStatus = 'done' WHERE shopId IN (?, ?) AND backfillStatus = 'running'`,
      [S.shopId, T.shopId],
    );
  const unused = async (s: Shop) =>
    Number(
      (
        await db.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NULL`,
          [s.shopId],
        )
      )[0].n,
    );

  // ---------------------------------------------------------------- the page
  it('serves the App Home with App Bridge first, the client id, and per-store frame-ancestors', async () => {
    const r = await request(server())
      .get('/shopify/app')
      .query({ shop: S.domain, host: 'abc', embedded: '1' })
      .expect(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.headers['x-frame-options']).toBeUndefined();
    expect(r.headers['content-security-policy']).toContain(
      `frame-ancestors https://${S.domain} https://admin.shopify.com`,
    );
    expect(r.headers['content-security-policy']).toContain(
      "script-src 'self' https://cdn.shopify.com",
    );
    expect(r.headers['cache-control']).toBe('no-store');
    const html = r.text;
    const firstScript = html.indexOf('<script');
    expect(html.slice(firstScript, firstScript + 80)).toContain(
      'https://cdn.shopify.com/shopifycloud/app-bridge.js',
    );
    expect(html).toContain(
      `<meta name="shopify-api-key" content="${API_KEY}" />`,
    );
    // No inline script: every <script> has a src.
    expect(html.match(/<script(?![^>]*\ssrc=)[^>]*>/g)).toBeNull();
    expect(html).not.toMatch(/myshopify\.com/);
  });

  it('a request without a valid store may not be framed at all', async () => {
    for (const shop of [
      undefined,
      'evil.com',
      'x.myshopify.com.evil.com',
      'https://a.myshopify.com',
    ]) {
      const r = await request(server())
        .get('/shopify/app')
        .query(shop ? { shop } : {})
        .expect(200);
      expect(r.headers['content-security-policy']).toContain(
        "frame-ancestors 'none'",
      );
    }
  });

  it('serves the page script', async () => {
    const r = await request(server()).get('/shopify/app/app.js').expect(200);
    expect(r.headers['content-type']).toMatch(/javascript/);
    expect(r.text).toContain('shopify.idToken()');
    expect(r.text).not.toContain('innerHTML');
    // The recent-orders list is fetched with the session token and built with
    // textContent only.
    expect(r.text).toContain("call('/shopify/app/orders')");
    expect(r.text).toContain('Open in Requital');
    const page = await request(server()).get('/shopify/app?shop=x.myshopify.com').expect(200);
    expect(page.text).toContain('id="orders-table"');
    expect(page.text).toContain('Recent orders from this store');
  });

  // ---------------------------------------------------------------- session tokens
  it('refuses a missing, forged, expired, foreign or non-Shopify ID token with 401 and the App Bridge retry header', async () => {
    const bad = [
      undefined,
      'Bearer not-a-jwt',
      token(S.domain, {}, 'some-other-secret'),
      token(S.domain, { exp: Math.floor(Date.now() / 1000) - 60 }),
      token(S.domain, { aud: 'another-app' }),
      token(S.domain, { iss: `https://${T.domain}/admin` }),
      token('evil.com'),
    ];
    for (const h of bad) {
      const req = request(server()).get('/shopify/app/state');
      const r = await (h ? req.set('Authorization', h) : req).expect(401);
      expect(r.headers['x-shopify-retry-invalid-session-request']).toBe('1');
    }
    expect(fake.calls.length).toBe(0);
  });

  it('an unlinked store sees how to link and nothing about any Requital shop', async () => {
    const r = await request(server())
      .get('/shopify/app/state')
      .set('Authorization', token(`fresh-${runId}.myshopify.com`))
      .expect(200);
    const body = r.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      'dashboardUrl',
      'linked',
      'loginUrl',
      'signupUrl',
    ]);
    expect(body.linked).toBe(false);
    expect(String(body.dashboardUrl)).toMatch(
      /\/integrations\/sales-channels$/,
    );
    expect(String(body.loginUrl)).toMatch(/\/login$/);
    expect(String(body.signupUrl)).toMatch(/\/signup$/);
    expect(fake.calls.length).toBe(0);
  });

  // ---------------------------------------------------------------- link failures
  it('a malformed, unknown or expired code is refused with one generic message and no Shopify call', async () => {
    for (const c of ['', 'abc', 'IIIII-OOOOO', '0'.repeat(10), 'ABCDE-FGHJK']) {
      const r = await request(server())
        .post('/shopify/app/link')
        .set('Authorization', token(S.domain))
        .send({ code: c })
        .expect(400);
      expect(String((r.body as { message: string }).message)).toMatch(
        /not valid or has expired/,
      );
    }
    const c = await code(S);
    await db.execute(
      `UPDATE shopifylinkcode SET expiresAt = ? WHERE shopId = ?`,
      [new Date(Date.now() - 1000), S.shopId],
    );
    await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(S.domain))
      .send({ code: c })
      .expect(400);
    expect(fake.calls.length).toBe(0);
  });

  it('a code whose creator is no longer an admin, or whose shop lost the flag, links nothing', async () => {
    const c = await code(S);
    await db.execute(
      `UPDATE user SET role = 'viewer' WHERE shopId = ? AND role = 'admin'`,
      [S.shopId],
    );
    await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(S.domain))
      .send({ code: c })
      .expect(403);
    await db.execute(`UPDATE user SET role = 'admin' WHERE shopId = ?`, [
      S.shopId,
    ]);
    const c2 = await code(S);
    await db.execute(
      `UPDATE shopfeatureoverride SET enabled = 0 WHERE shopId = ? AND featureKey = 'shopify_integration'`,
      [S.shopId],
    );
    await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(S.domain))
      .send({ code: c2 })
      .expect(403);
    await db.execute(
      `UPDATE shopfeatureoverride SET enabled = 1 WHERE shopId = ? AND featureKey = 'shopify_integration'`,
      [S.shopId],
    );
    expect(fake.calls.length).toBe(0);
    expect(await unused(S)).toBe(1);
  });

  it('Shopify refusing the ID token (400) is a 401 retry, and missing scopes a 400; neither burns the code', async () => {
    const c = await code(S);
    fake.exchangeStatus = 400;
    const r = await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(S.domain))
      .send({ code: c })
      .expect(401);
    expect(r.headers['x-shopify-retry-invalid-session-request']).toBe('1');
    fake.exchangeStatus = 200;
    fake.scope = 'write_orders';
    await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(S.domain))
      .send({ code: c })
      .expect(400);
    fake.scope = 'write_orders,write_merchant_managed_fulfillment_orders';
    expect(await unused(S)).toBe(1);
    const conn = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`,
      [S.shopId],
    );
    expect(Number(conn[0].n)).toBe(0);
  });

  // ---------------------------------------------------------------- link success / races
  it('one code used by two stores at once links exactly one of them', async () => {
    const c = await code(S);
    const d1 = `race1-${runId}.myshopify.com`;
    const d2 = `race2-${runId}.myshopify.com`;
    const [r1, r2] = await Promise.all([
      request(server())
        .post('/shopify/app/link')
        .set('Authorization', token(d1))
        .send({ code: c }),
      request(server())
        .post('/shopify/app/link')
        .set('Authorization', token(d2))
        .send({ code: c }),
    ]);
    await parkBackfills();
    expect([r1.status, r2.status].sort()).toEqual([200, 400]);
    const conn = await db.query<RowDataPacket[]>(
      `SELECT externalLocationId FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`,
      [S.shopId],
    );
    expect(conn).toHaveLength(1);
    const winner = r1.status === 200 ? d1 : d2;
    expect(conn[0].externalLocationId).toBe(winner);
    const used = await db.query<RowDataPacket[]>(
      `SELECT usedByDomain FROM shopifylinkcode WHERE shopId = ? AND usedAt IS NOT NULL`,
      [S.shopId],
    );
    expect(used.map((x) => String(x.usedByDomain))).toEqual([winner]);
  });

  it('the Requital status offers the App Store listing and the app inside the linked store admin', async () => {
    const st = await request(server())
      .get('/shopify/status')
      .set(auth(S))
      .expect(200);
    const body = st.body as {
      install: { appStoreUrl: string; adminAppUrl: string };
      store: { shopDomain: string };
    };
    expect(body.install.appStoreUrl).toBe('https://apps.shopify.com/requital');
    const handle = body.store.shopDomain.replace('.myshopify.com', '');
    expect(body.install.adminAppUrl).toBe(
      `https://admin.shopify.com/store/${handle}/apps/requital`,
    );
  });

  it('after uninstall the store is unlinked; another shop can then link it with its own code', async () => {
    const conn = await db.query<RowDataPacket[]>(
      `SELECT externalLocationId FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`,
      [S.shopId],
    );
    const domain = String(conn[0].externalLocationId);
    const raw = JSON.stringify({ id: 1, domain });
    await request(server())
      .post('/shopify/webhooks')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'app/uninstalled')
      .set('X-Shopify-Shop-Domain', domain)
      .set('X-Shopify-Webhook-Id', `un-${runId}`)
      .set(
        'X-Shopify-Hmac-Sha256',
        createHmac('sha256', SECRET).update(raw).digest('base64'),
      )
      .send(raw)
      .expect(200);
    for (let i = 0; i < 100; i++) {
      const r = await db.query<RowDataPacket[]>(
        `SELECT routingKey FROM channelconnection WHERE shopId = ? AND provider = 'shopify'`,
        [S.shopId],
      );
      if (r[0].routingKey === null) break;
      await new Promise((x) => setTimeout(x, 50));
    }
    const st = await request(server())
      .get('/shopify/app/state')
      .set('Authorization', token(domain))
      .expect(200);
    expect((st.body as { linked: boolean }).linked).toBe(false);
    const c = await code(T);
    const linked = await request(server())
      .post('/shopify/app/link')
      .set('Authorization', token(domain))
      .send({ code: c })
      .expect(200);
    await parkBackfills();
    expect((linked.body as { requitalShopName: string }).requitalShopName).toBe(
      `${T.slug} Shop`,
    );
  });
});
