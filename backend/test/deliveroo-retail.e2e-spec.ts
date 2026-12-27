/* eslint-disable @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- bodies are untyped supertest JSON and fixtures are untyped JSON */
import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import sharp from 'sharp';
import type { App } from 'supertest/types';
import type { RowDataPacket } from 'mysql2/promise';
import { bootApp, makeFixtures, body, type W5Shop } from './helpers/w5-fixture';
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  aed,
  deliverooHeaders,
  fakeOrder,
  webhookBody,
} from './helpers/deliveroo-fixtures';
import { DatabaseService } from '../src/database/database.service';
import { ChannelConnectionsService } from '../src/channels/channel-connections.service';
import {
  DELIVEROO_PROVIDER,
  DeliverooChannelProvider,
} from '../src/channels/providers/deliveroo/deliveroo-channel.provider';
import { ChannelSweepService } from '../src/channels/channel-sweep.service';
import { DeliverooOrderSyncService } from '../src/channels/providers/deliveroo/deliveroo-order-sync.service';
import {
  DeliverooWebhookLogService,
  KEPT_ROWS,
  REFUSED_ROWS_PER_MINUTE,
} from '../src/channels/providers/deliveroo/deliveroo-webhook-log.service';
import { DeliverooRetailService } from '../src/channels/providers/deliveroo/deliveroo-retail.service';

jest.setTimeout(300000);

// Throw-away test values. NOTHING here is a real credential or a real id.
const SANDBOX_SECRET = 'fake-retail-sandbox-webhook-secret-0101';
const PRODUCTION_SECRET = 'fake-retail-production-webhook-secret-0202';
const SANDBOX_CLIENT_ID = 'fake-retail-sandbox-client-id';
const SANDBOX_CLIENT_SECRET = 'fake-retail-sandbox-client-secret-0303';
const PRODUCTION_CLIENT_ID = 'fake-retail-production-client-id';
const PRODUCTION_CLIENT_SECRET = 'fake-retail-production-client-secret-0404';
const ACCESS_TOKEN = 'tok-retail-fake-0505';
const TEST_SECRET = 'fake-retail-portal-test-webhook-secret-0606';
const SECRETS = [
  SANDBOX_SECRET,
  TEST_SECRET,
  PRODUCTION_SECRET,
  SANDBOX_CLIENT_SECRET,
  PRODUCTION_CLIENT_SECRET,
  FAKE_CLIENT_SECRET,
  ACCESS_TOKEN,
];
const ENV_KEYS = [
  'DELIVEROO_ENVIRONMENT',
  'DELIVEROO_SANDBOX_CLIENT_ID',
  'DELIVEROO_SANDBOX_CLIENT_SECRET',
  'DELIVEROO_SANDBOX_WEBHOOK_SECRET',
  'DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET',
  'DELIVEROO_PRODUCTION_CLIENT_ID',
  'DELIVEROO_PRODUCTION_CLIENT_SECRET',
  'DELIVEROO_PRODUCTION_WEBHOOK_SECRET',
] as const;
const UPLOAD_URL =
  'https://fake-deliveroo-uploads.s3.eu-west-1.amazonaws.com/catalogue?sig=fake';

interface FakeCall {
  method: string;
  url: string;
  body: unknown;
  auth: string | null;
}

