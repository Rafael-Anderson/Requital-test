import { createHmac } from 'crypto';
import { bearerToken, verifyShopifyIdToken } from './shopify-id-token';

const KEY = 'client-id-123';
const SECRET = 'client-secret-xyz';
const NOW = 1_800_000_000_000;
const nowS = NOW / 1000;

function b64(v: unknown) {
  return Buffer.from(JSON.stringify(v)).toString('base64url');
}

// Builds a Shopify-shaped ID token signed like Shopify signs it.
function mint(
  payload: Record<string, unknown>,
  opts: { secret?: string; header?: Record<string, unknown> } = {},
) {
  const h = b64(opts.header ?? { alg: 'HS256', typ: 'JWT' });
  const p = b64(payload);
  const s = createHmac('sha256', opts.secret ?? SECRET)
    .update(`${h}.${p}`)
    .digest('base64url');
  return `${h}.${p}.${s}`;
}

const good = (over: Record<string, unknown> = {}) => ({
  iss: 'https://florist.myshopify.com/admin',
  dest: 'https://florist.myshopify.com',
  aud: KEY,
  sub: '42',
  exp: nowS + 60,
  nbf: nowS - 1,
  iat: nowS - 1,
  jti: 'f8912129-1af6-4cad-9ca3-76b0f7621087',
  sid: 'aaea182f2732d44c23057c0fea584021a4485b2bd25d3eb7fd349313ad24c685',
  ...over,
});

const verify = (t: unknown) =>
  verifyShopifyIdToken(t, { apiKey: KEY, apiSecret: SECRET, nowMs: NOW });

describe('verifyShopifyIdToken', () => {
  it('accepts a valid token and returns the store domain from dest', () => {
    const r = verify(mint(good()));
    expect(r).toEqual({
      ok: true,
      token: {
        shopDomain: 'florist.myshopify.com',
        userId: '42',
        sessionId: good().sid,
      },
    });
  });

  it('rejects a token signed with another secret', () => {
    expect(verify(mint(good(), { secret: 'other-app-secret' }))).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects a tampered payload (signature no longer matches)', () => {
    const [h, , s] = mint(good()).split('.');
    expect(
      verify(
        `${h}.${b64(good({ dest: 'https://victim.myshopify.com', iss: 'https://victim.myshopify.com/admin' }))}.${s}`,
      ),
    ).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects alg none and asymmetric algorithms', () => {
    expect(verify(mint(good(), { header: { alg: 'none' } }))).toEqual({
      ok: false,
      reason: 'algorithm',
    });
    expect(verify(mint(good(), { header: { alg: 'RS256' } }))).toEqual({
      ok: false,
      reason: 'algorithm',
    });
    expect(verify(mint(good(), { header: { alg: 'HS512' } }))).toEqual({
      ok: false,
      reason: 'algorithm',
    });
  });

  it('rejects an expired token and one not valid yet (5 second skew allowed)', () => {
    expect(verify(mint(good({ exp: nowS - 6 })))).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verify(mint(good({ exp: nowS - 4 }))).ok).toBe(true);
    expect(verify(mint(good({ nbf: nowS + 6 })))).toEqual({
      ok: false,
      reason: 'not_yet_valid',
    });
    expect(verify(mint(good({ nbf: nowS + 4 }))).ok).toBe(true);
    expect(verify(mint(good({ exp: undefined })))).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verify(mint(good({ nbf: '1' })))).toEqual({
      ok: false,
      reason: 'not_yet_valid',
    });
  });

  it('rejects a token for another app (aud)', () => {
    expect(verify(mint(good({ aud: 'another-client' })))).toEqual({
      ok: false,
      reason: 'audience',
    });
    expect(verify(mint(good({ aud: [KEY, 'x'] })))).toEqual({
      ok: false,
      reason: 'audience',
    });
    expect(verify(mint(good({ aud: [KEY] }))).ok).toBe(true);
  });

  it('rejects iss and dest on different hosts, and non-https', () => {
    expect(
      verify(mint(good({ iss: 'https://other.myshopify.com/admin' }))),
    ).toEqual({ ok: false, reason: 'issuer' });
    expect(
      verify(
        mint(
          good({
            dest: 'http://florist.myshopify.com',
            iss: 'http://florist.myshopify.com/admin',
          }),
        ),
      ),
    ).toEqual({
      ok: false,
      reason: 'issuer',
    });
    expect(
      verify(mint(good({ dest: 'https://u:p@florist.myshopify.com' }))),
    ).toEqual({ ok: false, reason: 'issuer' });
  });

  it('rejects a destination that is not a myshopify.com store', () => {
    expect(
      verify(
        mint(good({ dest: 'https://evil.com', iss: 'https://evil.com/admin' })),
      ),
    ).toEqual({ ok: false, reason: 'destination' });
    expect(
      verify(
        mint(
          good({
            dest: 'https://a.myshopify.com.evil.com',
            iss: 'https://a.myshopify.com.evil.com/admin',
          }),
        ),
      ),
    ).toEqual({
      ok: false,
      reason: 'destination',
    });
  });

  it('rejects malformed input without throwing', () => {
    for (const t of [
      undefined,
      '',
      'abc',
      'a.b',
      'a.b.c.d',
      'a..c',
      '!!.??.**',
      'x'.repeat(5000),
    ]) {
      const r = verify(t);
      expect(r.ok).toBe(false);
    }
    expect(
      verifyShopifyIdToken(mint(good()), {
        apiKey: KEY,
        apiSecret: '',
        nowMs: NOW,
      }).ok,
    ).toBe(false);
  });
});

describe('bearerToken', () => {
  it('reads only a well-formed Bearer header', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('bearer abc')).toBeNull();
    expect(bearerToken('Bearer a b')).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
    expect(bearerToken(['Bearer x'])).toBeNull();
  });
});
