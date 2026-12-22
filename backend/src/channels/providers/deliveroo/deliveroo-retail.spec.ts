import { hmacSha256Hex } from '../../hmac';
import { checkDeliverooAuth } from './deliveroo-auth-check';
import {
  DeliverooApiClient,
  assertDeliverooUrl,
  deliverooBases,
  resolveCredentials,
} from './deliveroo-api.client';
import { pickingRejectReason } from './deliveroo-channel.provider';
import {
  liveEnvironment,
  platformCredentialsFor,
  shopEnvironment,
  webhookSecretFor,
} from './deliveroo-environment';
import {
  buildCatalogueDocument,
  catalogueIdFor,
  catalogueItemId,
  pickingOrderInfo,
  summarizeEvent,
  unavailabilitiesBody,
  verifyDeliverooSignature,
  webhookPaths,
} from './deliveroo-retail';

const KEYS = [
  'DELIVEROO_ENVIRONMENT',
  'DELIVEROO_SANDBOX_CLIENT_ID',
  'DELIVEROO_SANDBOX_CLIENT_SECRET',
  'DELIVEROO_SANDBOX_WEBHOOK_SECRET',
  'DELIVEROO_PRODUCTION_CLIENT_ID',
  'DELIVEROO_PRODUCTION_CLIENT_SECRET',
  'DELIVEROO_PRODUCTION_WEBHOOK_SECRET',
];
function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(vars))
    if (v !== undefined) process.env[k] = v;
  try {
    fn();
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const SECRET = 'fake-unit-webhook-secret';
const sign = (guid: string, raw: string, sep = ' ') =>
  hmacSha256Hex(SECRET, Buffer.from(`${guid}${sep}${raw}`));

describe('verifyDeliverooSignature', () => {
  const raw = '{"event":"rider.status_update"}';
  const ok = (h: Record<string, string>) =>
    verifyDeliverooSignature(Buffer.from(raw), h, SECRET);

  it('accepts HMAC-SHA256 hex over guid + " " + raw body, and returns guid:bodyhash', () => {
    const id = ok({
      'x-deliveroo-sequence-guid': 'g-1',
      'x-deliveroo-hmac-sha256': sign('g-1', raw),
    });
    expect(id).toMatch(/^g-1:[0-9a-f]{32}$/);
  });
  it('accepts an upper-case hex signature', () => {
    expect(
      ok({
        'x-deliveroo-sequence-guid': 'g-1',
        'x-deliveroo-hmac-sha256': sign('g-1', raw).toUpperCase(),
      }),
    ).not.toBeNull();
  });
  it('refuses a wrong secret, a tampered body, the legacy separator, a missing header and no secret', () => {
    expect(
      ok({
        'x-deliveroo-sequence-guid': 'g-1',
        'x-deliveroo-hmac-sha256': hmacSha256Hex(
          'other',
          Buffer.from(`g-1 ${raw}`),
        ),
      }),
    ).toBeNull();
    expect(
      verifyDeliverooSignature(
        Buffer.from(raw + ' '),
        {
          'x-deliveroo-sequence-guid': 'g-1',
          'x-deliveroo-hmac-sha256': sign('g-1', raw),
        },
        SECRET,
      ),
    ).toBeNull();
    expect(
      ok({
        'x-deliveroo-sequence-guid': 'g-1',
        'x-deliveroo-hmac-sha256': sign('g-1', raw, ' \n '),
      }),
    ).toBeNull();
    expect(ok({ 'x-deliveroo-hmac-sha256': sign('g-1', raw) })).toBeNull();
    expect(ok({ 'x-deliveroo-sequence-guid': 'g-1' })).toBeNull();
    expect(
      verifyDeliverooSignature(
        Buffer.from(raw),
        {
          'x-deliveroo-sequence-guid': 'g-1',
          'x-deliveroo-hmac-sha256': sign('g-1', raw),
        },
        null,
      ),
    ).toBeNull();
  });
  it('a different body under the same guid is a different delivery id', () => {
    const other = '{"event":"rider.status_update","x":1}';
    const a = ok({
      'x-deliveroo-sequence-guid': 'g-2',
      'x-deliveroo-hmac-sha256': sign('g-2', raw),
    });
    const b = verifyDeliverooSignature(
      Buffer.from(other),
      {
        'x-deliveroo-sequence-guid': 'g-2',
        'x-deliveroo-hmac-sha256': sign('g-2', other),
      },
      SECRET,
    );
    expect(a).not.toBe(b);
  });
});

describe('pickingOrderInfo', () => {
  const order = {
    id: 'ord-1',
    display_id: 'D1',
    status: 'PLACED',
    location_id: 'loc',
    remake_details: { parent_order_id: 'ord-0' },
    customer: { first_name: 'Sam', contact_number: '+971500000000' },
    items: [
      { id: 'it-1', pos_item_id: 'rq-5', quantity: 2, name: 'Roses' },
      { id: '', pos_item_id: 'rq-6', quantity: 1, name: 'No id' },
      { id: 'it-3', pos_item_id: 'rq-7', quantity: 0, name: 'Zero' },
    ],
  };
  it('reads both payload shapes, lower-cases the status, keeps item ids and the remake parent', () => {
    for (const payload of [
      { event: 'order.status_update', order },
      { event: 'order.status_update', body: { order } },
    ]) {
      const info = pickingOrderInfo(payload);
      expect(info).toEqual({
        externalOrderId: 'ord-1',
        displayId: 'D1',
        status: 'placed',
        remakeParentId: 'ord-0',
        riderFlow: null,
        prepareFor: null,
        moreTimeMinutes: null,
        items: [
          {
            id: 'it-1',
            plu: 'rq-5',
            quantity: 2,
            name: 'Roses',
            barcode: null,
          },
        ],
      });
      expect(JSON.stringify(info)).not.toContain('971500000000');
    }
  });
  it('returns null without an order id', () => {
    expect(pickingOrderInfo({ order: { status: 'placed' } })).toBeNull();
    expect(pickingOrderInfo('nope')).toBeNull();
  });
});

describe('summarizeEvent', () => {
  it('reads the three documented rider shapes and keeps only the first name', () => {
    const a = summarizeEvent('riders', {
      event: 'riders.update_status',
      body: {
        delivery_id: 'd',
        external_ref_id: 'ord-1',
        riders: [
          {
            rider_name: 'Omar Haddad',
            phone: '+971500001111',
            status: { status: 'arrived_at_customer', effective_at: 't1' },
          },
        ],
      },
    });
    expect(a).toEqual({
      eventType: 'riders.update_status',
      orderId: 'ord-1',
      riderStatus: 'arrived_at_customer',
      riderFirstName: 'Omar',
      riderEta: null,
      allCollected: false,
      at: 't1',
    });
    const b = summarizeEvent('riders', {
      order_id: 'ord-2',
      riders: [
        {
          full_name: 'Ali B',
          status_log: [
            { status: 'rider_assigned', at: 't1' },
            { status: 'rider_in_transit', at: 't2' },
          ],
        },
      ],
    });
    expect(b).toMatchObject({
      orderId: 'ord-2',
      riderStatus: 'rider_in_transit',
      riderFirstName: 'Ali',
      at: 't2',
    });
    expect(
      summarizeEvent('riders', {
        event: 'rider.status_update',
        body: { order: { id: 'ord-3' }, riders: [] },
      }),
    ).toMatchObject({ orderId: 'ord-3', riderStatus: 'unassigned' });
    expect(JSON.stringify(a)).not.toContain('971500001111');
    expect(JSON.stringify(a)).not.toContain('Haddad');
  });
  it('reads catalogue upload results and menu results', () => {
    expect(
      summarizeEvent('catalogue', {
        event: 'catalogue_upload',
        body: {
          brand_id: 'b',
          upload_id: 'up-1',
          status: 'external_error',
          error_messages: ['bad price', { field: 'name' }],
        },
      }),
    ).toEqual({
      eventType: 'catalogue_upload',
      brandId: 'b',
      uploadId: 'up-1',
      status: 'external_error',
      errors: ['bad price', '{"field":"name"}'],
    });
    expect(
      summarizeEvent('menu', {
        event: 'menu.upload_result',
        body: { menu_upload_result: { brand_id: 'b', http_status: 200 } },
      }),
    ).toMatchObject({
      eventType: 'menu.upload_result',
      brandId: 'b',
      status: '200',
    });
  });
});

describe('catalogue payloads', () => {
  it('builds catalogue-upload-v1 with stable ids equal to the PLU, minor-unit prices and valid barcodes only', () => {
    const doc = buildCatalogueDocument(
      catalogueIdFor(1),
      'https://api.example.com/cover.jpg',
      [
        {
          productId: 5,
          variantId: null,
          name: 'Roses',
          description: 'Red',
          priceMinor: 12500,
          taxRate: '5.0',
          barcode: '6291041500213',
          image: 'https://api.example.com/5.jpg',
        },
        {
          productId: 6,
          variantId: 9,
          name: 'Vase - Large',
          description: null,
          priceMinor: 3305,
          taxRate: '0.0',
          barcode: null,
          image: null,
        },
      ],
    );
    expect(doc.version).toBe('catalogue-upload-v1');
    expect(doc.catalogue.id).toBe('requital_1');
    expect(doc.catalogue.id).toMatch(/^[A-Za-z0-9_]{3,50}$/);
    expect(doc.catalogue.hero_image).toEqual({
      url: 'https://api.example.com/cover.jpg',
    });
    expect(doc.catalogue.experience).toBe('aisles');
    expect(doc.catalogue.items).toEqual([
      expect.objectContaining({
        id: 'rq-5',
        plu: 'rq-5',
        name: { en: 'Roses' },
        description: { en: 'Red' },
        barcodes: ['6291041500213'],
        price_info: { price: 12500 },
        tax_rate: '5.0',
        media: [
          {
            media_type: 'main_image',
            media_url: 'https://api.example.com/5.jpg',
          },
        ],
      }),
      expect.objectContaining({
        id: 'rq-6-9',
        plu: 'rq-6-9',
        name: { en: 'Vase - Large' },
        price_info: { price: 3305 },
        tax_rate: '0.0',
      }),
    ]);
    expect(doc.catalogue.items[1]).not.toHaveProperty('media');
    expect(doc.catalogue.items[1]).not.toHaveProperty('barcodes');
    expect(doc.catalogue.categories.item_categories[0].item_ids).toEqual([
      'rq-5',
      'rq-6-9',
    ]);
    expect(doc.catalogue.categories.item_categories[0].id).toMatch(
      /^[A-Za-z0-9_]{3,50}$/,
    );
    expect(catalogueItemId(123456789, 987654321).length).toBeLessThanOrEqual(
      50,
    );
  });
  it('builds unavailabilities-v1 without resetting other items', () => {
    expect(
      unavailabilitiesBody(
        new Map([
          ['rq-1', true],
          ['rq-2', false],
        ]),
      ),
    ).toEqual({
      version: 'unavailabilities-v1',
      reset_all_item_availabilities: false,
      item_unavailabilities: [
        { item_id: 'rq-1', status: 'available' },
        { item_id: 'rq-2', status: 'unavailable' },
      ],
    });
  });
  it('webhook paths name the environment', () => {
    expect(webhookPaths('sandbox').picking).toBe(
      '/channels/deliveroo/sandbox/picking',
    );
    expect(webhookPaths('production').catalogue).toBe(
      '/channels/deliveroo/production/catalogue',
    );
  });
  it('maps reject reasons to the Picking enum', () => {
    expect(pickingRejectReason('busy')).toBe('BUSY');
    expect(pickingRejectReason('closing_early')).toBe('CLOSING_EARLY');
    expect(pickingRejectReason('ingredient_unavailable')).toBe(
      'INGREDIENT_UNAVAILABLE',
    );
    expect(pickingRejectReason('anything else')).toBe('OTHER');
  });
});

describe('sandbox vs production selection', () => {
  it('sandbox mode always means sandbox; otherwise production only when the switch says so', () => {
    withEnv({}, () => {
      expect(liveEnvironment()).toBe('sandbox');
      expect(shopEnvironment(true)).toBe('sandbox');
      expect(shopEnvironment(false)).toBeNull();
    });
    withEnv({ DELIVEROO_ENVIRONMENT: 'production' }, () => {
      expect(shopEnvironment(true)).toBe('sandbox');
      expect(shopEnvironment(false)).toBe('production');
    });
    withEnv({ DELIVEROO_ENVIRONMENT: 'Production ' }, () => {
      expect(shopEnvironment(false)).toBeNull();
    });
  });
  it('each environment has its own credential pair and webhook secret, never mixed', () => {
    withEnv(
      {
        DELIVEROO_SANDBOX_CLIENT_ID: 's-id',
        DELIVEROO_SANDBOX_CLIENT_SECRET: 's-sec',
        DELIVEROO_SANDBOX_WEBHOOK_SECRET: 's-wh',
        DELIVEROO_PRODUCTION_CLIENT_ID: 'p-id',
      },
      () => {
        expect(platformCredentialsFor('sandbox')).toEqual({
          clientId: 's-id',
          clientSecret: 's-sec',
        });
        expect(platformCredentialsFor('production')).toBeNull();
        expect(webhookSecretFor('sandbox')).toBe('s-wh');
        expect(webhookSecretFor('production')).toBeNull();
        expect(resolveCredentials(null, 'production')).toBeNull();
        expect(resolveCredentials({ clientId: 'own' }, 'sandbox')).toBeNull();
      },
    );
  });
  it('a URL of the other environment, another host or a port is refused', () => {
    const s = deliverooBases('sandbox');
    const p = deliverooBases('production');
    expect(s.apiBase).toBe('https://api-sandbox.developers.deliveroo.com');
    expect(s.tokenUrl).toBe(
      'https://auth-sandbox.developers.deliveroo.com/oauth2/token',
    );
    expect(p.apiBase).toBe('https://api.developers.deliveroo.com');
    expect(p.tokenUrl).toBe(
      'https://auth.developers.deliveroo.com/oauth2/token',
    );
    expect(() => assertDeliverooUrl(`${p.apiBase}/x`, 'sandbox')).toThrow();
    expect(() => assertDeliverooUrl(`${s.apiBase}/x`, 'production')).toThrow();
    expect(() =>
      assertDeliverooUrl('https://evil.example/x', 'sandbox'),
    ).toThrow();
    expect(() =>
      assertDeliverooUrl(
        'https://api-sandbox.developers.deliveroo.com:8443/x',
        'sandbox',
      ),
    ).toThrow();
    expect(() =>
      assertDeliverooUrl(
        'http://api-sandbox.developers.deliveroo.com/x',
        'sandbox',
      ),
    ).toThrow();
    expect(assertDeliverooUrl(`${s.apiBase}/x`, 'sandbox').hostname).toBe(
      'api-sandbox.developers.deliveroo.com',
    );
  });
});

describe('DeliverooApiClient', () => {
  const creds = { clientId: 'cid', clientSecret: 'csec' };
  function client(
    handler: (
      url: string,
      init?: RequestInit,
    ) => { status: number; json?: unknown },
  ) {
    const c = new DeliverooApiClient();
    const urls: string[] = [];
    c.fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      urls.push(url);
      const out = handler(url, init);
      return Promise.resolve(
        new Response(
          out.status === 204 ? null : JSON.stringify(out.json ?? {}),
          { status: out.status },
        ),
      );
    };
    return { c, urls };
  }

  it('posts client credentials to the environment token host, caches the token and refreshes it after expiry', async () => {
    let n = 0;
    let body = '';
    const { c, urls } = client((url, init) => {
      if (url.includes('/oauth2/token')) {
        body = typeof init?.body === 'string' ? init.body : '';
        return {
          status: 200,
          json: { access_token: `t${++n}`, expires_in: 300 },
        };
      }
      return { status: 200, json: {} };
    });
    let now = 1_000_000;
    c.now = () => now;
    expect(await c.token(creds, 'sandbox')).toBe('t1');
    expect(await c.token(creds, 'sandbox')).toBe('t1');
    expect(urls[0]).toBe(
      'https://auth-sandbox.developers.deliveroo.com/oauth2/token',
    );
    expect(body).toContain('grant_type=client_credentials');
    now += 300_000;
    expect(await c.token(creds, 'sandbox')).toBe('t2');
    // Production has its own token.
    expect(await c.token(creds, 'production')).toBe('t3');
    expect(urls[2]).toBe('https://auth.developers.deliveroo.com/oauth2/token');
  });

  it('a 401 drops the token and retries once with a new one', async () => {
    let n = 0;
    let calls = 0;
    const { c } = client((url) => {
      if (url.includes('/oauth2/token'))
        return {
          status: 200,
          json: { access_token: `t${++n}`, expires_in: 300 },
        };
      calls += 1;
      return calls === 1
        ? { status: 401 }
        : { status: 200, json: { ok: true } };
    });
    const res = await c.request(
      creds,
      'GET',
      'https://api-sandbox.developers.deliveroo.com/x',
      undefined,
      'sandbox',
    );
    expect(res.status).toBe(200);
    expect(n).toBe(2);
  });

  it('uploads to a presigned amazonaws URL with no Authorization header and refuses any other host', async () => {
    let auth: string | null = 'unset';
    const { c } = client((_url, init) => {
      auth = new Headers(init?.headers).get('authorization');
      return { status: 200 };
    });
    expect(
      await c.uploadPresigned(
        'https://bucket.s3.eu-west-1.amazonaws.com/k?sig=1',
        '{}',
      ),
    ).toBe(200);
    expect(auth).toBeNull();
    for (const bad of [
      'http://bucket.s3.amazonaws.com/k',
      'https://amazonaws.com.evil.example/k',
      'https://user:pw@bucket.s3.amazonaws.com/k',
      'https://bucket.s3.amazonaws.com:444/k',
      'not a url',
    ]) {
      await expect(c.uploadPresigned(bad, '{}')).rejects.toThrow();
    }
  });
});

