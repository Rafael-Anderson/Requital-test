import { createHmac, timingSafeEqual } from 'crypto';
import { isMyshopifyDomain } from './shopify-domain';

// Verifies an App Bridge ID token (formerly "session token"): the short-lived
// JWT Shopify issues to the embedded App Home, sent to our backend as
// `Authorization: Bearer <token>`. Rules from shopify.dev
// (apps/build/authentication-authorization/id-tokens, Nov 2026):
//   - HS256 signature with the app's client secret;
//   - exp in the future, nbf in the past;
//   - aud equals the app's client ID;
//   - iss and dest hostnames match (iss = https://<shop>/admin, dest = https://<shop>).
// Additionally the destination must be a *.myshopify.com host, because every
// store lookup in Requital is keyed by that domain. Pure: no DB, no network.

export const ID_TOKEN_MAX_LENGTH = 4096;
// Allowed clock difference between Shopify and this server, in seconds.
export const ID_TOKEN_CLOCK_SKEW_S = 5;

export interface VerifiedIdToken {
  shopDomain: string;
  // Shopify staff user id (sub) and session id (sid); informational.
  userId: string | null;
  sessionId: string | null;
}

export type IdTokenFailure =
  | 'missing'
  | 'malformed'
  | 'algorithm'
  | 'signature'
  | 'expired'
  | 'not_yet_valid'
  | 'audience'
  | 'issuer'
  | 'destination';

export type IdTokenResult =
  { ok: true; token: VerifiedIdToken } | { ok: false; reason: IdTokenFailure };

const B64URL = /^[A-Za-z0-9_-]+$/;

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(
      Buffer.from(part, 'base64url').toString('utf8'),
    );
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function hostOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port)
      return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

// `Authorization` header value -> the raw token, or null.
export function bearerToken(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(header.trim());
  return m ? m[1] : null;
}

export function verifyShopifyIdToken(
  token: unknown,
  opts: { apiKey: string; apiSecret: string; nowMs?: number },
): IdTokenResult {
  if (typeof token !== 'string' || token.length === 0)
    return { ok: false, reason: 'missing' };
  if (token.length > ID_TOKEN_MAX_LENGTH || !opts.apiKey || !opts.apiSecret)
    return { ok: false, reason: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => p.length > 0 && B64URL.test(p)))
    return { ok: false, reason: 'malformed' };
  const [h, p, s] = parts;
  const header = decodeJson(h);
  const payload = decodeJson(p);
  if (!header || !payload) return { ok: false, reason: 'malformed' };
  // Only HS256: never "none", never an asymmetric algorithm whose "key" could be
  // the public client secret.
  if (header.alg !== 'HS256') return { ok: false, reason: 'algorithm' };

  const expected = createHmac('sha256', opts.apiSecret)
    .update(`${h}.${p}`)
    .digest();
  const given = Buffer.from(s, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: 'signature' };

  const now = Math.floor((opts.nowMs ?? Date.now()) / 1000);
  const exp = payload.exp;
  const nbf = payload.nbf;
  if (
    typeof exp !== 'number' ||
    !Number.isFinite(exp) ||
    exp + ID_TOKEN_CLOCK_SKEW_S <= now
  )
    return { ok: false, reason: 'expired' };
  if (
    typeof nbf !== 'number' ||
    !Number.isFinite(nbf) ||
    nbf - ID_TOKEN_CLOCK_SKEW_S > now
  )
    return { ok: false, reason: 'not_yet_valid' };

  const aud = payload.aud;
  const audOk =
    typeof aud === 'string'
      ? aud === opts.apiKey
      : Array.isArray(aud) && aud.length === 1 && aud[0] === opts.apiKey;
  if (!audOk) return { ok: false, reason: 'audience' };

  const issHost = hostOf(payload.iss);
  const destHost = hostOf(payload.dest);
  if (!issHost || !destHost || issHost !== destHost)
    return { ok: false, reason: 'issuer' };
  if (!isMyshopifyDomain(destHost)) return { ok: false, reason: 'destination' };

  const sub =
    typeof payload.sub === 'string' && payload.sub.length <= 64
      ? payload.sub
      : null;
  const sid =
    typeof payload.sid === 'string' && payload.sid.length <= 128
      ? payload.sid
      : null;
  return {
    ok: true,
    token: { shopDomain: destHost, userId: sub, sessionId: sid },
  };
}