// Deliveroo Retail Platform Suite: Picking orders, rider / catalogue / menu
// webhooks, the catalogue and availability push, and the sandbox/production
// guard. Every Deliveroo call goes to a fake (the client's fetchImpl).
describe('Deliveroo Retail Platform Suite', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let f: ReturnType<typeof makeFixtures>;
  let provider: DeliverooChannelProvider;
  let retail: DeliverooRetailService;
  const savedEnv: Record<string, string | undefined> = {};
  const r = () => request(app.getHttpServer());
  const h = (s: W5Shop) => ({ Authorization: `Bearer ${s.adminToken}` });
  const seen: string[] = []; // every response body, for the secrets scan

  // ---- fake Deliveroo ------------------------------------------------------
  const calls: FakeCall[] = [];
  // Every API call of the whole file (never reset): the Retail-suite guard
  // below asserts none of them went to a Partner Platform endpoint.
  const allCalls: { method: string; url: string }[] = [];
  let siteStatus = 200;
  let siteBrand = 'FAKE-BRAND-R';
  let uploadSeq = 0;
  let acceptStatus = 204;
  let acceptBody: unknown = {};
  // [status, body] for prep-state, more time and v2 amendments.
  let prep: [number, unknown] = [200, {}];
  let moreTime: [number, unknown] = [200, {}];
  let amended: [number, unknown] = [200, {}];
  // POST amendments; GET one order (null = only its status); no answer at all.
  let replaced: [number, unknown] = [201, {}];
  let searched: [number, unknown] | null = null;
  let orderNow: unknown = null;
  let lostAnswer = false;
  let activeOrders: unknown = { orders: [], meta: { page_count: 1 } };
  let pickingStatus = 'accepted';
  let startStatus = 204;
  let listingStatus = 200;
  const fakeFetch = (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const hdrs = new Headers(init?.headers);
    const parsed =
      typeof init?.body === 'string' && /^[[{]/.test(init.body)
        ? JSON.parse(init.body)
        : init?.body;
    const method = init?.method ?? 'GET';
    let status = 200;
    let json: unknown = {};
    if (url.includes('/oauth2/token')) {
      json = { access_token: ACCESS_TOKEN, expires_in: 300 };
    } else {
      calls.push({
        method,
        url,
        body: parsed,
        auth: hdrs.get('authorization'),
      });
      allCalls.push({ method, url });
      // Like the real sandbox with Retail Platform Suite credentials: the
      // Partner Platform Order API answers 403 invalid_credentials.
      if (/\/order\/v\d\//.test(url)) {
        status = 403;
        json = { error: { code: 'invalid_credentials' } };
      } else if (url.includes('/site/v1/restaurant_locations/')) {
        status = siteStatus;
        const site = decodeURIComponent(url.split('/').pop() ?? '');
        json =
          siteStatus === 200
            ? { id: site, brand_id: [siteBrand] }
            : siteStatus === 403
              ? { error: { code: 'invalid_credentials' } }
              : { error: { code: 'not_found' } };
      } else if (url.includes('/orders/active')) {
        json = activeOrders;
      } else if (
        /\/picking\/v2\/orders\/[^/]+$/.test(url) &&
        method === 'GET'
      ) {
        json = orderNow ?? { id: url.split('/').pop(), status: pickingStatus };
      } else if (url.includes('/start_picking')) status = startStatus;
      else if (url.endsWith('/listings')) {
        status = listingStatus;
        json = {
          update_catalogue_listing_id: `li-${Date.now()}-${++uploadSeq}`,
        };
      } else if (url.endsWith('/accept')) {
        status = acceptStatus;
        json = acceptBody;
      } else if (url.includes('/prep-state')) [status, json] = prep;
      else if (url.endsWith('/request-more-time')) [status, json] = moreTime;
      else if (/\/picking\/v2\/orders\/[^/]+$/.test(url))
        [status, json] = amended;
      else if (url.endsWith('/reject')) status = 204;
      else if (url.includes('/substitute'))
        [status, json] = searched ?? [
          200,
          [{ substitution_id: 'sub-1', name: 'Tulips', price: 1500 }],
        ];
      else if (url.includes('/amendments')) [status, json] = replaced;
      else if (url.includes('/catalogue/uploads'))
        json = {
          upload_url: UPLOAD_URL,
          upload_id: `up-${Date.now()}-${++uploadSeq}`,
        };
    }
    if (lostAnswer && method !== 'GET' && url.includes('/picking/'))
      return Promise.reject(new Error('socket hang up'));
    return Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(json), { status }),
    );
  };
  const callsTo = (part: string) => calls.filter((c) => c.url.includes(part));

  // ---- fixtures --------------------------------------------------------------
  let platform: { cookie: string; csrf: string };
  let a: W5Shop;
  let b: W5Shop;
  let ca: { id: number; locationId: string };
  let cb: { id: number; locationId: string };
  let gseq = 0;

  async function flags(shop: W5Shop, sandbox: boolean) {
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'marketplace_channels', 1)
       ON DUPLICATE KEY UPDATE enabled = 1`,
      [shop.shopId],
    );
    await db.execute(
      `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) VALUES (?, 'deliveroo_sandbox', ?)
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)`,
      [shop.shopId, sandbox ? 1 : 0],
    );
  }

  async function connectRetail(shop: W5Shop) {
    const locationId = `FAKE-LOC-${f.uniq()}`;
    const created = await r()
      .post('/channels/connections')
      .set(h(shop))
      .send({
        outletId: shop.outletId,
        provider: DELIVEROO_PROVIDER,
        apiSuite: 'retail',
        externalLocationId: locationId,
        externalBrandId: 'FAKE-BRAND-R',
        externalSiteId: locationId,
        credentials: {
          clientId: FAKE_CLIENT_ID,
          clientSecret: FAKE_CLIENT_SECRET,
        },
      })
      .expect(201);
    const id = body<{ id: number }>(created).id;
    await r()
      .post(
        `/platform-admin/shops/${shop.shopId}/channel-connections/${id}/verify-location`,
      )
      .set('Cookie', platform.cookie)
      .set('X-CSRF-Token', platform.csrf)
      .send({
        externalLocationId: locationId,
        externalBrandId: 'FAKE-BRAND-R',
        externalSiteId: locationId,
      })
      .expect(201);
    await r()
      .post(`/channels/connections/${id}/enabled`)
      .set(h(shop))
      .send({ enabled: true })
      .expect(201);
    return { id, locationId };
  }

  function post(path: string, raw: string, headers: Record<string, string>) {
    let req = r().post(path);
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return req.send(raw);
  }

  async function waitFor<T>(fn: () => Promise<T | null | undefined>) {
    for (let i = 0; i < 100; i++) {
      const v = await fn();
      if (v) return v;
      await new Promise((res) => setTimeout(res, 50));
    }
    throw new Error('timed out');
  }

  const deliverooOrder = async (connId: number, extId: string) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT * FROM deliverooorder WHERE connectionId = ? AND externalOrderId = ?`,
        [connId, extId],
      )
    )[0];
  const channelOrder = async (connId: number, extId: string) =>
    (
      await db.query<RowDataPacket[]>(
        `SELECT * FROM channelorder WHERE connectionId = ? AND externalOrderId = ?`,
        [connId, extId],
      )
    )[0];

  type PickOrder = Record<string, unknown> & {
    id: string;
    items: { id: string }[];
  };
  // A Picking API order for a connection, with one mapped line that carries
  // Deliveroo's own item id.
  async function pickingOrder(shop: W5Shop, conn: { locationId: string }) {
    const p = await f.stockedProduct(shop, 10, { price: 25 });
    const plu = `rq-${p.id}`;
    await db.execute(
      `INSERT IGNORE INTO channelitemmapping (shopId, provider, externalItemId, productId, externalName)
       VALUES (?, 'deliveroo', ?, ?, 'x')`,
      [shop.shopId, plu, p.id],
    );
    return fakeOrder({
      location_id: conn.locationId,
      brand_id: 'FAKE-BRAND-R',
      items: [
        {
          id: `it-${f.uniq()}`,
          pos_item_id: plu,
          name: 'Roses',
          quantity: 3,
          unit_price: aed(2500),
          total_price: aed(7500),
          menu_unit_price: aed(2500),
          discount_amount: aed(0),
          modifiers: [],
        },
      ],
      subtotal: aed(7500),
      total_price: aed(7500),
    }) as unknown as PickOrder;
  }

  // Deliver an order event to a Picking URL and wait for the order to exist.
  async function deliverPicking(
    conn: { id: number },
    order: Record<string, unknown>,
    opts: { secret?: string; path?: string; guid?: string } = {},
  ) {
    const raw = JSON.stringify({ event: 'order.status_update', order });
    const guid = opts.guid ?? `g-r-${f.runId}-${++gseq}`;
    const res = await post(
      opts.path ?? '/channels/deliveroo/sandbox/picking',
      raw,
      deliverooHeaders(opts.secret ?? SANDBOX_SECRET, guid, raw),
    );
    if (res.status === 200) {
      await waitFor(() => channelOrder(conn.id, order.id as string));
      await waitFor(() => deliverooOrder(conn.id, order.id as string));
    }
    return { res, raw, guid };
  }

  async function platformEvent(
    kind: 'riders' | 'menu' | 'catalogue',
    payload: unknown,
    opts: { secret?: string; env?: string; guid?: string } = {},
  ) {
    const raw = JSON.stringify(payload);
    const res = await post(
      `/channels/deliveroo/${opts.env ?? 'sandbox'}/${kind}`,
      raw,
      deliverooHeaders(
        opts.secret ?? SANDBOX_SECRET,
        opts.guid ?? `g-e-${f.runId}-${++gseq}`,
        raw,
      ),
    );
    return res;
  }

  // One poll of connection `ca` only.
  async function poll() {
    const sweep = app.get(ChannelSweepService);
    // Only this connection is due: the database is shared with other specs
    // running at the same time, whose connections must not be polled here.
    const real = db.query.bind(db) as (
      sql: string,
      params?: unknown[],
    ) => Promise<RowDataPacket[]>;
    const spy = jest
      .spyOn(db, 'query')
      .mockImplementation((sql: string, params?: unknown[]) =>
        sql.includes('FROM channelconnection') &&
        sql.includes('ORDER BY lastSyncAt')
          ? real(`SELECT * FROM channelconnection WHERE id = ?`, [ca.id])
          : real(sql, params),
      );
    try {
      expect(await sweep.pollConnections()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  }

  // Applies every received rider / menu / catalogue event now.
  async function drainEvents() {
    const rows = await db.query<RowDataPacket[]>(
      `SELECT id FROM deliverooevent WHERE status = 'received'`,
    );
    for (const row of rows) await retail.processEvent(Number(row.id));
  }

  beforeAll(async () => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
    delete process.env.DELIVEROO_ENVIRONMENT;
    delete process.env.DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET;
    process.env.DELIVEROO_SANDBOX_CLIENT_ID = SANDBOX_CLIENT_ID;
    process.env.DELIVEROO_SANDBOX_CLIENT_SECRET = SANDBOX_CLIENT_SECRET;
    process.env.DELIVEROO_SANDBOX_WEBHOOK_SECRET = SANDBOX_SECRET;
    process.env.DELIVEROO_PRODUCTION_CLIENT_ID = PRODUCTION_CLIENT_ID;
    process.env.DELIVEROO_PRODUCTION_CLIENT_SECRET = PRODUCTION_CLIENT_SECRET;
    process.env.DELIVEROO_PRODUCTION_WEBHOOK_SECRET = PRODUCTION_SECRET;
    const booted = await bootApp({ rawBody: true });
    app = booted.app;
    await app.listen(0);
    db = booted.db;
    f = makeFixtures(app, db);
    provider = app.get(DeliverooChannelProvider);
    retail = app.get(DeliverooRetailService);
    provider.api.fetchImpl = fakeFetch;
    provider.sleep = () => Promise.resolve();
    const email = `dlv-retail-staff-${f.runId}@test.com`;
    await db.execute(
      `INSERT INTO platformadmin (email, passwordHash, name) VALUES (?, ?, ?)`,
      [email, await bcrypt.hash('platform-password-123', 10), 'Retail Staff'],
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
      cookie: Object.entries(jar)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      csrf: login.get('X-CSRF-Token') as string,
    };
    a = await f.setupShop('dlr-a');
    b = await f.setupShop('dlr-b');
    await flags(a, true);
    await flags(b, true);
    ca = await connectRetail(a);
    cb = await connectRetail(b);
  });
  beforeEach(() => {
    calls.length = 0;
    acceptStatus = 204;
    acceptBody = {};
    prep = [200, {}];
    moreTime = [200, {}];
    amended = [200, {}];
    replaced = [201, {}];
    orderNow = null;
    searched = null;
    lostAnswer = false;
    siteStatus = 200;
    siteBrand = 'FAKE-BRAND-R';
    activeOrders = { orders: [], meta: { page_count: 1 } };
    pickingStatus = 'accepted';
    startStatus = 204;
    listingStatus = 200;
  });
  afterAll(async () => {
    await db.execute(
      `UPDATE channelorder SET staleAlertedAt = ? WHERE shopId IN (?, ?) AND staleAlertedAt IS NULL`,
      [new Date(), a.shopId, b.shopId],
    );
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    await app.close();
  });

  // ===========================================================================
  describe('Picking order webhook', () => {
    it('refuses a missing or wrong signature with 401 and stores nothing', async () => {
      const o = await pickingOrder(a, ca);
      const raw = JSON.stringify({ event: 'order.status_update', order: o });
      const missing = await r()
        .post('/channels/deliveroo/sandbox/picking')
        .set('content-type', 'application/json')
        .send(raw);
      expect(missing.status).toBe(401);
      const wrong = await post(
        '/channels/deliveroo/sandbox/picking',
        raw,
        deliverooHeaders('not-the-secret', `g-bad-${++gseq}`, raw),
      );
      expect(wrong.status).toBe(401);
      expect(await channelOrder(ca.id, o.id)).toBeUndefined();
      expect(await deliverooOrder(ca.id, o.id)).toBeUndefined();
      expect(calls).toHaveLength(0);
    });

    it('a valid placed order creates the order, keeps Deliveroo item ids and starts picking once, also when delivered twice', async () => {
      const o = await pickingOrder(a, ca);
      const first = await deliverPicking(ca, o);
      expect(first.res.status).toBe(200);
      const rec = await waitFor(async () => {
        const d = await deliverooOrder(ca.id, o.id);
        return d?.startPickingAt ? d : null;
      });
      expect(rec.status).toBe('placed');
      expect(rec.environment).toBe('sandbox');
      expect((rec.itemsJson as { id: string }[])[0].id).toBe(o.items[0].id);
      expect(callsTo('/start_picking')).toHaveLength(1);
      expect(callsTo('/start_picking')[0].url).toContain(
        'api-sandbox.developers.deliveroo.com/picking/v1/orders/',
      );
      // Same delivery again (Deliveroo retries): same 200, one order, no second
      // start-picking call.
      const again = await post(
        '/channels/deliveroo/sandbox/picking',
        first.raw,
        deliverooHeaders(SANDBOX_SECRET, first.guid, first.raw),
      );
      expect(again.status).toBe(200);
      await new Promise((res) => setTimeout(res, 200));
      const links = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM channelorder WHERE connectionId = ? AND externalOrderId = ?`,
        [ca.id, o.id],
      );
      expect(Number(links[0].n)).toBe(1);
      expect(callsTo('/start_picking')).toHaveLength(1);
    });

    it('an order found by polling starts picking exactly once, like one that came by webhook', async () => {
      const startsFor = (id: string) =>
        callsTo(`/orders/${encodeURIComponent(id)}/start_picking`).length;

      // Poll only: the webhook never came.
      const missed = await pickingOrder(a, ca);
      missed.status = 'placed';
      activeOrders = { orders: [missed], meta: { page_count: 1 } };
      await poll();
      const rec = await deliverooOrder(ca.id, missed.id);
      expect(rec.startPickingAt).toBeTruthy();
      expect(rec.startPickingError).toBeNull();
      expect(rec.environment).toBe('sandbox');
      expect((rec.itemsJson as { id: string }[])[0].id).toBe(
        missed.items[0].id,
      );
      expect(await channelOrder(ca.id, missed.id)).toBeDefined();
      expect(startsFor(missed.id)).toBe(1);
      // Polled again, then the late webhook: still one call and one order.
      await poll();
      await deliverPicking(ca, missed);
      await new Promise((res) => setTimeout(res, 200));
      expect(startsFor(missed.id)).toBe(1);

      // Webhook and poll at the same moment.
      const both = await pickingOrder(a, ca);
      both.status = 'placed';
      activeOrders = { orders: [both], meta: { page_count: 1 } };
      await Promise.all([deliverPicking(ca, both), poll()]);
      await new Promise((res) => setTimeout(res, 200));
      expect(startsFor(both.id)).toBe(1);

      // The webhook was ingested but its follow-up was lost (a restart): the
      // next poll sends the call.
      const lost = await pickingOrder(a, ca);
      lost.status = 'placed';
      activeOrders = { orders: [lost], meta: { page_count: 1 } };
      await poll();
      await db.execute(
        `DELETE FROM deliverooorder WHERE connectionId = ? AND externalOrderId = ?`,
        [ca.id, lost.id],
      );
      calls.length = 0;
      await poll();
      expect(startsFor(lost.id)).toBe(1);

      const links = await db.query<RowDataPacket[]>(
        `SELECT externalOrderId, COUNT(*) AS n FROM channelorder
          WHERE connectionId = ? AND externalOrderId IN (?, ?, ?) GROUP BY externalOrderId`,
        [ca.id, missed.id, both.id, lost.id],
      );
      expect(links.map((l) => Number(l.n))).toEqual([1, 1, 1]);
      activeOrders = { orders: [], meta: { page_count: 1 } };
    });

    it('a failed start_picking is tried again within the 10 minutes, and stops when it works, the order moves on or time is up', async () => {
      const starts = (id: string) =>
        callsTo(`/orders/${encodeURIComponent(id)}/start_picking`).length;
      const failed = async () => {
        startStatus = 503;
        const o = await pickingOrder(a, ca);
        o.status = 'placed';
        await deliverPicking(ca, o);
        const rec = await waitFor(async () => {
          const d = await deliverooOrder(ca.id, o.id);
          return d?.startPickingError ? d : null;
        });
        return { id: o.id, rec };
      };
      const after = (d: RowDataPacket, seconds: number) =>
        new Date(
          new Date(d.startPickingAt as string).getTime() + seconds * 1000,
        );

      // Fails twice, then works: two more calls, the error is gone, no more.
      const one = await failed();
      expect(one.rec.startPickingError).toContain('503');
      expect(one.rec.startPickingRetryAt).toBeTruthy();
      await retail.retryStartPicking(after(one.rec, 1)); // not due yet
      expect(starts(one.id)).toBe(1);
      await retail.retryStartPicking(after(one.rec, 40));
      expect(starts(one.id)).toBe(2);
      const co = await channelOrder(ca.id, one.id);
      const panel = await r()
        .get(`/deliveroo/orders/${co.orderId}`)
        .set(h(a))
        .expect(200);
      expect(panel.body.startPickingRetrying).toBe(true);
      startStatus = 204;
      // Two sweeps at once still make one call.
      await Promise.all([
        retail.retryStartPicking(after(one.rec, 200)),
        retail.retryStartPicking(after(one.rec, 200)),
      ]);
      expect(starts(one.id)).toBe(3);
      const done = await deliverooOrder(ca.id, one.id);
      expect(done.startPickingError).toBeNull();
      expect(done.startPickingRetryAt).toBeNull();
      expect(Number(done.startPickingAttempts)).toBe(3);
      await retail.retryStartPicking(after(one.rec, 500));
      expect(starts(one.id)).toBe(3);

      // Accepted meanwhile: nothing more is sent and the warning goes away.
      const two = await failed();
      await db.execute(
        `UPDATE deliverooorder SET status = 'accepted' WHERE id = ?`,
        [two.rec.id],
      );
      await retail.retryStartPicking(after(two.rec, 60));
      expect(starts(two.id)).toBe(1);
      expect(
        (await deliverooOrder(ca.id, two.id)).startPickingError,
      ).toBeNull();

      // Ten minutes later it is too late: no call, the error stays visible.
      const three = await failed();
      await retail.retryStartPicking(after(three.rec, 601));
      expect(starts(three.id)).toBe(1);
      const late = await deliverooOrder(ca.id, three.id);
      expect(late.startPickingError).toContain('503');
      expect(late.startPickingRetryAt).toBeNull();
    });

    it('accept goes start_picking then PUT /picking/v1/orders/{id}/accept (never the Order API)', async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const co = await channelOrder(ca.id, o.id);
      calls.length = 0;
      await r().post(`/channels/orders/${co.id}/accept`).set(h(a)).expect(201);
      const urls = calls.map((c) => `${c.method} ${c.url}`);
      expect(
        urls.some((u) => /PUT .*\/picking\/v1\/orders\/.*\/accept$/.test(u)),
      ).toBe(true);
      expect(urls.some((u) => u.includes('/order/v1/'))).toBe(false);
      expect(calls.every((c) => c.auth === `Bearer ${ACCESS_TOKEN}`)).toBe(
        true,
      );
    });

    it('reject sends the Picking reject reason', async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const co = await channelOrder(ca.id, o.id);
      calls.length = 0;
      await r()
        .post(`/channels/orders/${co.id}/reject`)
        .set(h(a))
        .send({ reason: 'busy' })
        .expect(201);
      const rej = callsTo('/reject');
      expect(rej).toHaveLength(1);
      expect(rej[0].body).toEqual({ reject_reason: 'BUSY' });
    });

    it('item removal sends one batched PUT /picking/v2 and refuses a quantity that is not lower', async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const co = await channelOrder(ca.id, o.id);
      const itemId = o.items[0].id;
      await r()
        .post(`/deliveroo/orders/${co.orderId}/items`)
        .set(h(a))
        .send({ amendments: [{ itemId, finalQuantity: 3 }] })
        .expect(400);
      calls.length = 0;
      await r()
        .post(`/deliveroo/orders/${co.orderId}/items`)
        .set(h(a))
        .send({ amendments: [{ itemId, finalQuantity: 1 }] })
        .expect(201);
      const put = calls.filter((c) => c.method === 'PUT');
      expect(put).toHaveLength(1);
      // The answer did not carry the order, so it was read back.
      expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
      expect(put[0].body).toEqual({
        item_amendments: [
          { amends: { id: itemId, quantity: 3 }, final_quantity: 1 },
        ],
      });
      const subs = await r()
        .get(`/deliveroo/orders/${co.orderId}/items/${itemId}/substitutions`)
        .query({ quantity: 2, needle: ' Red roses ' })
        .set(h(a))
        .expect(200);
      // limit and quantity are required by Deliveroo; the word is optional.
      expect(callsTo('/substitute')[0].url).toMatch(
        /\/substitute\?limit=5&quantity=2&needle=Red%20roses$/,
      );
      await r()
        .get(`/deliveroo/orders/${co.orderId}/items/${itemId}/substitutions`)
        .set(h(a))
        .expect(200);
      expect(callsTo('/substitute')[1].url).toMatch(
        /\/substitute\?limit=5&quantity=3$/,
      );
      for (const quantity of [0, 4])
        await r()
          .get(`/deliveroo/orders/${co.orderId}/items/${itemId}/substitutions`)
          .query({ quantity })
          .set(h(a))
          .expect(400);
      expect(callsTo('/substitute')).toHaveLength(2);
      // Deliveroo's real refusals, in words staff can act on.
      for (const [message, want] of [
        ['No needle provided\n', 'Type a word to search for'],
        ['substitutions are not allowed for this item', 'changed only once'],
      ]) {
        searched = [400, { error: { code: 'bad_request', message } }];
        const no = await r()
          .get(`/deliveroo/orders/${co.orderId}/items/${itemId}/substitutions`)
          .set(h(a))
          .expect(409);
        expect((no.body as { message: string }).message).toContain(want);
      }
      expect(subs.body).toEqual([
        { substitutionId: 'sub-1', name: 'Tulips', priceMinor: 1500 },
      ]);
      calls.length = 0;
      await r()
        .post(`/deliveroo/orders/${co.orderId}/items/${itemId}/substitute`)
        .set(h(a))
        .send({ substitutionId: 'sub-1' })
        .expect(201);
      expect(callsTo('/amendments')[0].body).toEqual({
        item_amendments: [
          {
            amends: { id: itemId, quantity: 3 },
            final_quantity: 3,
            substitution_id: 'sub-1',
          },
        ],
      });
      seen.push(JSON.stringify(subs.body));
    });
  });

  // ===========================================================================
  describe('picking an order: preparation state, just-in-time riders and sandbox tests', () => {
    const ORDER_NOT_PICKABLE = { error: { code: 'ORDER_NOT_PICKABLE' } };
    // A placed order at the shop, with its panel URL.
    async function placed(extra: Record<string, unknown> = {}) {
      const o = { ...(await pickingOrder(a, ca)), status: 'placed', ...extra };
      await deliverPicking(ca, o);
      const co = await waitFor(async () => {
        const row = await channelOrder(ca.id, o.id);
        return row?.orderId ? row : null;
      });
      calls.length = 0;
      return {
        o,
        co,
        itemId: o.items[0].id,
        url: `/deliveroo/orders/${co.orderId}`,
      };
    }
    const panelOf = async (url: string) => {
      const res = await r().get(url).set(h(a)).expect(200);
      seen.push(JSON.stringify(res.body));
      return res.body;
    };
    const jit = {
      rider_assignment_flow: 'JUST_IN_TIME',
      prepare_for: '2027-01-05T10:32:22',
    };
    const sandbox = (shopId: number, payload: object) =>
      r()
        .post(`/platform-admin/shops/${shopId}/deliveroo-sandbox`)
        .set('Cookie', platform.cookie)
        .set('X-CSRF-Token', platform.csrf)
        .send(payload);

    it('marks one item picked and not picked at Deliveroo, and stays unmarked when Deliveroo refuses', async () => {
      const { itemId, url } = await placed();
      await r()
        .post(`${url}/items/${itemId}/picked`)
        .set(h(a))
        .send({ picked: true })
        .expect(201);
      expect(callsTo('/prep-state/items/')).toMatchObject([
        {
          method: 'PUT',
          body: {
            prep_state: 'PREP_STATE_FULFILLED',
            prep_method: 'PREP_METHOD_MANUAL',
          },
        },
      ]);
      expect((await panelOf(url)).items[0].picked).toBe(true);
      await r()
        .post(`${url}/items/${itemId}/picked`)
        .set(h(a))
        .send({ picked: false })
        .expect(201);
      expect((await panelOf(url)).items[0].picked).toBe(false);
      prep = [422, ORDER_NOT_PICKABLE];
      const refused = await r()
        .post(`${url}/items/${itemId}/picked`)
        .set(h(a))
        .send({ picked: true })
        .expect(409);
      expect(refused.body.message).toBe(
        'The order is already accepted, rejected or cancelled at Deliveroo (422, ORDER_NOT_PICKABLE)',
      );
      expect((await panelOf(url)).items[0].picked).toBe(false);
      // Not another shop's order, and not an item the order does not have.
      await r()
        .post(`${url}/items/${itemId}/picked`)
        .set(h(b))
        .send({ picked: true })
        .expect(404);
      await r()
        .post(`${url}/items/not-there/picked`)
        .set(h(a))
        .send({ picked: true })
        .expect(400);
    });

    it('gives the barcode and SKU of each linked product, for picking with the phone', async () => {
      const { o, url } = await placed();
      const plu = (o.items[0] as unknown as { pos_item_id: string })
        .pos_item_id;
      const [link] = await db.query<RowDataPacket[]>(
        `SELECT productId FROM channelitemmapping WHERE shopId = ? AND provider = 'deliveroo' AND externalItemId = ?`,
        [a.shopId, plu],
      );
      await db.execute('UPDATE product SET barcode = ?, sku = ? WHERE id = ?', [
        '0628110001',
        'ROSE-1',
        link.productId,
      ]);
      expect((await panelOf(url)).items[0].codes).toEqual([
        '0628110001',
        'ROSE-1',
      ]);
      await db.execute('UPDATE product SET barcode = NULL WHERE id = ?', [
        link.productId,
      ]);
      expect((await panelOf(url)).items[0].codes).toEqual(['ROSE-1']);
    });

    it('more time: only for a just-in-time order without a rider, and kept once given', async () => {
      const standard = await placed();
      expect((await panelOf(standard.url)).canAskMoreTime).toBe(false);
      await r()
        .post(`${standard.url}/more-time`)
        .set(h(a))
        .send({ minutes: 4 })
        .expect(409);
      expect(callsTo('/request-more-time')).toHaveLength(0);

      const { url } = await placed(jit);
      expect(await panelOf(url)).toMatchObject({
        justInTime: true,
        canAskMoreTime: true,
        prepareFor: '2027-01-05T10:32:22.000Z',
      });
      moreTime = [422, { error: { code: 'RIDER_ALREADY_ASSIGNED' } }];
      const refused = await r()
        .post(`${url}/more-time`)
        .set(h(a))
        .send({ minutes: 4 })
        .expect(409);
      expect(refused.body.message).toContain('A rider is already on the way');
      moreTime = [200, {}];
      await r()
        .post(`${url}/more-time`)
        .set(h(b))
        .send({ minutes: 4 })
        .expect(404);
      await r()
        .post(`${url}/more-time`)
        .set(h(a))
        .send({ minutes: 11 })
        .expect(400);
      await r()
        .post(`${url}/more-time`)
        .set(h(a))
        .send({ minutes: 4 })
        .expect(201);
      expect(callsTo('/request-more-time').at(-1)).toMatchObject({
        method: 'PUT',
        body: { additional_minutes: 4 },
      });
      expect(await panelOf(url)).toMatchObject({
        moreTimeMinutes: 4,
        canAskMoreTime: false,
      });
    });

    it('a just-in-time order is shown as accepted when its rider leaves with it, without anyone accepting', async () => {
      const { o, co, url } = await placed(jit);
      const riders = async (list: [string, string][]) => {
        expect(
          (
            await platformEvent('riders', {
              event: 'rider.status_update',
              body: {
                order_id: o.id,
                riders: list.map(([status, eta]) => ({
                  full_name: 'Deliveroo Rider',
                  estimated_arrival_time: eta,
                  status_log: [{ status, at: new Date().toISOString() }],
                })),
              },
            })
          ).status,
        ).toBe(200);
        await drainEvents();
      };
      // Two riders: the earliest arrival counts, and one leaving is not enough.
      await riders([
        ['rider_assigned', '2027-01-05T10:50:00Z'],
        ['rider_assigned', '2027-01-05T10:40:00Z'],
      ]);
      let panel = await waitFor(async () => {
        const p = await panelOf(url);
        return p.riderEta ? p : null;
      });
      expect(panel.riderEta).toBe('2027-01-05T10:40:00.000Z');
      expect(panel.rider.firstName).toBeNull();
      expect(panel.canAskMoreTime).toBe(false);
      await riders([
        ['rider_assigned', '2027-01-05T10:50:00Z'],
        ['rider_in_transit', '2027-01-05T10:40:00Z'],
      ]);
      panel = await panelOf(url);
      expect(panel.riderCollectedAt).toBeNull();
      expect((await channelOrder(ca.id, o.id)).state).toBe(
        'pending_acceptance',
      );
      pickingStatus = 'accepted';
      calls.length = 0;
      await riders([
        ['rider_in_transit', '2027-01-05T10:50:00Z'],
        ['rider_in_transit', '2027-01-05T10:40:00Z'],
      ]);
      await waitFor(async () => {
        const row = await channelOrder(ca.id, o.id);
        return row.state === 'accepted' ? row : null;
      });
      expect((await panelOf(url)).riderCollectedAt).toBeTruthy();
      expect(callsTo('/accept')).toHaveLength(0);
      const list = await r().get(`/orders/${co.orderId}`).set(h(a)).expect(200);
      expect(list.body.deliveryAssignment).toMatchObject({
        kind: 'marketplace',
        provider: 'deliveroo',
        riderStatus: 'rider_in_transit',
      });
    });

    it('a changed item gets its new id from the answer, so the next change works', async () => {
      const { o, itemId, url } = await placed();
      amended = [
        200,
        {
          ...o,
          items: [{ ...(o.items[0] as object), id: 'it-new', quantity: 2 }],
        },
      ];
      await r()
        .post(`${url}/items`)
        .set(h(a))
        .send({ amendments: [{ itemId, finalQuantity: 2 }] })
        .expect(201);
      expect((await panelOf(url)).items).toMatchObject([
        { id: 'it-new', quantity: 2 },
      ]);
    });

    it('a failed accept says why in plain words and leaves the order open', async () => {
      const { o, co } = await placed();
      acceptStatus = 422;
      acceptBody = ORDER_NOT_PICKABLE;
      const res = await r()
        .post(`/channels/orders/${co.id}/accept`)
        .set(h(a))
        .expect(502);
      expect(res.body.message).toBe(
        'Could not accept this order on Deliveroo. The order is already accepted, rejected or cancelled at Deliveroo (422, ORDER_NOT_PICKABLE). Nothing was changed in Requital.',
      );
      expect((await channelOrder(ca.id, o.id)).state).toBe(
        'pending_acceptance',
      );
    });

    it('an accepted Retail order offers no ready step, and Deliveroo is not called for one', async () => {
      const { co } = await placed();
      await r().post(`/channels/orders/${co.id}/accept`).set(h(a)).expect(201);
      const list = await r().get('/channels/orders').set(h(a)).expect(200);
      const row = (list.body.data as { id: number }[]).find(
        (x) => x.id === Number(co.id),
      );
      expect(row).toMatchObject({
        canMarkReady: false,
        canConfirmScheduled: false,
        handover: 'marketplace_courier',
      });
      calls.length = 0;
      const res = await r()
        .post(`/channels/orders/${co.id}/ready`)
        .set(h(a))
        .expect(409);
      expect(res.body.message).toBe(
        'Deliveroo has no such step for this location',
      );
      expect(calls).toHaveLength(0);
    });

    it('order webhooks show their event name, also those stored before it was kept', async () => {
      const { o } = await placed();
      const events = async () =>
        (
          await r().get('/deliveroo/overview').set(h(a)).expect(200)
        ).body.deliveries.filter(
          (d: { orderRef: string | null }) => d.orderRef === o.id,
        );
      // The order exists a moment before its event is marked with the order's id.
      const [event] = await waitFor(async () => {
        const rows = await events();
        return rows.length ? rows : null;
      });
      expect(event.eventType).toBe('order.status_update');
      await db.execute(
        `UPDATE channelinboundevent SET eventType = NULL WHERE connectionId = ? AND externalOrderId = ?`,
        [ca.id, o.id],
      );
      expect((await events())[0].eventType).toBe('order.status_update');
    });

    it('platform sandbox tests: each call, its answer in plain lines, and an audit row', async () => {
      const { o, itemId } = await placed(jit);
      const rec = await deliverooOrder(ca.id, o.id);
      const state = await r()
        .get(`/platform-admin/shops/${a.shopId}/deliveroo-sandbox`)
        .set('Cookie', platform.cookie)
        .expect(200);
      expect(state.body).toMatchObject({
        available: true,
        connections: [{ id: ca.id, locationId: ca.locationId }],
      });
      expect(state.body.orders[0]).toMatchObject({
        id: Number(rec.id),
        justInTime: true,
        items: [{ id: itemId, quantity: 3 }],
      });
      expect(JSON.stringify(state.body)).not.toMatch(/customer|phone|address/i);

      activeOrders = { orders: [o], meta: { page_count: 1 } };
      const active = await sandbox(a.shopId, {
        action: 'active_orders',
        connectionId: ca.id,
      }).expect(201);
      expect(active.body.ok).toBe(true);
      expect(active.body.lines.join()).toContain(o.id);

      prep = [404, { error: { code: 'ITEM_PREP_STATE_NOT_FOUND' } }];
      const none = await sandbox(a.shopId, {
        action: 'item_prep_state',
        orderId: Number(rec.id),
        itemId,
      }).expect(201);
      expect(none.body).toMatchObject({ ok: false });
      expect(none.body.message).toContain('Nobody has marked this item');

      prep = [
        200,
        {
          items: [
            {
              item_id: itemId,
              prep_state: 'PREP_STATE_FULFILLED',
              fulfilled_quantity: 3,
              original_quantity: 3,
            },
          ],
        },
      ];
      const got = await sandbox(a.shopId, {
        action: 'order_prep_state',
        orderId: Number(rec.id),
      }).expect(201);
      expect(got.body.lines).toEqual([
        'Roses, 3 of 3 picked, PREP_STATE_FULFILLED',
      ]);

      calls.length = 0;
      await sandbox(a.shopId, {
        action: 'item_scan',
        orderId: Number(rec.id),
        itemId,
        barcode: '6290000000017',
      }).expect(201);
      expect(callsTo('/prep-state/items/')[0].body).toEqual({
        prep_state: 'PREP_STATE_FULFILLED',
        prep_method: 'PREP_METHOD_SCAN',
        barcode: '6290000000017',
      });
      await sandbox(a.shopId, {
        action: 'item_amend',
        orderId: Number(rec.id),
        itemId,
      }).expect(201);
      expect(callsTo('/amendments')[0].body).toEqual({
        item_amendments: [
          { amends: { id: itemId, quantity: 3 }, final_quantity: 2 },
        ],
      });
      await sandbox(a.shopId, {
        action: 'more_time',
        orderId: Number(rec.id),
        minutes: 4,
      }).expect(201);
      expect(callsTo('/request-more-time')).toHaveLength(1);
      const audit = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM platformauditlogentry WHERE action = 'shop.deliveroo_sandbox_test' AND shopId = ?`,
        [a.shopId],
      );
      expect(Number(audit[0].n)).toBe(6);
    });

    it("sandbox tests are refused for another shop's order or connection, outside sandbox mode, and for a merchant", async () => {
      const { o } = await placed();
      const rec = await deliverooOrder(ca.id, o.id);
      calls.length = 0;
      await sandbox(b.shopId, {
        action: 'order_prep_state',
        orderId: Number(rec.id),
      }).expect(404);
      await sandbox(b.shopId, {
        action: 'active_orders',
        connectionId: ca.id,
      }).expect(404);
      await r()
        .get(`/platform-admin/shops/${a.shopId}/deliveroo-sandbox`)
        .set(h(a))
        .expect(404);
      await flags(a, false);
      process.env.DELIVEROO_ENVIRONMENT = 'production';
      try {
        const state = await r()
          .get(`/platform-admin/shops/${a.shopId}/deliveroo-sandbox`)
          .set('Cookie', platform.cookie)
          .expect(200);
        expect(state.body).toEqual({ available: false });
        await sandbox(a.shopId, {
          action: 'more_time',
          orderId: Number(rec.id),
        }).expect(409);
      } finally {
        delete process.env.DELIVEROO_ENVIRONMENT;
        await flags(a, true);
      }
      expect(calls).toHaveLength(0);
    });
  });

  // ===========================================================================
  describe('item changes reach the Requital order', () => {
    interface Item {
      id: string;
      pos_item_id: string;
      name: string;
      quantity: number;
      total_unit_price: { fractional: number };
    }
    let vat5 = 0;
    // A placed order: 3 roses at AED 25 and 2 tulips at AED 10.50, both with 5%
    // VAT in the price. Each product starts with 10 in stock.
    async function twoLines(shop = a, conn = ca, paid = 9600) {
      if (!vat5) {
        vat5 = (
          await db.execute(
            `INSERT INTO taxclass (shopId, name, rate, type) VALUES (?, 'VAT 5', '5.00', 'standard')`,
            [a.shopId],
          )
        ).insertId;
      }
      const product = async (name: string, price: number, plu = true) => {
        const p = await f.stockedProduct(shop, 10, { price, name });
        await db.execute(`UPDATE product SET taxClassId = ? WHERE id = ?`, [
          shop === a ? vat5 : null,
          p.id,
        ]);
        if (plu)
          await db.execute(
            `INSERT INTO channelitemmapping (shopId, provider, externalItemId, productId, externalName) VALUES (?, 'deliveroo', ?, ?, 'x')`,
            [shop.shopId, `rq-${p.id}`, p.id],
          );
        return p;
      };
      const roses = await product('Roses', 25);
      const tulips = await product('Tulips', 10.5);
      const item = (
        p: { id: number },
        name: string,
        quantity: number,
        minor: number,
      ): Item =>
        ({
          id: `it-${f.uniq()}`,
          pos_item_id: `rq-${p.id}`,
          name,
          quantity,
          unit_price: aed(minor),
          total_unit_price: aed(minor),
          discount_amount: aed(0),
          modifiers: [],
        }) as unknown as Item;
      const items = [
        item(roses, 'Roses', 3, 2500),
        item(tulips, 'Tulips', 2, 1050),
      ];
      const o = fakeOrder({
        location_id: conn.locationId,
        brand_id: 'FAKE-BRAND-R',
        items,
        archived_items: [],
        updated_at_epoch_ms: 1_000,
        subtotal: aed(9600),
        total_price: aed(paid),
      }) as unknown as Record<string, unknown> & { id: string; items: Item[] };
      await deliverPicking(conn, o);
      const co = await waitFor(async () => {
        const row = await channelOrder(conn.id, o.id);
        return row?.orderId ? row : null;
      });
      await waitFor(async () => {
        const row = await deliverooOrder(conn.id, o.id);
        return row?.startPickingAt && row.snapshotVersion ? row : null;
      });
      calls.length = 0;
      return {
        o,
        orderId: Number(co.orderId),
        roses,
        tulips,
        item,
        product,
        url: `/deliveroo/orders/${co.orderId}`,
      };
    }
    // The order as Deliveroo sends it after a change: changed items get new ids,
    // the old ones move to archived_items, total_price stays the original.
    let clock = 2_000;
    function after(
      o: Record<string, unknown> & { items: Item[] },
      change: (i: Item) => Item | null,
      answer = false,
    ) {
      const items: Item[] = [];
      const archived: Item[] = [
        ...((o.archived_items as Item[] | undefined) ?? []),
      ];
      for (const i of o.items) {
        const n = change(i);
        if (n === i) items.push(i);
        else {
          archived.push(i);
          if (n) items.push({ ...n, id: `it-${f.uniq()}` });
        }
      }
      const total = items.reduce(
        (sum, i) => sum + i.total_unit_price.fractional * i.quantity,
        0,
      );
      const rest = { ...o };
      delete rest.updated_at_epoch_ms;
      return {
        ...rest,
        items,
        archived_items: archived,
        subtotal_after_substitutions: aed(total),
        total_after_substitutions: aed(total),
        // The PUT and POST answers carry no update time.
        ...(answer ? {} : { updated_at_epoch_ms: (clock += 1000) }),
      } as typeof o;
    }
    const state = async (orderId: number) => {
      const order = await f.orderRow(orderId);
      const items = await db.query<RowDataPacket[]>(
        `SELECT productId, quantity, priceAtPurchase, taxAmount, taxRate FROM orderitem WHERE orderId = ? ORDER BY id`,
        [orderId],
      );
      return {
        total: Number(order.total),
        tax: order.taxAmount === null ? null : Number(order.taxAmount),
        items: items.map((i) => [
          i.productId,
          i.quantity,
          Number(i.priceAtPurchase),
        ]),
        lineTax: items.map((i) =>
          i.taxAmount === null ? null : Number(i.taxAmount),
        ),
      };
    };
    // Stock now, checked against the ledger (every movement sums to it).
    const stock = async (p: { id: number }, shop = a) => {
      const ing = (await f.shadowIngredientId(p.id)) as number;
      const now = await f.stockOf(shop.outletId, ing);
      expect(await f.ledgerSum(shop.outletId, ing)).toBe(now);
      return now;
    };
    const timeline = async (orderId: number) => {
      const res = await r()
        .get(`/orders/${orderId}/history`)
        .set(h(a))
        .expect(200);
      return (
        res.body as { status: string; detail?: string; actorName: string }[]
      ).filter((e) => e.status === 'items_changed');
    };
    const reduce = (url: string, itemId: string, finalQuantity: number) =>
      r()
        .post(`${url}/items`)
        .set(h(a))
        .send({ amendments: [{ itemId, finalQuantity }] });
    const sync = () => app.get(DeliverooOrderSyncService);
    const settled = async (id: string) =>
      waitFor(async () => {
        const row = await deliverooOrder(ca.id, id);
        return row.appliedVersion === row.snapshotVersion ? row : null;
      });

    it('a new order has its VAT captured from prices that contain it', async () => {
      const t = await twoLines();
      // 75 * 5/105 = 3.571..., 21 * 5/105 = 1.00
      expect(await state(t.orderId)).toEqual({
        total: 96,
        tax: 4.57,
        items: [
          [t.roses.id, 3, 25],
          [t.tulips.id, 2, 10.5],
        ],
        lineTax: [3.57, 1],
      });
      expect(await stock(t.roses)).toBe(7);
      expect(await timeline(t.orderId)).toEqual([]);
    });

    it('a reduced and a removed item change the lines, total, VAT and stock, once, however often Deliveroo repeats it', async () => {
      const t = await twoLines();
      const invoice = await r()
        .post('/invoices')
        .set(h(a))
        .send({ orderId: t.orderId, type: 'INVOICE' })
        .expect(201);
      const next = after(
        t.o,
        (i) => (i.name === 'Roses' ? { ...i, quantity: 1 } : null),
        true,
      );
      amended = [200, next];
      await r()
        .post(`${t.url}/items`)
        .set(h(a))
        .send({
          amendments: [
            { itemId: t.o.items[0].id, finalQuantity: 1 },
            { itemId: t.o.items[1].id, finalQuantity: 0 },
          ],
        })
        .expect(201);
      const want = {
        total: 25,
        tax: 1.19,
        items: [[t.roses.id, 1, 25]],
        lineTax: [1.19],
      };
      expect(await state(t.orderId)).toEqual(want);
      expect(await stock(t.roses)).toBe(9);
      expect(await stock(t.tulips)).toBe(10);

      // The same change by webhook (twice) and by polling.
      const hook = { ...next, updated_at_epoch_ms: 5_000 };
      await deliverPicking(ca, hook);
      await deliverPicking(ca, hook);
      await retail.recordPolledOrder(
        (await app.get(ChannelConnectionsService).findById(ca.id))!,
        { event: 'order.new', body: { order: hook } },
      );
      // An older webhook that still has the old items is ignored.
      await deliverPicking(ca, { ...t.o, display_id: 'OLD' });
      await new Promise((res) => setTimeout(res, 300));
      expect(await state(t.orderId)).toEqual(want);
      expect(await stock(t.roses)).toBe(9);
      expect(await stock(t.tulips)).toBe(10);
      expect((await deliverooOrder(ca.id, t.o.id)).itemsJson).toMatchObject([
        { id: next.items[0].id, quantity: 1 },
      ]);

      const log = await timeline(t.orderId);
      expect(log).toHaveLength(1);
      expect(log[0].detail).toBe(
        'Roses: 3 changed to 1. Tulips: removed. Total: AED 96.00 changed to 25.00',
      );
      expect(log[0].actorName).not.toBe('Deliveroo');
      const inv = await db.query<RowDataPacket[]>(
        `SELECT taxInclusive, taxAmount, supersededAt FROM invoice WHERE id = ?`,
        [body<{ id: number }>(invoice).id],
      );
      expect(inv[0].taxInclusive).toBe(true);
      expect(Number(inv[0].taxAmount)).toBe(4.57);
      expect(inv[0].supersededAt).not.toBeNull();
    });

    it('a replacement takes the old product off and reserves the new one, at the price Deliveroo charges', async () => {
      const t = await twoLines();
      const lilies = await t.product('Lilies', 30);
      const next = after(
        t.o,
        (i) => (i.name === 'Tulips' ? t.item(lilies, 'Lilies', 2, 900) : i),
        true,
      );
      replaced = [201, next];
      await r()
        .post(`${t.url}/items/${t.o.items[1].id}/substitute`)
        .set(h(a))
        .send({ substitutionId: 'sub-1' })
        .expect(201);
      expect(await state(t.orderId)).toEqual({
        total: 93,
        tax: 4.43,
        items: [
          [t.roses.id, 3, 25],
          [lilies.id, 2, 9],
        ],
        lineTax: [3.57, 0.86],
      });
      expect(await stock(t.tulips)).toBe(10);
      expect(await stock(lilies)).toBe(8);
      expect(await stock(t.roses)).toBe(7);
      expect((await timeline(t.orderId))[0].detail).toBe(
        'Tulips: removed. Lilies: added, quantity 2. Total: AED 96.00 changed to 93.00',
      );
      // Cancelling gives back exactly what the changed order holds.
      await deliverPicking(ca, { ...next, status: 'canceled' });
      await waitFor(async () =>
        (await f.orderRow(t.orderId)).status === 'cancelled' ? true : null,
      );
      expect(await stock(lilies)).toBe(10);
      expect(await stock(t.tulips)).toBe(10);
      expect(await stock(t.roses)).toBe(10);
    });

    // What the sandbox really answers to PUT and POST, and to the GET after it
    // (order #0387 and #8600, 2026-12-23): ONLY the changed item, under its old
    // id, nothing archived, no new totals and no time.
    const sandboxAnswer = (
      o: Record<string, unknown> & { items: Item[] },
      items: Item[],
    ) =>
      ({
        ...o,
        items,
        archived_items: [],
        subtotal_after_substitutions: aed(0),
        total_after_substitutions: aed(0),
        substituted_items_total: o.total_price,
        partners_final_order_total: { currency_code: '', fractional: 0 },
        updated_at_epoch_ms: 0,
      }) as typeof o;

    it('an answer that lists only the changed item leaves the others on the order', async () => {
      // The sandbox charges one of each, whatever the quantity: 25 + 10.50.
      const t = await twoLines(a, ca, 3550);
      const [roses, tulips] = t.o.items;
      const answer = sandboxAnswer(t.o, [{ ...roses, quantity: 2 }]);
      amended = [200, answer];
      await reduce(t.url, roses.id, 2).expect(201);
      const want = {
        total: 35.5,
        items: [
          [t.roses.id, 2, 25],
          [t.tulips.id, 2, 10.5],
        ],
      };
      expect(await state(t.orderId)).toMatchObject(want);
      expect(await stock(t.roses)).toBe(8);
      expect(await stock(t.tulips)).toBe(8);
      const panel = await r().get(t.url).set(h(a)).expect(200);
      expect(panel.body).toMatchObject({
        itemsPending: false,
        items: [
          { id: roses.id, quantity: 2 },
          { id: tulips.id, quantity: 2 },
        ],
      });

      // The same by polling and by webhook, then an old webhook: no difference.
      const conn = (await app.get(ChannelConnectionsService).findById(ca.id))!;
      for (const order of [answer, answer, t.o])
        await retail.recordPolledOrder(conn, {
          event: 'order.new',
          body: { order },
        });
      expect(await state(t.orderId)).toMatchObject(want);
      expect((await deliverooOrder(ca.id, t.o.id)).retiredIdsJson).toEqual([]);

      // The desk says the marketplace total and the items disagree.
      const desk = await r()
        .get('/channels/orders?pageSize=100')
        .set(h(a))
        .expect(200);
      expect(
        (desk.body as { data: Record<string, unknown>[] }).data.find(
          (o) => o.orderId === t.orderId,
        ),
      ).toMatchObject({ total: '35.5', totalBelowItems: '71' });

      // The kept item can still be changed, here removed: an empty answer.
      amended = [200, sandboxAnswer(t.o, [])];
      await reduce(t.url, tulips.id, 0).expect(201);
      expect((await state(t.orderId)).items).toEqual([[t.roses.id, 2, 25]]);
      expect(await stock(t.tulips)).toBe(10);
      expect(await timeline(t.orderId)).toHaveLength(2);
    });

    it('a replacement answered with only the new item replaces that item and nothing else', async () => {
      const t = await twoLines(a, ca, 3550);
      const lilies = await t.product('Lilies', 30);
      replaced = [200, sandboxAnswer(t.o, [t.item(lilies, 'Lilies', 1, 900)])];
      await r()
        .post(`${t.url}/items/${t.o.items[1].id}/substitute`)
        .set(h(a))
        .send({ substitutionId: 'sub-1', quantity: 1 })
        .expect(201);
      expect(callsTo('/amendments')[0].body).toEqual({
        item_amendments: [
          {
            amends: { id: t.o.items[1].id, quantity: 2 },
            final_quantity: 1,
            substitution_id: 'sub-1',
          },
        ],
      });
      expect((await state(t.orderId)).items).toEqual([
        [t.roses.id, 3, 25],
        [lilies.id, 1, 9],
      ]);
      expect(await stock(t.tulips)).toBe(10);
      expect(await stock(lilies)).toBe(9);
      expect(await stock(t.roses)).toBe(7);
    });

    it('a lost answer under the same item id is read back as made', async () => {
      const t = await twoLines();
      lostAnswer = true;
      orderNow = sandboxAnswer(t.o, [{ ...t.o.items[0], quantity: 2 }]);
      await reduce(t.url, t.o.items[0].id, 2).expect(201);
      expect((await state(t.orderId)).items).toEqual([
        [t.roses.id, 2, 25],
        [t.tulips.id, 2, 10.5],
      ]);
    });

    it('an order that lost an item by an earlier release gets it back when Deliveroo lists it again', async () => {
      const t = await twoLines();
      const [roses, tulips] = t.o.items;
      const row = await deliverooOrder(ca.id, t.o.id);
      const snap = row.snapshotJson as { lines: { externalItemId: string }[] };
      await db.execute(
        `UPDATE deliverooorder SET snapshotJson = ?, itemsJson = ?, retiredIdsJson = ? WHERE id = ?`,
        [
          JSON.stringify({ ...snap, lines: snap.lines.slice(0, 1) }),
          JSON.stringify([
            { id: roses.id, plu: roses.pos_item_id, quantity: 3 },
          ]),
          JSON.stringify([tulips.id]),
          row.id,
        ],
      );
      await db.execute(
        `DELETE FROM orderitem WHERE orderId = ? AND productId = ?`,
        [t.orderId, t.tulips.id],
      );
      const now = { ...t.o, updated_at_epoch_ms: 9_000 };
      orderNow = now;
      await deliverPicking(ca, now);
      await waitFor(async () =>
        (await deliverooOrder(ca.id, t.o.id)).readBack ? true : null,
      );
      await sync().retry(new Date(Date.now() + 1000));
      expect((await state(t.orderId)).items).toEqual([
        [t.roses.id, 3, 25],
        [t.tulips.id, 2, 10.5],
      ]);
    });

    // The Orders API sends the same order without item ids, under body.order.
    // `keep`: how many items keep their id.
    const viaOrders = async (
      o: Record<string, unknown> & { id: string; items: Item[] },
      status = 'placed',
      keep = 0,
    ) => {
      const raw = webhookBody(
        status === 'placed' ? 'order.new' : 'order.status_update',
        {
          ...o,
          status,
          archived_items: undefined,
          updated_at_epoch_ms: undefined,
          items: o.items.map((i, k) => {
            const { id, total_unit_price, ...rest } = i;
            return {
              ...(k < keep ? { id } : {}),
              ...rest,
              total_price: total_unit_price,
            };
          }),
        },
      );
      const res = await post(
        '/channels/deliveroo/sandbox/orders',
        raw,
        deliverooHeaders(SANDBOX_SECRET, `g-o-${f.runId}-${++gseq}`, raw),
      );
      expect(res.status).toBe(200);
      const co = await waitFor(async () => {
        const row = await channelOrder(ca.id, o.id);
        return row?.orderId ? row : null;
      });
      await waitFor(() => deliverooOrder(ca.id, o.id));
      return co;
    };
    // Every stored webhook is processed and what follows it is done.
    const quiet = async () => {
      await waitFor(async () => {
        const rows = await db.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM channelinboundevent WHERE connectionId = ? AND status NOT IN ('processed', 'ignored', 'dead')`,
          [ca.id],
        );
        return Number(rows[0].n) === 0 ? true : null;
      });
      await new Promise((res) => setTimeout(res, 200));
    };
    // 3 roses, 2 tulips and 1 more rose on its own line.
    async function threeLines() {
      const t = await twoLines();
      const o = fakeOrder({
        ...t.o,
        id: `${t.o.id}-3`,
        display_id: `D${++gseq}`,
        items: [
          { ...t.o.items[0], id: `it-${f.uniq()}` },
          { ...t.o.items[1], id: `it-${f.uniq()}` },
          { ...t.o.items[0], id: `it-${f.uniq()}`, quantity: 1 },
        ],
        subtotal: aed(12100),
        total_price: aed(12100),
        updated_at_epoch_ms: 1_000,
      }) as unknown as typeof t.o;
      // twoLines already holds 3 roses and 2 tulips.
      const want = {
        total: 121,
        items: [
          [t.roses.id, 3, 25],
          [t.tulips.id, 2, 10.5],
          [t.roses.id, 1, 25],
        ],
      };
      const check = async (orderId: number) => {
        await quiet();
        expect(await state(orderId)).toMatchObject(want);
        expect(await stock(t.roses)).toBe(3);
        expect(await stock(t.tulips)).toBe(6);
        expect(await timeline(orderId)).toEqual([]);
      };
      return { ...t, o, check };
    }

    it('order.new on /orders, picking, accept, order.status_update on /orders, picking: nothing changes', async () => {
      const t = await threeLines();
      const co = await viaOrders(t.o);
      const orderId = Number(co.orderId);
      await t.check(orderId);
      await deliverPicking(ca, t.o);
      await t.check(orderId);
      await r().post(`/channels/orders/${co.id}/accept`).set(h(a)).expect(201);
      await t.check(orderId);
      await viaOrders(t.o, 'accepted');
      await t.check(orderId);
      await deliverPicking(ca, {
        ...t.o,
        status: 'accepted',
        // The sandbox keeps the time of the first event.
        updated_at_epoch_ms: 1_000,
      });
      await t.check(orderId);
      const panel = await r()
        .get(`/deliveroo/orders/${orderId}`)
        .set(h(a))
        .expect(200);
      expect(panel.body).toMatchObject({
        status: 'accepted',
        itemsPending: false,
        items: t.o.items.map((i) => ({ id: i.id, quantity: i.quantity })),
      });
    });

    // o: /orders, p: picking, O and P: the same once accepted, l: polling,
    // m: /orders with ids on some items only (M once accepted).
    it.each([
      'poOPl',
      'oOpP',
      'oO',
      'lolO',
      'pOol',
      'mpMP',
      'pmMl',
      'ompO',
      'ooOO',
    ])(
      'webhooks and polling in the order %s never change the items',
      async (steps) => {
        const t = await threeLines();
        for (const s of steps) {
          const accepted = s === 'O' || s === 'P' || s === 'M';
          const status = accepted ? 'accepted' : 'placed';
          if (s === 'l') {
            activeOrders = { orders: [t.o], meta: { page_count: 1 } };
            await poll();
          } else if (s.toLowerCase() === 'p')
            await deliverPicking(ca, {
              ...t.o,
              status,
              updated_at_epoch_ms: accepted ? 2_000 : 1_000,
            });
          else await viaOrders(t.o, status, s.toLowerCase() === 'm' ? 2 : 0);
          const co = await waitFor(async () => {
            const row = await channelOrder(ca.id, t.o.id);
            return row?.orderId ? row : null;
          });
          await t.check(Number(co.orderId));
        }
      },
    );

    it('the repair of an order that was doubled: its items and stock come back, others are left alone', async () => {
      const t = await threeLines();
      const other = await twoLines();
      const co = await viaOrders(t.o);
      const orderId = Number(co.orderId);
      await deliverPicking(ca, t.o);
      await t.check(orderId);
      // What the release of 2026-12-23 left behind, and its effect on the order.
      const row = await deliverooOrder(ca.id, t.o.id);
      const snap = row.snapshotJson as { lines: Record<string, unknown>[] };
      await db.execute(
        `UPDATE deliverooorder SET snapshotJson = ?, snapshotVersion = snapshotVersion + 1, upstreamUpdatedMs = 1001 WHERE id = ?`,
        [
          JSON.stringify({
            ...snap,
            lines: [
              ...snap.lines.map((l) => ({ ...l, itemId: null })),
              ...snap.lines,
            ],
          }),
          row.id,
        ],
      );
      await sync().apply(Number(row.id));
      expect((await state(orderId)).items).toHaveLength(6);
      expect(await stock(t.roses)).toBe(-1);

      const sql = readFileSync(
        join(
          __dirname,
          '../prisma/migrations/20261231100000_deliveroo_doubled_items_repair/migration.sql',
        ),
        'utf8',
      );
      expect(sql).toContain('d.`shopId` = 1');
      const repair = () =>
        db.execute(
          sql
            .replace(/^--.*$/gm, '')
            .replace('d.`shopId` = 1', `d.\`shopId\` = ${a.shopId}`)
            .replace(/;\s*$/, ''),
        );
      const before = await deliverooOrder(ca.id, other.o.id);
      expect((await repair()).affectedRows).toBe(1);
      expect((await repair()).affectedRows).toBe(0);
      expect(await deliverooOrder(ca.id, other.o.id)).toEqual(before);
      await sync().retry(new Date(Date.now() + 16 * 60_000));
      const now = await state(orderId);
      expect(now.total).toBe(121);
      expect(now.items.map((i) => i.join()).sort()).toEqual(
        [
          [t.roses.id, 3, 25],
          [t.tulips.id, 2, 10.5],
          [t.roses.id, 1, 25],
        ]
          .map((i) => i.join())
          .sort(),
      );
      expect(await stock(t.roses)).toBe(3);
      expect(await stock(t.tulips)).toBe(6);
      await settled(t.o.id);
    });

    it('a real change still arrives, and a later /orders webhook does not undo it', async () => {
      const t = await threeLines();
      const co = await viaOrders(t.o);
      await deliverPicking(ca, t.o);
      await quiet();
      const next = after(t.o, (i) =>
        i.name === 'Tulips' ? { ...i, quantity: 1 } : i,
      );
      await deliverPicking(ca, next);
      await quiet();
      const want = {
        total: 110.5,
        items: [
          [t.roses.id, 3, 25],
          [t.tulips.id, 1, 10.5],
          [t.roses.id, 1, 25],
        ],
      };
      expect(await state(Number(co.orderId))).toMatchObject(want);
      // Lists the order as it was before the change.
      await viaOrders(t.o, 'accepted');
      await quiet();
      expect(await state(Number(co.orderId))).toMatchObject(want);
      expect(await stock(t.tulips)).toBe(7);
    });

    it('an order that was already cancelled here shows no error when Deliveroo cancels it too', async () => {
      const t = await twoLines();
      const desk = async () =>
        (
          (await r().get('/channels/orders?pageSize=100').set(h(a)).expect(200))
            .body as { data: { orderId: number; lastError: string | null }[] }
        ).data.find((o) => o.orderId === t.orderId);
      await db.execute(
        `UPDATE \`order\` SET status = 'cancelled' WHERE id = ?`,
        [t.orderId],
      );
      await deliverPicking(ca, { ...t.o, status: 'canceled' });
      const co = await waitFor(async () => {
        const row = await channelOrder(ca.id, t.o.id);
        return row?.state === 'cancelled_upstream' ? row : null;
      });
      await new Promise((res) => setTimeout(res, 300));
      expect((await channelOrder(ca.id, t.o.id))?.lastError).toBeNull();
      // A message an earlier release stored is not shown any more.
      await db.execute(`UPDATE channelorder SET lastError = ? WHERE id = ?`, [
        "Cannot cancel an order that is already 'cancelled'",
        co.id as number,
      ]);
      expect((await desk())?.lastError).toBeNull();
      await db.execute(
        `UPDATE \`order\` SET status = 'delivered' WHERE id = ?`,
        [t.orderId],
      );
      expect((await desk())?.lastError).not.toBeNull();
    });

    it('a refusal changes nothing', async () => {
      const t = await twoLines();
      const was = await state(t.orderId);
      amended = [409, { error: { code: 'ORDER_NOT_PICKABLE' } }];
      await reduce(t.url, t.o.items[0].id, 1).expect(409);
      expect(await state(t.orderId)).toEqual(was);
      expect(await stock(t.roses)).toBe(7);
      expect(await timeline(t.orderId)).toEqual([]);
      const row = await deliverooOrder(ca.id, t.o.id);
      expect(row.syncRetryAt).toBeNull();
      expect(row.readBack).toBe(false);
    });

    it('a change made on the Deliveroo tablet arrives by webhook or by polling, at the same moment, and is applied once', async () => {
      const t = await twoLines();
      const next = after(t.o, (i) =>
        i.name === 'Roses' ? { ...i, quantity: 2 } : i,
      );
      const conn = (await app.get(ChannelConnectionsService).findById(ca.id))!;
      const polled = { event: 'order.new', body: { order: next } };
      await Promise.all([
        deliverPicking(ca, next),
        retail.recordPolledOrder(conn, polled),
        deliverPicking(ca, next),
        retail.recordPolledOrder(conn, polled),
      ]);
      await settled(t.o.id);
      await new Promise((res) => setTimeout(res, 300));
      expect((await state(t.orderId)).total).toBe(71);
      expect(await stock(t.roses)).toBe(8);
      const log = await timeline(t.orderId);
      expect(log).toHaveLength(1);
      expect(log[0].actorName).toBe('Deliveroo');
    });

    it('a lost answer is read back: applied if Deliveroo made the change, refused if not, and tried again if it cannot be read', async () => {
      const t = await twoLines();
      const next = after(t.o, (i) =>
        i.name === 'Roses' ? { ...i, quantity: 2 } : i,
      );
      lostAnswer = true;
      orderNow = t.o;
      await reduce(t.url, t.o.items[0].id, 2).expect(409);
      expect((await state(t.orderId)).total).toBe(96);

      orderNow = next;
      await reduce(t.url, t.o.items[0].id, 2).expect(201);
      expect((await state(t.orderId)).total).toBe(71);
      expect(await timeline(t.orderId)).toHaveLength(1);

      const last = after(next, (i) => (i.name === 'Roses' ? null : i));
      orderNow = null;
      const res = await reduce(t.url, next.items[0].id, 0).expect(409);
      expect((res.body as { message: string }).message).toContain(
        'Requital reads the order again',
      );
      expect((await deliverooOrder(ca.id, t.o.id)).readBack).toBe(true);
      orderNow = last;
      await sync().retry(new Date(Date.now() + 61_000));
      expect((await state(t.orderId)).total).toBe(21);
      expect(await stock(t.roses)).toBe(10);
      const row = await deliverooOrder(ca.id, t.o.id);
      expect(row.readBack).toBe(false);
      expect(row.syncRetryAt).toBeNull();
    });

    it('a replacement that is not linked to a product leaves the order as it was, says why, and is applied once it is linked', async () => {
      const t = await twoLines();
      const was = await state(t.orderId);
      const lilies = await t.product('Lilies', 9, false);
      await deliverPicking(
        ca,
        after(t.o, (i) =>
          i.name === 'Tulips' ? t.item(lilies, 'Lilies', 2, 900) : i,
        ),
      );
      await waitFor(async () =>
        (await deliverooOrder(ca.id, t.o.id)).syncError ? true : null,
      );
      expect(await state(t.orderId)).toEqual(was);
      expect(await stock(t.tulips)).toBe(8);
      const panel = await r().get(t.url).set(h(a)).expect(200);
      expect(panel.body).toMatchObject({
        itemsPending: true,
        itemsError:
          'Lilies was added at Deliveroo and is not linked to a product yet. Link it under Marketplaces and this order updates by itself.',
      });
      const listed = await db.query<RowDataPacket[]>(
        `SELECT occurrences FROM channelunmappeditem WHERE shopId = ? AND externalItemId = ?`,
        [a.shopId, `rq-${lilies.id}`],
      );
      expect(listed).toHaveLength(1);
      await db.execute(
        `INSERT INTO channelitemmapping (shopId, provider, externalItemId, productId, externalName) VALUES (?, 'deliveroo', ?, ?, 'x')`,
        [a.shopId, `rq-${lilies.id}`, lilies.id],
      );
      await sync().retry(new Date(Date.now() + 61_000));
      expect((await state(t.orderId)).total).toBe(93);
      expect(await stock(lilies)).toBe(8);
      const done = await r().get(t.url).set(h(a)).expect(200);
      expect(done.body).toMatchObject({
        itemsPending: false,
        itemsError: null,
      });
    });

    it('an order still waiting for a mapping takes the change, and becomes an order when the unknown item is gone', async () => {
      const known = await f.stockedProduct(a, 10, { price: 25 });
      await db.execute(
        `INSERT INTO channelitemmapping (shopId, provider, externalItemId, productId, externalName) VALUES (?, 'deliveroo', ?, ?, 'x')`,
        [a.shopId, `rq-${known.id}`, known.id],
      );
      const line = (plu: string, name: string, quantity: number) =>
        ({
          id: `it-${f.uniq()}`,
          pos_item_id: plu,
          name,
          quantity,
          unit_price: aed(2500),
          total_unit_price: aed(2500),
          discount_amount: aed(0),
          modifiers: [],
        }) as unknown as Item;
      const o = fakeOrder({
        location_id: ca.locationId,
        items: [
          line(`rq-${known.id}`, 'Roses', 2),
          line(`unknown-${f.uniq()}`, 'Mystery', 1),
        ],
        total_price: aed(7500),
        subtotal: aed(7500),
      }) as unknown as Record<string, unknown> & { id: string; items: Item[] };
      await deliverPicking(ca, o);
      expect((await channelOrder(ca.id, o.id)).orderId).toBeNull();
      await deliverPicking(
        ca,
        after(o, (i) => (i.name === 'Mystery' ? null : i)),
      );
      const co = await waitFor(async () => {
        const row = await channelOrder(ca.id, o.id);
        return row.orderId ? row : null;
      });
      expect(await state(Number(co.orderId))).toMatchObject({
        total: 50,
        items: [[known.id, 2, 25]],
      });
      expect(await stock(known)).toBe(8);
      await settled(o.id);
    });

    it('a cancelled order and one from before VAT was captured: history is not rewritten, unknown VAT stays unknown', async () => {
      const t = await twoLines();
      await db.execute(`UPDATE \`order\` SET taxAmount = NULL WHERE id = ?`, [
        t.orderId,
      ]);
      await db.execute(
        `UPDATE orderitem SET taxAmount = NULL, taxRate = NULL, taxClassId = NULL WHERE orderId = ?`,
        [t.orderId],
      );
      const next = after(t.o, (i) =>
        i.name === 'Roses' ? { ...i, quantity: 2 } : i,
      );
      await deliverPicking(ca, next);
      await waitFor(async () =>
        (await state(t.orderId)).total === 71 ? true : null,
      );
      expect(await state(t.orderId)).toMatchObject({
        tax: null,
        lineTax: [null, null],
      });
      await deliverPicking(ca, { ...next, status: 'canceled' });
      await waitFor(async () =>
        (await f.orderRow(t.orderId)).status === 'cancelled' ? true : null,
      );
      await deliverPicking(ca, {
        ...after(next, () => null),
        status: 'canceled',
      });
      await settled(t.o.id);
      expect((await state(t.orderId)).total).toBe(71);
      expect(await stock(t.roses)).toBe(10);
    });

    it('a refund and the sales report use the changed figures', async () => {
      const t = await twoLines();
      amended = [
        200,
        after(
          t.o,
          (i) => (i.name === 'Roses' ? { ...i, quantity: 1 } : null),
          true,
        ),
      ];
      await reduce(t.url, t.o.items[0].id, 1).expect(201);
      const report = await r()
        .get('/reports/product-sales?pageSize=100')
        .set(h(a))
        .expect(200);
      const sold = (report.body as { data: Record<string, unknown>[] }).data;
      expect(sold.find((x) => x.productId === t.roses.id)).toMatchObject({
        totalQuantity: 1,
        totalSalePrice: 25,
      });
      expect(sold.some((x) => x.productId === t.tulips.id)).toBe(false);
      for (const status of ['confirmed', 'preparing', 'delivered'])
        await db.execute(`UPDATE \`order\` SET status = ? WHERE id = ?`, [
          status,
          t.orderId,
        ]);
      const items = await db.query<RowDataPacket[]>(
        `SELECT id FROM orderitem WHERE orderId = ?`,
        [t.orderId],
      );
      // More than the order now holds is refused; the default refund is AED 25.
      const send = (quantity: number) =>
        r()
          .post(`/orders/${t.orderId}/returns`)
          .set(h(a))
          .send({
            reason: 'damaged',
            items: [{ orderItemId: items[0].id, quantity }],
          });
      expect((await send(2)).status).toBe(400);
      const ret = await send(1);
      expect(ret.status).toBe(201);
      expect(Number((ret.body as { refundAmount: string }).refundAmount)).toBe(
        25,
      );
    });
  });

  describe('rider, menu and catalogue webhooks', () => {
    it('a rider event is verified, stored once and shown on the order with the first name only', async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const payload = {
        event: 'rider.status_update',
        body: {
          order_id: o.id,
          riders: [
            {
              full_name: 'Omar Haddad',
              phone_number: '+971500001111',
              status_log: [
                { status: 'rider_assigned', at: new Date().toISOString() },
              ],
            },
          ],
        },
      };
      const guid = `g-rider-${f.runId}-${++gseq}`;
      expect((await platformEvent('riders', payload, { guid })).status).toBe(
        200,
      );
      expect((await platformEvent('riders', payload, { guid })).status).toBe(
        200,
      );
      const stored = await db.query<RowDataPacket[]>(
        `SELECT * FROM deliverooevent WHERE eventId LIKE ?`,
        [`${guid}:%`],
      );
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored[0].summaryJson)).not.toContain(
        '971500001111',
      );
      expect(JSON.stringify(stored[0].summaryJson)).not.toContain('Haddad');
      await drainEvents();
      await waitFor(async () => {
        const d = await deliverooOrder(ca.id, o.id);
        return d?.riderStatus ? d : null;
      });
      const co = await channelOrder(ca.id, o.id);
      const panel = await r()
        .get(`/deliveroo/orders/${co.orderId}`)
        .set(h(a))
        .expect(200);
      seen.push(JSON.stringify(panel.body));
      expect(panel.body.rider).toMatchObject({
        status: 'rider_assigned',
        firstName: 'Omar',
      });
      expect(JSON.stringify(panel.body)).not.toContain('971500001111');
    });

    it('a rider event with a bad signature is refused and not stored', async () => {
      const before = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM deliverooevent`,
      );
      const res = await platformEvent(
        'riders',
        { event: 'rider.status_update', body: { order_id: 'x', riders: [] } },
        { secret: 'wrong' },
      );
      expect(res.status).toBe(401);
      const after = await db.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM deliverooevent`,
      );
      expect(Number(after[0].n)).toBe(Number(before[0].n));
    });

    it('a production rider event for a sandbox order is ignored', async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const guid = `g-prod-${f.runId}-${++gseq}`;
      const res = await platformEvent(
        'riders',
        {
          event: 'rider.status_update',
          body: {
            order_id: o.id,
            riders: [
              {
                full_name: 'Zed',
                status_log: [
                  { status: 'at_restaurant', at: new Date().toISOString() },
                ],
              },
            ],
          },
        },
        { env: 'production', secret: PRODUCTION_SECRET, guid },
      );
      expect(res.status).toBe(200);
      await drainEvents();
      const ev = await waitFor(async () => {
        const row = (
          await db.query<RowDataPacket[]>(
            `SELECT * FROM deliverooevent WHERE eventId LIKE ?`,
            [`${guid}:%`],
          )
        )[0];
        return row && !['received', 'processing'].includes(row.status as string)
          ? row
          : null;
      });
      expect(ev.status).toBe('ignored');
      const d = await deliverooOrder(ca.id, o.id);
      expect(d.riderStatus).toBeNull();
    });

    it('an unknown environment in the URL is a 401', async () => {
      const res = await platformEvent(
        'menu',
        { event: 'menu.upload_result' },
        {
          env: 'staging',
        },
      );
      expect(res.status).toBe(401);
    });
  });

  // ===========================================================================
  describe('catalogue and availability', () => {
    const catalogueState = async () =>
      (
        await db.query<RowDataPacket[]>(
          `SELECT * FROM deliveroocatalogue WHERE connectionId = ?`,
          [ca.id],
        )
      )[0];
    type Doc = {
      catalogue: {
        id: string;
        hero_image: { url: string };
        items: {
          id: string;
          name: { en: string };
          tax_rate: string;
          media?: { media_type: string; media_url: string }[];
        }[];
      };
    };
    // Sync now, whatever the last upload was waiting for.
    async function syncNow() {
      await db.execute(
        `UPDATE deliveroocatalogue SET lastUploadStatus = NULL WHERE connectionId = ?`,
        [ca.id],
      );
      calls.length = 0;
      const res = await r()
        .post(`/deliveroo/connections/${ca.id}/sync`)
        .set(h(a))
        .expect(201);
      return {
        body: res.body,
        doc: calls.find((c) => c.url === UPLOAD_URL)?.body as Doc,
      };
    }
    const site = async () => {
      const ov = await r().get('/deliveroo/overview').set(h(a)).expect(200);
      seen.push(JSON.stringify(ov.body));
      return { ov: ov.body, cat: ov.body.connections[0].catalogue };
    };
    const pathOf = (url: string) => new URL(url).pathname;

    it('Sync now uploads the catalogue to the presigned URL; the success webhook lists the items and pushes availability', async () => {
      await f.stockedProduct(a, 5, { price: 12.5, name: 'Sync roses' });
      calls.length = 0;
      const sync = await r()
        .post(`/deliveroo/connections/${ca.id}/sync`)
        .set(h(a))
        .expect(201);
      seen.push(JSON.stringify(sync.body));
      expect(sync.body).toMatchObject({ uploaded: true, message: null });
      const start = callsTo('/catalogue/uploads');
      expect(start).toHaveLength(1);
      expect(start[0].url).toContain(
        'api-sandbox.developers.deliveroo.com/brands/FAKE-BRAND-R/catalogue/uploads',
      );
      const put = calls.find((c) => c.url === UPLOAD_URL);
      expect(put?.method).toBe('PUT');
      expect(put?.auth).toBeNull();
      const doc = put?.body as {
        version: string;
        catalogue: {
          id: string;
          items: { id: string; plu: string; price_info: { price: number } }[];
        };
      };
      expect(doc.version).toBe('catalogue-upload-v1');
      expect(doc.catalogue.id).toBe(`requital_${a.shopId}`);
      const item = doc.catalogue.items.find((i) => i.price_info.price === 1250);
      expect(item?.id).toMatch(/^rq-\d+$/);
      expect(item?.plu).toBe(item?.id);
      const st = (
        await db.query<RowDataPacket[]>(
          `SELECT * FROM deliveroocatalogue WHERE connectionId = ?`,
          [ca.id],
        )
      )[0];
      expect(st.lastUploadStatus).toBe('uploaded');
      // The pushed item maps back to its product for incoming orders.
      const map = await db.query<RowDataPacket[]>(
        `SELECT productId FROM channelitemmapping WHERE shopId = ? AND provider = 'deliveroo' AND externalItemId = ?`,
        [a.shopId, item?.id ?? ''],
      );
      expect(map).toHaveLength(1);
      calls.length = 0;
      expect(
        (
          await platformEvent('catalogue', {
            event: 'catalogue_upload',
            body: {
              brand_id: 'FAKE-BRAND-R',
              upload_id: st.lastUploadId,
              status: 'success',
            },
          })
        ).status,
      ).toBe(200);
      await drainEvents();
      await waitFor(() =>
        Promise.resolve(calls.some((c) => c.url.endsWith('/listings'))),
      );
      // Availability waits until Deliveroo has processed the listing.
      const listed = await waitFor(async () => {
        const s = await catalogueState();
        return s.lastListingId ? s : null;
      });
      expect(callsTo('/item_unavailabilities/')).toHaveLength(0);
      await platformEvent('catalogue', {
        event: 'update_catalogue_listing',
        update_catalogue_listing_id: listed.lastListingId,
        status: 'success',
      });
      await drainEvents();
      await waitFor(() =>
        Promise.resolve(
          calls.some((c) => c.url.includes('/item_unavailabilities/')),
        ),
      );
      const listings = calls.filter((c) => c.url.endsWith('/listings'));
      expect(listings).toHaveLength(1);
      expect(listings[0].body).toMatchObject({
        version: 'catalogue-listing-v1',
        site_ids: [ca.locationId],
      });
      const unav = calls.filter((c) =>
        c.url.includes('/item_unavailabilities/'),
      );
      expect(unav.length).toBeGreaterThanOrEqual(1);
      expect(unav[0].method).toBe('PATCH');
      expect((unav[0].body as { version: string }).version).toBe(
        'unavailabilities-v1',
      );
    });

    it('availability is sent in batches of 500', async () => {
      const spy = jest.spyOn(retail, 'buildItems').mockResolvedValue({
        items: [
          {
            productId: 1,
            variantId: null,
            name: 'x',
            description: null,
            priceMinor: 100,
            barcode: null,
            taxRate: '5.0',
            image: null,
          },
        ],
        skipped: [],
        availability: new Map(
          Array.from({ length: 1100 }, (_, i) => [`rq-${i + 1}`, i % 2 === 0]),
        ),
      });
      try {
        const conn = (await app
          .get(ChannelConnectionsService)
          .findById(ca.id))!;
        await db.execute(
          `UPDATE deliveroocatalogue SET lastUploadStatus = NULL WHERE connectionId = ?`,
          [ca.id],
        );
        await retail.syncConnection(conn, true);
        // Accepted, and every item of the mock listed: only availability is left.
        const ids = Array.from({ length: 1100 }, (_, i) => ({
          id: `rq-${i + 1}`,
        }));
        await db.execute(
          `UPDATE deliveroocatalogue SET lastUploadStatus = 'success', sentItemsJson = ?, lastListingHash = NULL, lastListingStatus = NULL WHERE connectionId = ?`,
          [JSON.stringify(ids), ca.id],
        );
        await retail.syncConnection(conn, false);
        await db.execute(
          `UPDATE deliveroocatalogue SET lastListingStatus = 'success' WHERE connectionId = ?`,
          [ca.id],
        );
        calls.length = 0;
        const res = await retail.syncConnection(conn, false);
        expect(res).toMatchObject({ uploaded: false, availability: true });
        const unav = calls.filter((c) =>
          c.url.includes('/item_unavailabilities/'),
        );
        expect(
          unav.map(
            (c) =>
              (c.body as { item_unavailabilities: unknown[] })
                .item_unavailabilities.length,
          ),
        ).toEqual([500, 500, 100]);
        // Nothing changed: no second push.
        calls.length = 0;
        await retail.syncConnection(conn, false);
        expect(
          calls.filter((c) => c.url.includes('/item_unavailabilities/')),
        ).toHaveLength(0);
      } finally {
        spy.mockRestore();
      }
    });

    it('every product goes with its own tax rate; one Deliveroo would refuse is left out and the merchant is told why', async () => {
      const cls = async (rate: string, type: string) =>
        (
          await db.execute(
            `INSERT INTO taxclass (shopId, name, rate, type, isDefault, updatedAt) VALUES (?, ?, ?, ?, 0, ?)`,
            [a.shopId, `T${rate}-${f.uniq()}`, rate, type, new Date()],
          )
        ).insertId;
      const zero = await f.stockedProduct(a, 5, {
        price: 10,
        name: 'Zero rated card',
      });
      const odd = await f.stockedProduct(a, 5, {
        price: 10,
        name: 'Fifteen percent vase',
      });
      const plain = await f.stockedProduct(a, 5, {
        price: 10,
        name: 'Default rate roses',
      });
      await db.execute(
        `UPDATE taxclass SET rate = 5, type = 'standard' WHERE shopId = ? AND isDefault = 1`,
        [a.shopId],
      );
      await db.execute(`UPDATE product SET taxClassId = ? WHERE id = ?`, [
        await cls('0.00', 'zero'),
        zero.id,
      ]);
      await db.execute(`UPDATE product SET taxClassId = ? WHERE id = ?`, [
        await cls('15.00', 'standard'),
        odd.id,
      ]);
      const { body: res, doc } = await syncNow();
      expect(res).toMatchObject({ uploaded: true, message: null, skipped: 1 });
      const rate = (id: number) =>
        doc.catalogue.items.find((i) => i.id === `rq-${id}`)?.tax_rate;
      expect(rate(zero.id)).toBe('0.0');
      expect(rate(plain.id)).toBe('5.0');
      expect(rate(odd.id)).toBeUndefined();
      expect((await site()).cat.skipped).toEqual({
        total: 1,
        items: [
          {
            productId: odd.id,
            name: 'Fifteen percent vase',
            reason:
              "Its tax rate is 15%, but Deliveroo only accepts 0% or 5% in the UAE. Change the product's tax class.",
          },
        ],
      });
      await db.execute(`UPDATE product SET status = 'Draft' WHERE id = ?`, [
        odd.id,
      ]);
    });

    it('sends prices with VAT for a shop whose prices exclude it, and such an order is not a price mismatch', async () => {
      await db.execute(
        `UPDATE taxclass SET rate = 5, type = 'standard' WHERE shopId = ? AND isDefault = 1`,
        [a.shopId],
      );
      const p = await f.stockedProduct(a, 5, { price: 99.99 });
      const price = async () => {
        const { doc } = await syncNow();
        return JSON.stringify(
          doc.catalogue.items.find((i) => i.id === `rq-${p.id}`),
        );
      };
      const mismatch = async (minor: number) => {
        const o = await pickingOrder(a, ca);
        Object.assign(o.items[0], {
          unit_price: aed(minor),
          menu_unit_price: aed(minor),
          total_price: aed(minor * 3),
        });
        await deliverPicking(ca, o);
        return (await channelOrder(ca.id, o.id)).priceMismatch as unknown;
      };
      await db.execute(`UPDATE shop SET taxInclusive = 1 WHERE id = ?`, [
        a.shopId,
      ]);
      expect(await price()).toContain('9999');
      expect(await mismatch(2500)).toBeNull();
      await db.execute(`UPDATE shop SET taxInclusive = 0 WHERE id = ?`, [
        a.shopId,
      ]);
      try {
        // 99.99 + 5% = 104.9895, so 104.99.
        const sent = await price();
        expect(sent).toContain('10499');
        expect(sent).not.toContain('9999');
        expect(await mismatch(2625)).toBeNull();
        expect(await mismatch(2500)).toHaveLength(1);
      } finally {
        await db.execute(`UPDATE shop SET taxInclusive = 1 WHERE id = ?`, [
          a.shopId,
        ]);
      }
    });

    it('sends each main photo as a signed, public 1920x1080 JPEG made from the WebP', async () => {
      const webp = await sharp({
        create: { width: 700, height: 900, channels: 3, background: '#aa0000' },
      })
        .webp()
        .toBuffer();
      const up = await r()
        .post('/products/upload')
        .set(h(a))
        .attach('file', webp, 'roses.webp')
        .expect(201);
      const src = up.body.url as string;
      expect(src).toMatch(/\.webp$/);
      const p = await f.stockedProduct(a, 5, { price: 10, name: 'WebP roses' });
      await db.execute(`UPDATE product SET thumbnail = ? WHERE id = ?`, [
        src,
        p.id,
      ]);
      const { doc } = await syncNow();
      const media = doc.catalogue.items.find(
        (i) => i.id === `rq-${p.id}`,
      )?.media;
      expect(media).toHaveLength(1);
      expect(media![0].media_type).toBe('main_image');
      expect(media![0].media_url).toMatch(/^https:\/\/api\..+\.jpg$/);
      const path = pathOf(media![0].media_url);
      const img = await r()
        .get(path)
        .buffer(true)
        .parse((res, cb) => {
          const parts: Buffer[] = [];
          res.on('data', (d: Buffer) => parts.push(d));
          res.on('end', () => cb(null, Buffer.concat(parts)));
        });
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toBe('image/jpeg');
      expect(await sharp(img.body as Buffer).metadata()).toMatchObject({
        format: 'jpeg',
        width: 1920,
        height: 1080,
      });
      const head = await r().head(path).expect(200);
      expect(head.headers.etag).toBe(img.headers.etag);
      // A made-up signature, another product's id and a changed photo: 404.
      await r()
        .get(path.replace(/-[0-9a-f]{32}/, `-${'0'.repeat(32)}`))
        .expect(404);
      await r()
        .get(path.replace(`/${p.id}-`, `/${p.id + 1}-`))
        .expect(404);
      await db.execute(`UPDATE product SET thumbnail = '' WHERE id = ?`, [
        p.id,
      ]);
      await r().get(path).expect(404);
      // No photo: the product still goes, without media.
      const again = await syncNow();
      expect(
        again.doc.catalogue.items.find((i) => i.id === `rq-${p.id}`),
      ).not.toHaveProperty('media');
      // A photo that belongs to another shop is never served.
      await db.execute(`UPDATE product SET thumbnail = ? WHERE id = ?`, [
        src.replace(`/${a.shopId}/`, `/${b.shopId}/`),
        p.id,
      ]);
      const foreign = (await syncNow()).doc.catalogue.items.find(
        (i) => i.id === `rq-${p.id}`,
      )!.media![0].media_url;
      await r().get(pathOf(foreign)).expect(404);
      await db.execute(`UPDATE product SET thumbnail = '' WHERE id = ?`, [
        p.id,
      ]);
    });

    it('has a cover image from the start; the merchant can upload one and go back', async () => {
      const first = await syncNow();
      const def = first.doc.catalogue.hero_image.url;
      const got = await r().get(pathOf(def)).expect(200);
      expect(await sharp(got.body as Buffer).metadata()).toMatchObject({
        format: 'jpeg',
        width: 1920,
        height: 1080,
      });
      expect((await site()).ov.cover).toEqual({
        path: pathOf(def),
        isDefault: true,
      });
      const png = (w: number, hgt: number) =>
        sharp({
          create: { width: w, height: hgt, channels: 3, background: '#113355' },
        })
          .png()
          .toBuffer();
      const small = await r()
        .post('/deliveroo/cover-image')
        .set(h(a))
        .attach('file', await png(1200, 675), 'c.png')
        .expect(400);
      expect(small.body.message).toContain(
        'at least 1920 x 1080 pixels. This one is 1200 x 675',
      );
      await r()
        .post('/deliveroo/cover-image')
        .set(h(a))
        .attach('file', Buffer.from('<svg/>'), 'c.png')
        .expect(400);
      const up = await r()
        .post('/deliveroo/cover-image')
        .set(h(a))
        .attach('file', await png(2400, 1600), 'c.png')
        .expect(201);
      expect(up.body).toEqual({
        path: expect.stringMatching(
          new RegExp(`^/uploads/channels/${a.shopId}/[0-9a-f-]+\\.jpg$`),
        ) as string,
        isDefault: false,
      });
      const mine = await syncNow();
      expect(pathOf(mine.doc.catalogue.hero_image.url)).toBe(up.body.path);
      // Shop b still has its own.
      const other = await r().get('/deliveroo/overview').set(h(b)).expect(200);
      expect(other.body.cover.isDefault).toBe(true);
      const back = await r()
        .delete('/deliveroo/cover-image')
        .set(h(a))
        .expect(200);
      expect(back.body).toEqual({ path: pathOf(def), isDefault: true });
    });

    it('a catalogue row with the old hyphen id is sent with the new one', async () => {
      await db.execute(
        `UPDATE deliveroocatalogue SET catalogueId = ? WHERE connectionId = ?`,
        [`requital-${a.shopId}`, ca.id],
      );
      expect((await syncNow()).doc.catalogue.id).toBe(`requital_${a.shopId}`);
      expect((await catalogueState()).catalogueId).toBe(`requital_${a.shopId}`);
    });

    it("shows Deliveroo's rejection, warnings and listing errors in plain language with the product name", async () => {
      const { doc } = await syncNow();
      const item = doc.catalogue.items[1];
      const answer = async (payload: Record<string, unknown>) => {
        const guid = `g-cat-${f.runId}-${++gseq}`;
        expect(
          (await platformEvent('catalogue', payload, { guid })).status,
        ).toBe(200);
        await drainEvents();
        await waitFor(
          async () =>
            (
              await db.query<RowDataPacket[]>(
                `SELECT id FROM deliverooevent WHERE eventId LIKE ? AND status = 'processed'`,
                [`${guid}:%`],
              )
            )[0],
        );
        return (await site()).cat as {
          lastUploadStatus: string;
          lastError: string | null;
          problems: { name: string | null; message: string }[];
        };
      };
      const st = await catalogueState();
      const rejected = await answer({
        event: 'catalogue_upload',
        brand_id: 'FAKE-BRAND-R',
        upload_id: st.lastUploadId,
        catalogue_id: '',
        status: 'external_error',
        error_messages: [
          'catalogue: (hero_image: (url: cannot be blank.); items: (1: (tax_rate: cannot be blank.)))',
        ],
      });
      expect(rejected.lastUploadStatus).toBe('external_error');
      expect(rejected.lastError).toBe(
        'Deliveroo did not accept the catalogue. See what to fix below.',
      );
      expect(rejected.problems).toEqual([
        {
          productId: null,
          name: null,
          message:
            'The cover image is missing. Upload another cover image, then sync again.',
        },
        {
          productId: Number(item.id.split('-')[1]),
          name: item.name.en,
          message:
            "The tax rate is missing. Check the product's tax class, then sync again.",
        },
      ]);

      // Accepted with a warning, then the listing is refused.
      const next = await syncNow();
      expect((await site()).cat.problems).toEqual([]);
      const st2 = await catalogueState();
      await db.execute(
        `UPDATE deliveroocatalogue SET lastListingHash = NULL, lastListingStatus = NULL WHERE connectionId = ?`,
        [ca.id],
      );
      const accepted = await answer({
        event: 'catalogue_upload',
        upload_id: st2.lastUploadId,
        status: 'success',
        warnings: [
          {
            warning_type: 'image_download_warning',
            value: next.doc.catalogue.hero_image.url,
            message: 'failed to download image',
          },
        ],
      });
      expect(accepted.lastError).toBeNull();
      expect(accepted.problems[0].message).toContain(
        'Deliveroo could not load the cover image',
      );
      const li = await waitFor(
        async () => (await catalogueState()).lastListingId as string | null,
      );
      const listing = await answer({
        event: 'update_catalogue_listing',
        update_catalogue_listing_id: li,
        status: 'external_error',
        error_messages: [`could not find item_ids: ${item.id}`],
      });
      expect(listing.lastError).toContain('the list of products to show');
      expect(listing.problems[0]).toMatchObject({
        name: item.name.en,
        message: `Deliveroo said: could not find item_ids: ${item.name.en}.`,
      });
    });

    it('a refused listing (3 a day) is not repeated every sync', async () => {
      await syncNow();
      await db.execute(
        `UPDATE deliveroocatalogue SET lastUploadStatus = 'success', lastListingHash = NULL, lastListingStatus = NULL WHERE connectionId = ?`,
        [ca.id],
      );
      listingStatus = 429;
      const conn = (await app.get(ChannelConnectionsService).findById(ca.id))!;
      calls.length = 0;
      expect((await retail.syncConnection(conn)).message).toContain(
        'only 3 product list changes a day',
      );
      await retail.syncConnection(conn);
      expect(callsTo('/listings')).toHaveLength(1);
      expect(callsTo('/item_unavailabilities/')).toHaveLength(0);
    });
  });

  // ===========================================================================
  describe('sandbox and production are never mixed', () => {
    it('a shop not in sandbox mode is refused on the sandbox URLs and nothing is called', async () => {
      const c = await f.setupShop('dlr-c');
      await flags(c, true);
      const cc = await connectRetail(c);
      await flags(c, false);
      const o = await pickingOrder(c, cc);
      calls.length = 0;
      const res = await deliverPicking(cc, o);
      expect(res.res.status).toBe(401);
      expect(await channelOrder(cc.id, o.id)).toBeUndefined();
      expect(calls).toHaveLength(0);
      // Its own staff cannot sync it either (no live environment).
      const sync = await r()
        .post(`/deliveroo/connections/${cc.id}/sync`)
        .set(h(c))
        .expect(201);
      expect(sync.body.message).toBe('Deliveroo is not live yet for this shop');
      expect(calls).toHaveLength(0);
    });

    it('the platform switch picks the production hosts and credentials only for a shop not in sandbox mode', async () => {
      const bound = (shopId: number) =>
        ({ shopId, credentials: null }) as unknown as Parameters<
          DeliverooChannelProvider['session']
        >[0];
      const c = await f.setupShop('dlr-p');
      await flags(c, false);
      await expect(provider.session(bound(c.shopId))).rejects.toThrow(
        'Deliveroo is not live yet for this shop',
      );
      process.env.DELIVEROO_ENVIRONMENT = 'production';
      try {
        const live = await provider.session(bound(c.shopId));
        expect(live.env).toBe('production');
        expect(live.bases.apiBase).toBe('https://api.developers.deliveroo.com');
        expect(live.creds.clientId).toBe(PRODUCTION_CLIENT_ID);
        // A sandbox shop stays in the sandbox whatever the switch says.
        const sb = await provider.session(bound(a.shopId));
        expect(sb.env).toBe('sandbox');
        expect(sb.bases.apiBase).toBe(
          'https://api-sandbox.developers.deliveroo.com',
        );
        expect(sb.creds.clientId).toBe(SANDBOX_CLIENT_ID);
        // And its orders are refused on the production URL.
        const o = await pickingOrder(a, ca);
        const res = await deliverPicking(ca, o, {
          path: '/channels/deliveroo/production/picking',
          secret: PRODUCTION_SECRET,
        });
        expect(res.res.status).toBe(401);
        expect(await channelOrder(ca.id, o.id)).toBeUndefined();
      } finally {
        delete process.env.DELIVEROO_ENVIRONMENT;
      }
    });
  });

  // ===========================================================================
  describe('tenant isolation', () => {
    it("another shop cannot read, amend or sync a shop's Deliveroo order or connection", async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      const co = await channelOrder(ca.id, o.id);
      await r().get(`/deliveroo/orders/${co.orderId}`).set(h(b)).expect(404);
      await r()
        .post(`/deliveroo/orders/${co.orderId}/items`)
        .set(h(b))
        .send({ amendments: [{ itemId: o.items[0].id, finalQuantity: 0 }] })
        .expect(404);
      await r()
        .get(
          `/deliveroo/orders/${co.orderId}/items/${o.items[0].id}/substitutions`,
        )
        .set(h(b))
        .expect(404);
      await r()
        .post(`/deliveroo/connections/${ca.id}/sync`)
        .set(h(b))
        .expect(404);
      const ov = await r().get('/deliveroo/overview').set(h(b)).expect(200);
      seen.push(JSON.stringify(ov.body));
      expect(ov.body.connections.map((c: { id: number }) => c.id)).toEqual([
        cb.id,
      ]);
    });

    it("an order event with shop a's location signed for the sandbox never reaches shop b", async () => {
      const o = await pickingOrder(a, ca);
      await deliverPicking(ca, o);
      expect(await channelOrder(cb.id, o.id)).toBeUndefined();
    });
  });

  // ===========================================================================
  describe('Retail Platform Suite endpoints only', () => {
    // One Deliveroo connection per outlet, so each case gets its own shop.
    async function addRetail(brand: string) {
      const shop = await f.setupShop(`dlr-x${++gseq}`);
      await flags(shop, true);
      const locationId = `FAKE-LOC-${f.uniq()}`;
      const created = await r()
        .post('/channels/connections')
        .set(h(shop))
        .send({
          outletId: shop.outletId,
          provider: DELIVEROO_PROVIDER,
          apiSuite: 'retail',
          externalLocationId: locationId,
          externalBrandId: brand,
        })
        .expect(201);
      const id = body<{ id: number }>(created).id;
      await r()
        .post(
          `/platform-admin/shops/${shop.shopId}/channel-connections/${id}/verify-location`,
        )
        .set('Cookie', platform.cookie)
        .set('X-CSRF-Token', platform.csrf)
        .send({
          externalLocationId: locationId,
          externalBrandId: brand,
          externalSiteId: null,
        })
        .expect(201);
      return { id, locationId, shop };
    }
    const turnOn = (shop: W5Shop, id: number) =>
      r()
        .post(`/channels/connections/${id}/enabled`)
        .set(h(shop))
        .send({ enabled: true });
    const bound = async (id: number) =>
      app
        .get(ChannelConnectionsService)
        .bind((await app.get(ChannelConnectionsService).findById(id))!);

    it('Turn on tests the connection with Get Site Brand ID for the location, never the Order API', async () => {
      const c = await addRetail('FAKE-BRAND-R');
      calls.length = 0;
      await turnOn(c.shop, c.id).expect(201);
      expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
        `GET https://api-sandbox.developers.deliveroo.com/site/v1/restaurant_locations/${c.locationId}`,
      ]);
    });

    it('a brand id that is not the site brand, an unknown site and a 403 are clear refusals', async () => {
      const wrong = await addRetail('OTHER-BRAND');
      const res = await turnOn(wrong.shop, wrong.id).expect(400);
      expect(res.body.message).toContain(
        'belongs to brand FAKE-BRAND-R, not the brand id saved for this location',
      );
      siteStatus = 404;
      const gone = await addRetail('FAKE-BRAND-R');
      expect(
        (await turnOn(gone.shop, gone.id).expect(400)).body.message,
      ).toContain('Deliveroo could not find site');
      siteStatus = 403;
      const denied = await addRetail('FAKE-BRAND-R');
      const msg = (await turnOn(denied.shop, denied.id).expect(400)).body
        .message as string;
      expect(msg).toContain(
        "this endpoint is not included in the Deliveroo API suite Requital's credentials are enabled for",
      );
      expect(msg).not.toMatch(/Deliveroo answered 403/);
    });

    it('order status read-back and polling use the Picking API; Order API steps are refused without a call', async () => {
      const conn = await bound(ca.id);
      expect(await provider.fetchOrderStatus(conn, 'ae:read-1')).toEqual({
        status: 'accepted',
        externalStatus: 'accepted',
      });
      activeOrders = {
        orders: [
          fakeOrder({
            id: 'ae:active-1',
            location_id: ca.locationId,
            status: 'placed',
          }),
        ],
        meta: { page: 0, page_count: 1 },
      };
      const polled = await provider.listOpenOrders(conn);
      expect(polled.map((e) => e.eventId)).toEqual(['poll:ae:active-1:placed']);
      const before = calls.length;
      expect((await provider.markReady(conn, 'ae:read-1')).ok).toBe(false);
      expect(
        (await provider.confirmScheduledOrder(conn, 'ae:read-1')).message,
      ).toContain('Partner Platform Order API');
      expect(
        (
          await provider.setItemAvailability(conn, [
            { externalItemId: 'x', available: false },
          ])
        ).ok,
      ).toBe(false);
      expect(calls.length).toBe(before);
      expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
        'GET https://api-sandbox.developers.deliveroo.com/picking/v2/orders/ae%3Aread-1',
        `GET https://api-sandbox.developers.deliveroo.com/picking/v1/sites/${ca.locationId}/orders/active?page=0&per_page=50`,
      ]);
    });

    it('a 403 from a Picking call reads as "not in the suite", not as bad credentials', async () => {
      acceptStatus = 403;
      const conn = await bound(ca.id);
      const res = await provider.acceptOrder(conn, 'ae:forbidden-1');
      expect(res.ok).toBe(false);
      expect(res.message).toContain('not included in the Deliveroo API suite');
    });

    // Runs after every other test in this file: across the whole Retail flow
    // (Turn on, Picking orders, accept, reject, item changes, substitutions,
    // catalogue upload, listings, availability, status read-back, polling)
    // nothing was sent to the Partner Platform Order or Menu API.
    it('no request of the whole Retail flow went to a Partner Platform endpoint', () => {
      expect(allCalls.length).toBeGreaterThan(10);
      const partner = allCalls.filter((c) =>
        /\/(order|menu)\/v\d\//.test(new URL(c.url).pathname),
      );
      expect(partner).toEqual([]);
    });
  });

  // ===========================================================================
  describe('the record of webhook calls', () => {
    const PLAIN_401 = { message: 'Unauthorized', statusCode: 401 };
    let log: DeliverooWebhookLogService;
    let type = ''; // marks this test's own calls in the shared table
    let n = 0;
    beforeEach(() => {
      log = app.get(DeliverooWebhookLogService);
      (log as unknown as { slots: Map<string, unknown> }).slots.clear();
      type = `event/t-${f.runId}-${++n}`;
    });
    afterEach(() => {
      delete process.env.DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET;
      log.now = () => Date.now();
    });

    const rows = async (t = type) => {
      await log.settled();
      return db.query<RowDataPacket[]>(
        `SELECT * FROM deliveroowebhookcall WHERE payloadType = ? ORDER BY id`,
        [t],
      );
    };
    const signed = (
      raw: string,
      secret = SANDBOX_SECRET,
      guid = `g-c-${f.runId}-${++gseq}`,
    ): Record<string, string> => ({
      ...deliverooHeaders(secret, guid, raw),
      'x-deliveroo-payload-type': type,
    });
    const without = (h: Record<string, string>, k: string) => {
      const { [k]: _gone, ...rest } = h;
      void _gone;
      return rest;
    };
    const RIDER = '{"note":"PRIVATE-CUSTOMER-TEXT"}';
    const order = (location: string) =>
      JSON.stringify({ event: 'order.new', order: { location_id: location } });

    const cases: [string, string, () => Promise<request.Response>][] = [
      [
        'missing_signature',
        'riders',
        () =>
          post(
            '/channels/deliveroo/sandbox/riders',
            RIDER,
            without(signed(RIDER), 'x-deliveroo-hmac-sha256'),
          ),
      ],
      [
        'missing_sequence',
        'picking',
        () =>
          post(
            '/channels/deliveroo/sandbox/picking',
            RIDER,
            without(signed(RIDER), 'x-deliveroo-sequence-guid'),
          ),
      ],
      [
        'bad_signature_format',
        'menu',
        () =>
          post('/channels/deliveroo/sandbox/menu', RIDER, {
            ...signed(RIDER),
            'x-deliveroo-hmac-sha256': 'not-hex',
          }),
      ],
      [
        'signature_mismatch',
        'riders',
        () =>
          post(
            '/channels/deliveroo/sandbox/riders',
            RIDER,
            signed(RIDER, 'some-other-secret'),
          ),
      ],
      [
        'signature_mismatch',
        'orders',
        () => {
          const raw = order(ca.locationId);
          return post(
            '/channels/deliveroo/sandbox/orders',
            raw,
            signed(raw, 'some-other-secret'),
          );
        },
      ],
      [
        'no_secret',
        'catalogue',
        async () => {
          delete process.env.DELIVEROO_SANDBOX_WEBHOOK_SECRET;
          try {
            return await post(
              '/channels/deliveroo/sandbox/catalogue',
              RIDER,
              signed(RIDER),
            );
          } finally {
            process.env.DELIVEROO_SANDBOX_WEBHOOK_SECRET = SANDBOX_SECRET;
          }
        },
      ],
      [
        'bad_json',
        'riders',
        () => {
          const raw = '{"note": PRIVATE-CUSTOMER-TEXT';
          return post('/channels/deliveroo/sandbox/riders', raw, signed(raw));
        },
      ],
      [
        'too_big',
        'picking',
        () => {
          const raw = JSON.stringify({ x: 'y'.repeat(2_000_000) });
          return post('/channels/deliveroo/sandbox/picking', raw, signed(raw));
        },
      ],
      [
        'empty_body',
        'riders',
        () =>
          post('/channels/deliveroo/sandbox/riders', RIDER, {
            ...signed(RIDER),
            'content-type': 'text/plain',
          }),
      ],
      [
        'unknown_environment',
        'riders',
        () => post('/channels/deliveroo/staging/riders', RIDER, signed(RIDER)),
      ],
      [
        'no_location',
        'orders',
        () => post('/channels/deliveroo/sandbox/orders', RIDER, signed(RIDER)),
      ],
      [
        'unknown_location',
        'orders',
        () => {
          const raw = order('NOBODY-HAS-THIS');
          return post('/channels/deliveroo/sandbox/orders', raw, signed(raw));
        },
      ],
      [
        'wrong_environment',
        'orders',
        () => {
          const raw = order(ca.locationId);
          return post(
            '/channels/deliveroo/production/orders',
            raw,
            signed(raw, PRODUCTION_SECRET),
          );
        },
      ],
    ];
    it.each(cases)(
      'refused, %s on %s: recorded without its content, and answered with the plain 401',
      async (reason, address, call) => {
        const res = await call();
        expect(res.status).toBe(401);
        expect(res.body).toEqual(PLAIN_401);
        expect(res.headers['retry-after']).toBeUndefined();
        const [row, ...more] = await rows();
        expect(more).toEqual([]);
        expect(row).toMatchObject({
          address,
          reason,
          statusCode: 401,
          payloadType: type,
          secretLabel: null,
          repeats: 0,
        });
        expect(Boolean(row.accepted)).toBe(false);
        expect(Number(row.bodyBytes)).toBeGreaterThan(0);
        const stored = JSON.stringify(row);
        expect(stored).not.toMatch(/PRIVATE|g-c-|NOBODY|not-hex/);
        expect(stored).not.toContain(ca.locationId);
        for (const s of SECRETS) expect(stored).not.toContain(s);
      },
    );

    it('rate limited: the same plain 401, recorded', async () => {
      process.env.THROTTLE_IN_TESTS = '1';
      try {
        const answers: request.Response[] = [];
        for (let i = 0; i < 10; i++)
          answers.push(
            ...(await Promise.all(
              Array.from({ length: 25 }, () =>
                post('/channels/deliveroo/production/menu', RIDER, {
                  'content-type': 'application/json',
                  'x-deliveroo-payload-type': type,
                }),
              ),
            )),
          );
        for (const res of answers) {
          expect(res.status).toBe(401);
          expect(res.body).toEqual(PLAIN_401);
          expect(res.headers['retry-after']).toBeUndefined();
        }
      } finally {
        delete process.env.THROTTLE_IN_TESTS;
      }
      expect((await rows()).map((x) => String(x.reason))).toContain(
        'rate_limited',
      );
    });

    it('a server error keeps its 500 and is recorded as such', async () => {
      const spy = jest
        .spyOn(retail, 'receiveEvent')
        .mockRejectedValueOnce(new Error('PRIVATE-CUSTOMER-TEXT'));
      const res = await post(
        '/channels/deliveroo/sandbox/riders',
        RIDER,
        signed(RIDER),
      );
      spy.mockRestore();
      expect(res.status).toBe(500);
      const [row] = await rows();
      expect(row).toMatchObject({ reason: 'server_error', statusCode: 500 });
      expect(JSON.stringify(row)).not.toContain('PRIVATE');
    });

    it('a payload type that is not a plain name is not stored', async () => {
      const before = await rows('(not readable)');
      await post('/channels/deliveroo/sandbox/riders', RIDER, {
        ...signed(RIDER, 'some-other-secret'),
        'x-deliveroo-payload-type': 'jane@example.com +971500000000',
      });
      const after = await rows('(not readable)');
      expect(after.length).toBe(before.length + 1);
    });

    it('an accepted call records its address and the secret, orders and picking apart', async () => {
      for (const address of ['orders', 'picking']) {
        const raw = JSON.stringify({
          event: 'order.status_update',
          order: await pickingOrder(a, ca),
        });
        const res = await post(
          `/channels/deliveroo/sandbox/${address}`,
          raw,
          signed(raw),
        );
        expect(res.status).toBe(200);
      }
      const got = await rows();
      expect(got.map((x) => [x.address, x.secretLabel, x.reason])).toEqual([
        ['orders', 'sandbox', null],
        ['picking', 'sandbox', null],
      ]);
      expect(
        got.every((x) => Boolean(x.accepted) && x.statusCode === 200),
      ).toBe(true);
    });

    it('the test secret counts on sandbox addresses once it is set, never on production ones', async () => {
      const raw = JSON.stringify({
        event: 'order.status_update',
        order: await pickingOrder(a, ca),
      });
      const send = async () => [
        (
          await post(
            '/channels/deliveroo/sandbox/riders',
            RIDER,
            signed(RIDER, TEST_SECRET),
          )
        ).status,
        (
          await post(
            '/channels/deliveroo/sandbox/picking',
            raw,
            signed(raw, TEST_SECRET),
          )
        ).status,
      ];
      expect(await send()).toEqual([401, 401]);
      process.env.DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET = TEST_SECRET;
      expect(await send()).toEqual([200, 200]);
      for (const kind of ['riders', 'menu', 'catalogue', 'orders', 'picking'])
        expect(
          (
            await post(
              `/channels/deliveroo/production/${kind}`,
              raw,
              signed(raw, TEST_SECRET),
            )
          ).status,
        ).toBe(401);
      // The sandbox secret still works beside it.
      expect(
        (await post('/channels/deliveroo/sandbox/riders', RIDER, signed(RIDER)))
          .status,
      ).toBe(200);
      const got = await rows();
      expect(
        got
          .filter((x) => Boolean(x.accepted))
          .map((x) => [x.environment, x.address, x.secretLabel]),
      ).toEqual([
        ['sandbox', 'riders', 'test'],
        ['sandbox', 'picking', 'test'],
        ['sandbox', 'riders', 'sandbox'],
      ]);
      expect(
        got.filter((x) => x.environment === 'production' && x.accepted),
      ).toEqual([]);
    });

    it('a flood stores a few rows a minute and counts the rest', async () => {
      const flood = () =>
        Promise.all(
          Array.from({ length: 40 }, () =>
            post(
              '/channels/deliveroo/sandbox/catalogue',
              RIDER,
              signed(RIDER, 'some-other-secret'),
            ),
          ),
        );
      const t = Date.now();
      log.now = () => t;
      await flood();
      await log.settled();
      await log.flushAll();
      let got = await rows();
      expect(got).toHaveLength(REFUSED_ROWS_PER_MINUTE);
      expect(got.reduce((x, g) => x + Number(g.repeats), 0)).toBe(
        40 - REFUSED_ROWS_PER_MINUTE,
      );
      // The next minute's first calls arrive together: still the same cap.
      log.now = () => t + 61_000;
      await flood();
      got = await rows();
      expect(got).toHaveLength(2 * REFUSED_ROWS_PER_MINUTE);
    });

    it('keeps the newest rows of each kind, so refusals never push out accepted calls', async () => {
      const add = (accepted: number, count: number, at: Date) =>
        db.execute(
          `INSERT INTO deliveroowebhookcall (accepted, environment, address, statusCode, payloadType, receivedAt)
           VALUES ${Array(count).fill("(?, 'sandbox', 'riders', 200, ?, ?)").join(',')}`,
          Array.from({ length: count }).flatMap(() => [accepted, type, at]),
        );
      await add(1, 3, new Date());
      await add(1, 1, new Date(Date.now() - 15 * 24 * 60 * 60_000));
      await add(0, KEPT_ROWS + 20, new Date());
      await log.prune();
      const got = await rows();
      expect(got.filter((x) => Boolean(x.accepted))).toHaveLength(3);
      expect(got.filter((x) => !x.accepted).length).toBeLessThanOrEqual(
        KEPT_ROWS,
      );
    });

    it('the list: platform staff only, the newest 50', async () => {
      // PlatformAdminGuard answers 404, so the page does not reveal itself.
      await r().get('/platform-admin/deliveroo-webhook-calls').expect(404);
      await r()
        .get('/platform-admin/deliveroo-webhook-calls')
        .set(h(a))
        .expect(404);
      await post(
        '/channels/deliveroo/sandbox/riders',
        RIDER,
        signed(RIDER, 'some-other-secret'),
      );
      await log.settled();
      const res = await r()
        .get('/platform-admin/deliveroo-webhook-calls')
        .set('Cookie', platform.cookie)
        .expect(200);
      expect(res.body.length).toBeLessThanOrEqual(50);
      const mine = res.body.find(
        (x: { payloadType: string }) => x.payloadType === type,
      );
      expect(mine).toMatchObject({
        accepted: false,
        environment: 'sandbox',
        address: 'riders',
        reason: 'signature_mismatch',
      });
      seen.push(JSON.stringify(res.body));
    });
  });

  // ===========================================================================
  describe('no secret leaves the server', () => {
    it('responses, stored events and audit rows never contain a secret or token', async () => {
      const ov = await r().get('/deliveroo/overview').set(h(a)).expect(200);
      seen.push(JSON.stringify(ov.body));
      expect(ov.body.webhookPaths).toMatchObject({
        picking: '/channels/deliveroo/sandbox/picking',
      });
      const conns = await r()
        .get('/channels/connections')
        .set(h(a))
        .expect(200);
      seen.push(JSON.stringify(conns.body));
      const failed = await r()
        .post(`/deliveroo/orders/999999999/items`)
        .set(h(a))
        .send({ amendments: [{ itemId: 'x', finalQuantity: 0 }] });
      seen.push(JSON.stringify(failed.body));
      const rows = [
        ...(await db.query<RowDataPacket[]>(`SELECT * FROM deliverooevent`)),
        ...(await db.query<RowDataPacket[]>(
          `SELECT * FROM deliverooorder WHERE shopId IN (?, ?)`,
          [a.shopId, b.shopId],
        )),
        ...(await db.query<RowDataPacket[]>(
          `SELECT * FROM deliveroocatalogue WHERE shopId IN (?, ?)`,
          [a.shopId, b.shopId],
        )),
        ...(await db.query<RowDataPacket[]>(
          `SELECT * FROM auditlog WHERE shopId IN (?, ?)`,
          [a.shopId, b.shopId],
        )),
      ];
      const all = seen.join('\n') + JSON.stringify(rows);
      for (const s of SECRETS) expect(all).not.toContain(s);
    });
  });
});