describe('checkDeliverooAuth (deploy report)', () => {
  const creds = { clientId: 'cid-secretish', clientSecret: 'csec-very-secret' };
  const fake =
    (
      status: number,
      body: unknown,
      seen?: { url?: string; body?: string },
    ): typeof fetch =>
    (url: string | URL | Request, init?: RequestInit) => {
      if (seen) {
        seen.url =
          typeof url === 'string'
            ? url
            : url instanceof URL
              ? url.href
              : url.url;
        seen.body = typeof init?.body === 'string' ? init.body : '';
      }
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    };

  it('says OK on a token, asks the sandbox token host with client credentials, and never prints the token', async () => {
    const seen: { url?: string; body?: string } = {};
    const line = await checkDeliverooAuth(
      'sandbox',
      creds,
      fake(200, { access_token: 'tok-XYZ', expires_in: 300 }, seen),
    );
    expect(line).toBe('deliveroo sandbox auth: OK (HTTP 200, token received)');
    expect(seen.url).toBe(
      'https://auth-sandbox.developers.deliveroo.com/oauth2/token',
    );
    expect(seen.body).toContain('grant_type=client_credentials');
    expect(line).not.toMatch(/tok-XYZ|csec|cid-/);
  });
  it('reports the status and OAuth error code only', async () => {
    expect(
      await checkDeliverooAuth(
        'sandbox',
        creds,
        fake(401, {
          error: 'invalid_client',
          error_description: 'csec-very-secret bad',
        }),
      ),
    ).toBe('deliveroo sandbox auth: FAIL (HTTP 401, invalid_client)');
    expect(
      await checkDeliverooAuth('production', creds, fake(500, 'oops')),
    ).toBe('deliveroo production auth: FAIL (HTTP 500)');
    expect(await checkDeliverooAuth('sandbox', null)).toBe(
      'deliveroo sandbox auth: NOT CONFIGURED',
    );
    const thrower = (() =>
      Promise.reject(
        new TypeError('fetch failed csec'),
      )) as unknown as typeof fetch;
    expect(await checkDeliverooAuth('sandbox', creds, thrower)).toBe(
      'deliveroo sandbox auth: FAIL (network: TypeError)',
    );
  });
});
