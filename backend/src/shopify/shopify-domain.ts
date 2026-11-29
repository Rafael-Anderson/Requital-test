// The only stores we talk to are `<name>.myshopify.com`: the permanent domain
// Shopify gives every store. Every outbound URL is built from a domain that
// passed this check, so a merchant (or a forged callback) can never point the
// server at another host. A custom storefront domain (www.shop.com) is refused:
// the admin asks for the myshopify name.
const MYSHOPIFY = /^[a-z0-9][a-z0-9-]{0,59}\.myshopify\.com$/;
const BARE = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function isMyshopifyDomain(value: unknown): value is string {
  return typeof value === 'string' && MYSHOPIFY.test(value);
}

// Lower-cases, trims, accepts "name", "name.myshopify.com", or a pasted
// "https://name.myshopify.com/admin"; returns null for anything else.
export function normaliseShopDomain(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim().toLowerCase();
  if (s.length === 0 || s.length > 255) return null;
  s = s.replace(/^https?:\/\//, '');
  s = s.split(/[/?#]/)[0];
  if (BARE.test(s)) s = `${s}.myshopify.com`;
  return MYSHOPIFY.test(s) ? s : null;
}
