import { createHmac, timingSafeEqual } from 'crypto';

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

// X-Shopify-Hmac-Sha256: base64 HMAC-SHA256 of the RAW request body with the
// app's client secret. Compared in constant time. The header must decode to
// exactly 32 bytes.
export function verifyShopifyWebhookHmac(
  rawBody: Buffer,
  header: string | string[] | undefined,
  secret: string,
): boolean {
  if (typeof header !== 'string' || !secret) return false;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(header.trim())) return false;
  const given = Buffer.from(header.trim(), 'base64');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return safeEqual(given, expected);
}

// OAuth redirect query HMAC: every parameter except `hmac` (and the legacy
// `signature`), sorted by name, joined as name=value with &, HMAC-SHA256 hex.
// A repeated parameter (array) is refused outright.
export function verifyShopifyQueryHmac(
  query: Record<string, unknown>,
  secret: string,
): boolean {
  if (!secret) return false;
  const hmac = query.hmac;
  if (typeof hmac !== 'string' || !/^[a-f0-9]{64}$/i.test(hmac)) return false;
  const parts: string[] = [];
  for (const key of Object.keys(query).sort()) {
    if (key === 'hmac' || key === 'signature') continue;
    const v = query[key];
    if (typeof v !== 'string') return false;
    parts.push(`${key}=${v}`);
  }
  const expected = createHmac('sha256', secret)
    .update(parts.join('&'))
    .digest();
  return safeEqual(Buffer.from(hmac.toLowerCase(), 'hex'), expected);
}
