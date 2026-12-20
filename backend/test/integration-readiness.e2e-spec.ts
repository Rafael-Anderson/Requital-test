/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- bodies are untyped supertest JSON */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import type { App } from 'supertest/types';
import { bootApp, makeFixtures, type W5Shop } from './helpers/w5-fixture';
import { DatabaseService } from '../src/database/database.service';
import { PlatformConfigService } from '../src/platform-config/platform-config.service';
import { replacePlatformValues } from '../src/platform-config/platform-config.store';

jest.setTimeout(300000);

// The noon platform switch as a platform setting, and what each shop and
// Platform admin are told when a piece is missing.
describe('Integration readiness and the noon platform switch', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let a: W5Shop;
  let b: W5Shop;
  let platform: { cookie: string; csrf: string };
  let savedEnv: string | undefined;
  const r = () => request(app.getHttpServer());
  const h = (s: W5Shop) => ({ Authorization: `Bearer ${s.adminToken}` });
  const platformGet = (path: string) =>
    r().get(path).set('Cookie', platform.cookie).set('X-CSRF-Token', platform.csrf);

  async function flag(shop: W5Shop, key: string, on: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [shop.shopId, key, on ? 1 : 0],
    );
  }
  const setting = (v: string | null) =>
    replacePlatformValues(new Map(v === null ? [] : [['NOON_MARKETPLACE_ENABLED', v]]));
  const noonOf = (rows: { key: string }[]) => rows.find((x) => x.key === 'noon') as Record<string, unknown>;

  beforeAll(async () => {
    savedEnv = process.env.NOON_MARKETPLACE_ENABLED;
    delete process.env.NOON_MARKETPLACE_ENABLED;
    const booted = await bootApp();
    app = booted.app;
    db = booted.db;
    f = makeFixtures(app, db);
    a = await f.setupShop('irdy-a');
    b = await f.setupShop('irdy-b');
    const email = `irdy-staff-${f.runId}@test.com`;
    await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [email, await bcrypt.hash('platform-password-123', 10), 'Readiness Staff'],
    );
    const login = await r()
      .post('/platform-auth/login')
      .send({ email, password: 'platform-password-123' })
      .expect(201);
    const jar: Record<string, string> = {};
    for (const l of login.get('Set-Cookie') ?? []) {
      const pair = l.split(';')[0];
      const i = pair.indexOf('=');
      jar[pair.slice(0, i)] = pair.slice(i + 1);
    }
    platform = {
      cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
      csrf: login.get('X-CSRF-Token') as string,
    };
  });
  afterEach(() => {
    delete process.env.NOON_MARKETPLACE_ENABLED;
    setting(null);
  });
  afterAll(async () => {
    if (savedEnv === undefined) delete process.env.NOON_MARKETPLACE_ENABLED;
    else process.env.NOON_MARKETPLACE_ENABLED = savedEnv;
    await app.get(PlatformConfigService).reload();
    await app.close();
  });

  it('platform off + flag on: the shop is told noon is not available, staff see "turned off platform-wide", and noon stays closed', async () => {
    await flag(a, 'noon_marketplace', true);
    const mine = await r().get('/integrations/readiness').set(h(a)).expect(200);
    expect(noonOf(mine.body)).toEqual({
      key: 'noon',
      name: 'noon',
      ready: false,
      missing: ['platform_switch'],
      message: "noon isn't available yet. Contact Requital support.",
    });
    const staff = await platformGet(`/platform-admin/shops/${a.shopId}/integration-readiness`).expect(200);
    expect(noonOf(staff.body).platformWarning).toBe(
      'noon is turned off platform-wide (Settings > NOON_MARKETPLACE_ENABLED).',
    );
    // The status reports the shop's own flag on its own now.
    const st = await r().get('/noon/status').set(h(a)).expect(200);
    expect(st.body).toMatchObject({ platformEnabled: false, featureEnabled: true });
    // The platform-off guard: every noon action is refused.
    const res = await r().post('/noon/sync/prices').set(h(a)).send({});
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('noon is not available yet');
  });

  it('the four combinations of the platform setting and the shop flag', async () => {
    for (const [platformOn, flagOn, missing] of [
      [false, false, ['platform_switch', 'shop_flag']],
      [false, true, ['platform_switch']],
      [true, false, ['shop_flag']],
      [true, true, []],
    ] as const) {
      setting(platformOn ? 'on' : 'off');
      await flag(a, 'noon_marketplace', flagOn);
      const body = (await r().get('/integrations/readiness').set(h(a)).expect(200)).body;
      expect(noonOf(body).missing).toEqual(missing);
      const st = (await r().get('/noon/status').set(h(a)).expect(200)).body;
      expect(st).toMatchObject({ platformEnabled: platformOn, featureEnabled: flagOn });
      const staff = (await platformGet(`/platform-admin/shops/${a.shopId}/integration-readiness`).expect(200)).body;
      expect(noonOf(staff).platformWarning === null).toBe(!(flagOn && !platformOn));
    }
  });

  it('with no platform setting the env still decides (nothing changes for anyone today)', async () => {
    await flag(a, 'noon_marketplace', true);
    process.env.NOON_MARKETPLACE_ENABLED = '1';
    let body = (await r().get('/integrations/readiness').set(h(a)).expect(200)).body;
    expect(noonOf(body).ready).toBe(true);
    // ...and a platform setting overrides it.
    setting('off');
    body = (await r().get('/integrations/readiness').set(h(a)).expect(200)).body;
    expect(noonOf(body).missing).toEqual(['platform_switch']);
  });

  it("tenant isolation: a shop sees only its own flags, never staff warnings, and cannot reach the platform route", async () => {
    await flag(a, 'noon_marketplace', true);
    await flag(b, 'noon_marketplace', false);
    setting('on');
    const bBody = (await r().get('/integrations/readiness').set(h(b)).expect(200)).body;
    expect(noonOf(bBody).missing).toEqual(['shop_flag']);
    expect(JSON.stringify(bBody)).not.toContain('platformWarning');
    expect(JSON.stringify(bBody)).not.toContain('NOON_MARKETPLACE_ENABLED');
    await r().get(`/platform-admin/shops/${a.shopId}/integration-readiness`).set(h(b)).expect(404);
    await platformGet('/platform-admin/shops/999999999/integration-readiness').expect(404);
  });
});
