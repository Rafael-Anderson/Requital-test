/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- bodies are untyped supertest JSON */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';
import { DatabaseService } from '../src/database/database.service';
import { DeliverooChannelProvider } from '../src/channels/providers/deliveroo/deliveroo-channel.provider';

jest.setTimeout(300000);

// Throw-away test values. NOTHING here is a real credential or a real id.
const SANDBOX_CLIENT_ID = 'fake-brand-sandbox-client-id';
const SANDBOX_CLIENT_SECRET = 'fake-brand-sandbox-client-secret-0707';
const ACCESS_TOKEN = 'tok-brand-fake-0808';
const ENV_KEYS = [
  'DELIVEROO_ENVIRONMENT',
  'DELIVEROO_SANDBOX_CLIENT_ID',
  'DELIVEROO_SANDBOX_CLIENT_SECRET',
] as const;

// Integrations > Deliveroo "Get brand ID": GET /deliveroo/site-brand calls
// Deliveroo's Get Site Brand ID (GET /site/v1/restaurant_locations/{site_id}) in
// the shop's own environment. Every Deliveroo call goes to a fake.
describe('Deliveroo Get Site Brand ID lookup', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let provider: DeliverooChannelProvider;
  let a: W5Shop;
  let b: W5Shop;
  const saved: Record<string, string | undefined> = {};
  const r = () => request(app.getHttpServer());
  const h = (s: W5Shop) => ({ Authorization: `Bearer ${s.adminToken}` });

  const calls: string[] = [];
  let tokenStatus = 200;
  let siteStatus = 200;
  let siteBody: unknown = { id: '101', brand_id: ['brand-fake-1'] };
  const fakeFetch = (input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push(url);
    if (url.includes('/oauth2/token')) {
      return Promise.resolve(
        new Response(
          JSON.stringify(
            tokenStatus === 200
              ? { access_token: ACCESS_TOKEN, expires_in: 300 }
              : { error: 'invalid_client' },
          ),
          { status: tokenStatus },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(siteBody), { status: siteStatus }),
    );
  };

  async function flag(shop: W5Shop, key: string, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [shop.shopId, key, on ? 1 : 0],
    );
  }

  beforeAll(async () => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    delete process.env.DELIVEROO_ENVIRONMENT;
    process.env.DELIVEROO_SANDBOX_CLIENT_ID = SANDBOX_CLIENT_ID;
    process.env.DELIVEROO_SANDBOX_CLIENT_SECRET = SANDBOX_CLIENT_SECRET;
    const booted = await bootApp();
    app = booted.app;
    db = booted.db;
    const f = makeFixtures(app, db);
    provider = app.get(DeliverooChannelProvider);
    provider.api.fetchImpl = fakeFetch;
    a = await f.setupShop('dbr-a');
    b = await f.setupShop('dbr-b');
    await flag(a, 'marketplace_channels', true);
    await flag(a, 'deliveroo_sandbox', true);
    await flag(b, 'marketplace_channels', true);
    await flag(b, 'deliveroo_sandbox', false);
  });
  beforeEach(() => {
    calls.length = 0;
    tokenStatus = 200;
    siteStatus = 200;
    siteBody = { id: '101', brand_id: ['brand-fake-1'] };
    provider.api.invalidate(
      { clientId: SANDBOX_CLIENT_ID, clientSecret: SANDBOX_CLIENT_SECRET },
      'sandbox',
    );
  });
  afterAll(async () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await app.close();
  });

  it('returns the brand id from the sandbox Get Site Brand ID endpoint', async () => {
    const res = await r()
      .get('/deliveroo/site-brand?siteId=101')
      .set(h(a))
      .expect(200);
    expect(res.body).toEqual({
      siteId: '101',
      brandId: 'brand-fake-1',
      environment: 'sandbox',
    });
    expect(calls).toContain(
      'https://api-sandbox.developers.deliveroo.com/site/v1/restaurant_locations/101',
    );
    expect(JSON.stringify(res.body)).not.toContain(ACCESS_TOKEN);
  });

  it('a site Deliveroo does not know is a 404 with a clear message', async () => {
    siteStatus = 404;
    siteBody = { error: { code: 'not_found' } };
    const res = await r()
      .get('/deliveroo/site-brand?siteId=999')
      .set(h(a))
      .expect(404);
    expect(res.body.code).toBe('site_not_found');
    expect(res.body.message).toBe(
      'Deliveroo could not find a site with id 999. Check the location id in the Deliveroo Developer Portal.',
    );
  });

  it('refused credentials are a 502 that names no secret', async () => {
    tokenStatus = 401;
    const res = await r()
      .get('/deliveroo/site-brand?siteId=101')
      .set(h(a))
      .expect(502);
    expect(res.body.code).toBe('auth_failed');
    expect(res.body.message).toBe(
      "Deliveroo did not accept Requital's credentials. Contact Requital support.",
    );
    expect(JSON.stringify(res.body)).not.toContain(SANDBOX_CLIENT_SECRET);
    // A 401 from the site endpoint itself (after one token refresh) too.
    tokenStatus = 200;
    siteStatus = 401;
    siteBody = { error: { code: 'unauthorized' } };
    const again = await r()
      .get('/deliveroo/site-brand?siteId=101')
      .set(h(a))
      .expect(502);
    expect(again.body.code).toBe('auth_failed');
  });

  it('an invalid site id is a 400 and calls nothing', async () => {
    await r()
      .get('/deliveroo/site-brand?siteId=../brands')
      .set(h(a))
      .expect(400);
    expect(calls).toHaveLength(0);
  });

  it("tenant isolation: a shop not in sandbox mode can't use the sandbox, a shop without the flag gets 404, staff without admin gets 403", async () => {
    const res = await r()
      .get('/deliveroo/site-brand?siteId=101')
      .set(h(b))
      .expect(409);
    expect(res.body.code).toBe('not_live');
    await flag(b, 'marketplace_channels', false);
    await r().get('/deliveroo/site-brand?siteId=101').set(h(b)).expect(404);
    await flag(b, 'marketplace_channels', true);
    expect(calls).toHaveLength(0);
    await r().get('/deliveroo/site-brand?siteId=101').expect(401);
  });

  it('no platform credentials is a 409 and calls nothing', async () => {
    delete process.env.DELIVEROO_SANDBOX_CLIENT_SECRET;
    try {
      const res = await r()
        .get('/deliveroo/site-brand?siteId=101')
        .set(h(a))
        .expect(409);
      expect(res.body.code).toBe('not_configured');
      expect(calls).toHaveLength(0);
    } finally {
      process.env.DELIVEROO_SANDBOX_CLIENT_SECRET = SANDBOX_CLIENT_SECRET;
    }
  });
});
