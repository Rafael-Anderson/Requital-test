import { DeliverooApiClient } from './deliveroo-api.client';
import {
  brandIdOf,
  connectionTestReportLine,
  retailConnectionCheck,
  lookupSiteBrand,
  siteBrandReportLine,
  siteBrandUrl,
} from './deliveroo-site-brand';

const CREDS = { clientId: 'fake-id', clientSecret: 'fake-secret' };

function client(site: { status: number; body: unknown }, tokenStatus = 200) {
  const api = new DeliverooApiClient();
  const urls: string[] = [];
  api.fetchImpl = (input) => {
    const url = typeof input === 'string' ? input : String(input);
    urls.push(url);
    if (url.includes('/oauth2/token'))
      return Promise.resolve(
        new Response(
          JSON.stringify(
            tokenStatus === 200
              ? { access_token: 'tok-fake', expires_in: 300 }
              : { error: 'invalid_client' },
          ),
          { status: tokenStatus },
        ),
      );
    return Promise.resolve(
      new Response(JSON.stringify(site.body), { status: site.status }),
    );
  };
  return { api, urls };
}

describe('Deliveroo Get Site Brand ID', () => {
  it('builds the documented URL per environment', () => {
    expect(siteBrandUrl('sandbox', '101')).toBe(
      'https://api-sandbox.developers.deliveroo.com/site/v1/restaurant_locations/101',
    );
    expect(siteBrandUrl('production', 'a b')).toBe(
      'https://api.developers.deliveroo.com/site/v1/restaurant_locations/a%20b',
    );
  });

  it('reads the first element of the brand_id array', () => {
    expect(brandIdOf({ id: '101', brand_id: ['brand-1'] })).toBe('brand-1');
    expect(brandIdOf({ brand_id: 'brand-2' })).toBe('brand-2');
    expect(brandIdOf({ brand_id: [] })).toBeNull();
    expect(brandIdOf({ brand_id: ['<script>'] })).toBeNull();
    expect(brandIdOf(null)).toBeNull();
  });

  it('success', async () => {
    const { api, urls } = client({
      status: 200,
      body: { id: '101', brand_id: ['b-1'] },
    });
    expect(await lookupSiteBrand(api, 'sandbox', CREDS, '101')).toEqual({
      ok: true,
      brandId: 'b-1',
      status: 200,
    });
    expect(urls[1]).toBe(siteBrandUrl('sandbox', '101'));
  });

  it('site not found', async () => {
    const { api } = client({
      status: 404,
      body: { error: { code: 'not_found' } },
    });
    const r = await lookupSiteBrand(api, 'sandbox', CREDS, '999');
    expect(r).toMatchObject({
      ok: false,
      reason: 'not_found',
      status: 404,
      code: 'not_found',
    });
    expect(siteBrandReportLine('sandbox', '999', r)).toBe(
      'deliveroo sandbox brand lookup site 999: NOT FOUND (HTTP 404, not_found)',
    );
  });

  it('auth failure at the token host or the site endpoint', async () => {
    const t = client({ status: 200, body: {} }, 401);
    expect(await lookupSiteBrand(t.api, 'sandbox', CREDS, '101')).toMatchObject(
      {
        ok: false,
        reason: 'auth',
      },
    );
    const s = client({
      status: 401,
      body: { error: { code: 'unauthorized' } },
    });
    const r = await lookupSiteBrand(s.api, 'sandbox', CREDS, '101');
    expect(r).toMatchObject({ ok: false, reason: 'auth', status: 401 });
    // One token refresh, then the answer stands.
    expect(
      s.urls.filter((u) => u.includes('restaurant_locations')),
    ).toHaveLength(2);
  });

  it('a 403 is "not in the suite", never "bad credentials"', async () => {
    const { api } = client({
      status: 403,
      body: { error: { code: 'invalid_credentials' } },
    });
    expect(await lookupSiteBrand(api, 'sandbox', CREDS, '101')).toMatchObject({
      ok: false,
      reason: 'forbidden',
      status: 403,
    });
    const r = await retailConnectionCheck(api, 'sandbox', CREDS, '101', null);
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(!r.ok && r.message).toBe(
      "Deliveroo refused this request (403, invalid_credentials): this endpoint is not included in the Deliveroo API suite Requital's credentials are enabled for",
    );
    expect(connectionTestReportLine('sandbox', '101', r)).toBe(
      'deliveroo sandbox connection test site 101: FAIL (HTTP 403, invalid_credentials)',
    );
  });

  it('connection test: the Site API brand must match the saved brand', async () => {
    const { api, urls } = client({
      status: 200,
      body: { id: '101', brand_id: ['b-1'] },
    });
    const ok = await retailConnectionCheck(api, 'sandbox', CREDS, '101', 'b-1');
    expect(ok).toMatchObject({ ok: true, status: 200 });
    expect(connectionTestReportLine('sandbox', '101', ok)).toBe(
      'deliveroo sandbox connection test site 101: OK (HTTP 200)',
    );
    expect(urls.filter((u) => !u.includes('oauth2'))).toEqual([
      siteBrandUrl('sandbox', '101'),
    ]);
    const wrong = await retailConnectionCheck(
      api,
      'sandbox',
      CREDS,
      '101',
      'b-2',
    );
    expect(wrong.ok).toBe(false);
    expect(connectionTestReportLine('sandbox', '101', null)).toBe(
      'deliveroo sandbox connection test site 101: NOT CONFIGURED',
    );
  });

  it('an invalid site id calls nothing', async () => {
    const { api, urls } = client({ status: 200, body: {} });
    expect(await lookupSiteBrand(api, 'sandbox', CREDS, '../x')).toMatchObject({
      reason: 'invalid_site',
    });
    expect(urls).toHaveLength(0);
  });

  it('report line: found, not configured, failures, never a secret', () => {
    expect(
      siteBrandReportLine('sandbox', '101', {
        ok: true,
        brandId: 'b-1',
        status: 200,
      }),
    ).toBe(
      'deliveroo sandbox brand lookup site 101: FOUND brand b-1 (HTTP 200)',
    );
    expect(siteBrandReportLine('sandbox', '101', null)).toBe(
      'deliveroo sandbox brand lookup site 101: NOT CONFIGURED',
    );
    expect(
      siteBrandReportLine('sandbox', '101', {
        ok: false,
        reason: 'network',
        status: null,
        code: null,
      }),
    ).toBe('deliveroo sandbox brand lookup site 101: FAIL (network)');
  });
});
