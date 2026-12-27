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
import { totpCode } from '../src/two-factor/totp';
import { encrypt } from '../src/common/crypto';
import { PlatformConfigService } from '../src/platform-config/platform-config.service';
import {
  platformEnv,
  platformEnvSource,
} from '../src/platform-config/platform-config.store';
import { JobsService } from '../src/jobs/jobs.service';
import { JobsWorkerService } from '../src/jobs/jobs.worker.service';
import { MERCHANT_ALERT_EMAIL_SUBJECT } from '../src/jobs/handlers/send-merchant-whatsapp-alert.handler';

// Platform admin > Settings > Environment variables: platform keys stored
// encrypted, never returned or logged, changed only by a platform admin with a
// fresh two-factor code, audited by fingerprint. Plus the merchant alert email
// fallback when the platform WhatsApp account is not set up.

const PW = 'platform-password-123';
const body = <T>(r: Response) => r.body as T;

function cookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of res.get('Set-Cookie') ?? []) {
    const pair = line.split(';')[0];
    const i = pair.indexOf('=');
    out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

interface KeyStatus {
  name: string;
  editable: boolean;
  source: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

describe('Platform settings keys (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let config: PlatformConfigService;
  const runId = Date.now();
  let logged = '';
  let stdoutSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;
  // Values used below; none may ever appear in a response or a log line.
  const SECRET_A = `tabbysecretAAA${runId}`;
  const SECRET_B = `tabbysecretBBB${runId}`;
  const ENV_VALUE = `tabbyfromenv${runId}`;
  const KEY = 'TABBY_WEBHOOK_SECRET';
  const savedEnv = process.env[KEY];
  const savedWa = {
    id: process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID,
    token: process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN,
  };

  beforeAll(async () => {
    const m: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = m.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    db = app.get(DatabaseService);
    config = app.get(PlatformConfigService);
    // Start from no platform value for the keys this spec uses.
    await db.execute(`DELETE FROM platformsetting WHERE name IN (?, ?)`, [KEY, 'SLIDER_WEBHOOK_TOKEN']);
    await config.reload();
    stdoutSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((c: string | Uint8Array) => {
        logged += String(c);
        return true;
      });
    logSpy = jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      logged += a.map(String).join(' ') + '\n';
    });
  });

  afterAll(async () => {
    await db.execute(`DELETE FROM platformsetting WHERE name IN (?, ?)`, [KEY, 'SLIDER_WEBHOOK_TOKEN']);
    await config.reload();
    stdoutSpy.mockRestore();
    logSpy.mockRestore();
    if (savedEnv === undefined) delete process.env[KEY];
    else process.env[KEY] = savedEnv;
    if (savedWa.id !== undefined) process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID = savedWa.id;
    if (savedWa.token !== undefined) process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN = savedWa.token;
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function newAdmin(prefix: string) {
    const email = `${prefix}-${runId}@test.com`;
    const r = await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [email, await bcrypt.hash(PW, 10), `${prefix} admin`],
    );
    return { email, id: r.insertId };
  }

  async function session(email: string, code?: string) {
    const res = await http().post('/platform-auth/login').send({ email, password: PW }).expect(201);
    const pending = res.body as { mfaRequired?: boolean; mfaToken?: string };
    const final = pending.mfaRequired
      ? await http().post('/platform-auth/login/mfa').send({ mfaToken: pending.mfaToken, code }).expect(201)
      : res;
    const c = cookies(final);
    return {
      cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; '),
      csrf: final.get('X-CSRF-Token') as string,
    };
  }
  type S = { cookie: string; csrf: string };
  const call = (s: S, method: 'get' | 'put' | 'delete' | 'post', path: string) => {
    const r = http()[method](path).set('Cookie', s.cookie);
    return method === 'get' ? r : r.set('X-CSRF-Token', s.csrf);
  };

  async function enrolledAdmin(prefix: string) {
    const a = await newAdmin(prefix);
    const s = await session(a.email);
    const start = await call(s, 'post', '/platform-auth/2fa/enroll/start').send({ currentPassword: PW }).expect(201);
    const { secret } = body<{ secret: string }>(start);
    const confirm = await call(s, 'post', '/platform-auth/2fa/enroll/confirm')
      .send({ code: totpCode(secret, Date.now()) })
      .expect(201);
    const { recoveryCodes } = body<{ recoveryCodes: string[] }>(confirm);
    return { ...a, s, recoveryCodes };
  }

  const list = async (s: S) =>
    body<{ keys: KeyStatus[]; merchantWhatsAppAlertsConfigured: boolean }>(
      await call(s, 'get', '/platform-admin/settings/keys').expect(200),
    );

  it('has switches for every shop: off by default, audited, and only for platform admins', async () => {
    const name = 'arabic_texts_approved';
    const [was] = await db.query<RowDataPacket[]>(`SELECT enabled FROM platformswitch WHERE name = ?`, [name]);
    await db.execute(`DELETE FROM platformswitch WHERE name = ?`, [name]);
    const admin = await newAdmin('switches');
    const s = await session(admin.email);
    const now = async () =>
      body<{ name: string; enabled: boolean; updatedBy: string | null }[]>(
        await call(s, 'get', '/platform-admin/switches').expect(200),
      ).find((i) => i.name === name)!;
    try {
      expect(await now()).toMatchObject({ enabled: false, updatedBy: null });
      await call(s, 'put', `/platform-admin/switches/${name}`).send({ enabled: true }).expect(200);
      expect(await now()).toMatchObject({ enabled: true, updatedBy: 'switches admin' });
      await call(s, 'put', '/platform-admin/switches/nothing').send({ enabled: true }).expect(404);
      const [entry] = await db.query<RowDataPacket[]>(
        `SELECT metadata FROM platformauditlogentry WHERE platformAdminId = ? AND action = 'platform_switch.set'`,
        [admin.id],
      );
      expect(entry.metadata).toEqual({ name, enabled: true });
      await http().get('/platform-admin/switches').expect(404);
    } finally {
      await db.execute(`UPDATE platformswitch SET enabled = ? WHERE name = ?`, [Boolean(was?.enabled), name]);
    }
  });

  it('is platform-admin only: a merchant session and no session both get 404', async () => {
    const slug = `pk${runId}`;
    const signup = await http()
      .post('/auth/signup')
      .send({ name: 'Shop Admin', email: `${slug}@test.com`, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    const c = cookies(signup);
    const staffCookie = Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ');
    await http().get('/platform-admin/settings/keys').set('Cookie', staffCookie).expect(404);
    await http()
      .get('/platform-admin/settings/keys')
      .set('Authorization', `Bearer ${(signup.body as { accessToken: string }).accessToken}`)
      .expect(404);
    await http().get('/platform-admin/settings/keys').expect(404);
    // A write with no platform session is refused before the handler (CSRF).
    await http().put(`/platform-admin/settings/keys/${KEY}`).send({ value: SECRET_A, code: '000000' }).expect(403);
  });

  it('save and clear need a fresh two-factor code; an admin without 2FA cannot change keys', async () => {
    const plain = await newAdmin('pk-no2fa');
    const s = await session(plain.email);
    const r = await call(s, 'put', `/platform-admin/settings/keys/${KEY}`).send({ value: SECRET_A, code: '123456' }).expect(403);
    expect(JSON.stringify(r.body)).toMatch(/two-factor/);

    const a = await enrolledAdmin('pk-2fa');
    const wrong = await call(a.s, 'put', `/platform-admin/settings/keys/${KEY}`).send({ value: SECRET_A, code: '000000' }).expect(400);
    expect(body<{ fieldErrors: { code: string } }>(wrong).fieldErrors.code).toMatch(/not right/);
    // Without the CSRF header the request never reaches the handler.
    await http()
      .put(`/platform-admin/settings/keys/${KEY}`)
      .set('Cookie', a.s.cookie)
      .send({ value: SECRET_A, code: a.recoveryCodes[0] })
      .expect(403);
    const none = await db.query<RowDataPacket[]>(`SELECT name FROM platformsetting WHERE name = ?`, [KEY]);
    expect(none).toHaveLength(0);
  });

  it('server-only keys are not editable and unknown keys are 404', async () => {
    const a = await enrolledAdmin('pk-serveronly');
    for (const name of ['CREDENTIAL_ENCRYPTION_KEY', 'PLATFORM_JWT_SECRET', 'DATABASE_URL', 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY']) {
      await call(a.s, 'put', `/platform-admin/settings/keys/${name}`).send({ value: 'whatever', code: a.recoveryCodes[0] }).expect(403);
      await call(a.s, 'delete', `/platform-admin/settings/keys/${name}`).send({ code: a.recoveryCodes[0] }).expect(403);
    }
    await call(a.s, 'put', `/platform-admin/settings/keys/NOT_A_KEY`).send({ value: 'x', code: a.recoveryCodes[0] }).expect(404);
    const st = await list(a.s);
    const server = st.keys.find((k) => k.name === 'CREDENTIAL_ENCRYPTION_KEY')!;
    expect(server.editable).toBe(false);
  });

  it('validation errors come back per field and nothing is saved', async () => {
    const a = await enrolledAdmin('pk-validate');
    const cases: [string, string, RegExp][] = [
      ['PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '12ab34', /digits/],
      ['STRIPE_SECRET_KEY', 'pk_live_123', /sk_live_/],
      [KEY, 'https://api.requital.io/payments/webhook/nomod', /URL/],
    ];
    for (const [name, value, msg] of cases) {
      const r = await call(a.s, 'put', `/platform-admin/settings/keys/${name}`).send({ value, code: a.recoveryCodes[0] }).expect(400);
      const b = body<{ message: string; fieldErrors: { value: string } }>(r);
      expect(b.fieldErrors.value).toMatch(msg);
    }
    const rows = await db.query<RowDataPacket[]>(
      `SELECT name FROM platformsetting WHERE name IN ('PLATFORM_WHATSAPP_PHONE_NUMBER_ID','STRIPE_SECRET_KEY')`,
    );
    expect(rows).toHaveLength(0);
  });

  it("refuses one Stripe key for both Requital's own billing and the shops' payments", async () => {
    const a = await enrolledAdmin('pk-two-stripes');
    const before = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'sk_test_sharedByMistake1234567890';
    try {
      const r = await call(a.s, 'put', '/platform-admin/settings/keys/BILLING_STRIPE_SECRET_KEY')
        .send({ value: process.env.STRIPE_SECRET_KEY, code: a.recoveryCodes[0] })
        .expect(400);
      expect(body<{ message: string }>(r).message).toContain('separate Stripe keys');
    } finally {
      if (before === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = before;
    }
  });

  it('save, replace and clear: precedence, immediate cache invalidation, audit by fingerprint, no value anywhere', async () => {
    process.env[KEY] = ENV_VALUE;
    const a = await enrolledAdmin('pk-flow');
    logged = '';

    expect(platformEnvSource(KEY)).toBe('env');
    expect(platformEnv(KEY)).toBe(ENV_VALUE);

    // Save: the platform value wins at once (no wait for the 60s refresh).
    const save = await call(a.s, 'put', `/platform-admin/settings/keys/${KEY}`)
      .send({ value: `  ${SECRET_A}⁩`, code: a.recoveryCodes[0] })
      .expect(200);
    expect(platformEnv(KEY)).toBe(SECRET_A);
    let st = (await list(a.s)).keys.find((k) => k.name === KEY)!;
    expect(st.source).toBe('platform');
    expect(st.updatedBy).toBe('pk-flow admin');
    expect(st.updatedAt).not.toBeNull();

    // Stored encrypted, never in clear.
    const row = await db.query<RowDataPacket[]>(`SELECT valueEnc FROM platformsetting WHERE name = ?`, [KEY]);
    expect(String(row[0].valueEnc)).not.toContain(SECRET_A);

    // A recovery code is single use: the same code cannot step up again.
    await call(a.s, 'put', `/platform-admin/settings/keys/${KEY}`).send({ value: SECRET_B, code: a.recoveryCodes[0] }).expect(400);
    const replace = await call(a.s, 'put', `/platform-admin/settings/keys/${KEY}`)
      .send({ value: SECRET_B, code: a.recoveryCodes[1] })
      .expect(200);
    expect(platformEnv(KEY)).toBe(SECRET_B);

    // Clear: back to the server .env value straight away.
    const clear = await call(a.s, 'delete', `/platform-admin/settings/keys/${KEY}`).send({ code: a.recoveryCodes[2] }).expect(200);
    expect(platformEnv(KEY)).toBe(ENV_VALUE);
    st = (await list(a.s)).keys.find((k) => k.name === KEY)!;
    expect(st.source).toBe('env');
    await call(a.s, 'delete', `/platform-admin/settings/keys/${KEY}`).send({ code: a.recoveryCodes[3] }).expect(409);

    // Audit: key, action, who, fingerprints only.
    const audit = await db.query<RowDataPacket[]>(
      `SELECT action, metadata FROM platformauditlogentry WHERE platformAdminId = ? AND action LIKE 'platform.setting_%' ORDER BY id`,
      [a.id],
    );
    expect(audit.map((r) => String(r.action))).toEqual([
      'platform.setting_replaced',
      'platform.setting_replaced',
      'platform.setting_cleared',
    ]);
    const meta = audit.map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata) as Record<string, unknown>);
    expect(meta[0].key).toBe(KEY);
    expect(meta[0].oldFingerprint).toBeNull();
    expect(String(meta[0].newFingerprint)).toMatch(/^[0-9a-f]{8}$/);
    expect(Object.keys(meta[0]).sort()).toEqual(['key', 'newFingerprint', 'oldFingerprint']);
    expect(meta[1].oldFingerprint).toBe(meta[0].newFingerprint);
    expect(meta[1].newFingerprint).not.toBe(meta[0].newFingerprint);
    expect(meta[2]).toEqual({ key: KEY, oldFingerprint: meta[1].newFingerprint, newFingerprint: null });

    // Never in a response, a list, the audit log or a log line.
    const everything = [
      JSON.stringify(save.body),
      JSON.stringify(replace.body),
      JSON.stringify(clear.body),
      JSON.stringify(await list(a.s)),
      JSON.stringify(meta),
      logged,
    ].join('\n');
    for (const v of [SECRET_A, SECRET_B, ENV_VALUE]) expect(everything).not.toContain(v);
  });

  it('another process picks up a change on its next refresh', async () => {
    // Simulate a change written by another process: only the row changes here.
    await db.execute(
      `INSERT INTO platformsetting (name, valueEnc, updatedAt, updatedBy) VALUES (?, ?, ?, NULL)
       ON DUPLICATE KEY UPDATE valueEnc = VALUES(valueEnc), updatedAt = VALUES(updatedAt)`,
      ['SLIDER_WEBHOOK_TOKEN', encrypt(`other-process-${runId}`), new Date()],
    );
    expect(platformEnv('SLIDER_WEBHOOK_TOKEN')).not.toBe(`other-process-${runId}`);
    await config.reload(); // what the 60s @Interval tick runs
    expect(platformEnv('SLIDER_WEBHOOK_TOKEN')).toBe(`other-process-${runId}`);
    await db.execute(`DELETE FROM platformsetting WHERE name = 'SLIDER_WEBHOOK_TOKEN'`);
    await config.reload();
    expect(platformEnv('SLIDER_WEBHOOK_TOKEN')).not.toBe(`other-process-${runId}`);
  });

  it('Test connection never calls out under test and never returns a value; keys without a test say so', async () => {
    const a = await enrolledAdmin('pk-test');
    const wa = await call(a.s, 'post', '/platform-admin/settings/keys/PLATFORM_WHATSAPP_ACCESS_TOKEN/test').expect(201);
    expect(body<{ ok: boolean }>(wa).ok).toBe(false);
    const none = await call(a.s, 'post', '/platform-admin/settings/keys/SHOPIFY_API_SECRET/test').expect(201);
    expect(body<{ reason: string }>(none).reason).toBe('no_test');
  });

  it('merchant alerts go by email to the shop owner when platform WhatsApp is not set up, once per alert key', async () => {
    delete process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN;
    await db.execute(
      `DELETE FROM platformsetting WHERE name IN ('PLATFORM_WHATSAPP_PHONE_NUMBER_ID','PLATFORM_WHATSAPP_ACCESS_TOKEN')`,
    );
    await config.reload();
    const a = await enrolledAdmin('pk-banner');
    expect((await list(a.s)).merchantWhatsAppAlertsConfigured).toBe(false);

    const slug = `pka${runId}`;
    const ownerEmail = `${slug}@test.com`;
    await http()
      .post('/auth/signup')
      .send({ name: 'Shop Owner', email: ownerEmail, password: 'password123', shopName: `${slug} Shop`, subdomain: slug })
      .expect(201);
    const shop = await db.query<RowDataPacket[]>(`SELECT id FROM shop WHERE subdomain = ?`, [slug]);
    const shopId = shop[0].id as number;
    const jobs = app.get(JobsService);
    const key = `test-alert:${runId}`;
    await jobs.enqueue(shopId, 'send_merchant_whatsapp_alert', { to: '+971501234567', body: `Alert body ${runId}` }, key);
    await jobs.enqueue(shopId, 'send_merchant_whatsapp_alert', { to: '+971501234567', body: `Alert body ${runId}` }, key);
    const queued = await db.query<RowDataPacket[]>(`SELECT id FROM job WHERE idempotencyKey = ?`, [key]);
    expect(queued).toHaveLength(1);

    logged = '';
    const worker = app.get(JobsWorkerService);
    expect(await worker.processJobById(queued[0].id as number)).toBe(true);
    const done = await db.query<RowDataPacket[]>(`SELECT status FROM job WHERE idempotencyKey = ?`, [key]);
    expect(done[0].status).toBe('completed');
    const emails = logged.split('[email:stub]').filter((x) => x.includes(`Alert body ${runId}`));
    expect(emails).toHaveLength(1);
    expect(emails[0]).toContain(`to=${ownerEmail}`);
    expect(emails[0]).toContain(MERCHANT_ALERT_EMAIL_SUBJECT);
    expect(logged).not.toContain('[whatsapp:stub] to=+971501234567');
  });
});
