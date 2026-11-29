import { sanitizeCredentialValue } from '../common/credential-sanitize';

// Platform-level Shopify app config. ONE app (created by the owner in the Shopify
// Dev Dashboard) serves every merchant; each merchant authorises it for their own
// store. Values are read on every call (cheap) so tests can set them, are run
// through the credential sanitiser (also done once at boot for the env), and are
// NEVER logged, returned or put in an error message. Missing config means the
// feature is unavailable: the admin shows "Coming soon", the start route answers
// 503, nothing crashes.
export const SHOPIFY_API_VERSION = '2026-10';

// The minimum the integration needs (write implies read in Shopify):
//   write_orders                                  read orders (60 days), orderCancel
//   write_merchant_managed_fulfillment_orders     fulfillmentOrders + fulfillmentCreate
// docs: shopify.dev/docs/api/usage/access-scopes
export const REQUIRED_SHOPIFY_SCOPES = [
  'write_orders',
  'write_merchant_managed_fulfillment_orders',
] as const;

export interface ShopifyConfig {
  apiKey: string;
  apiSecret: string;
  scopes: string[];
  // Public origin of this API (e.g. https://api.requital.io). The OAuth callback
  // and the webhook endpoint are built from it.
  appUrl: string;
}

function clean(name: string): string {
  const v = process.env[name];
  return typeof v === 'string' ? sanitizeCredentialValue(v) : '';
}

export function parseScopes(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[a-z_]{1,80}$/.test(s)),
    ),
  ];
}

// The origin of SHOPIFY_APP_URL, or null when it is not an absolute https URL
// (http is accepted only for a local host, for development).
export function appOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))
    return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export function readShopifyConfig(): ShopifyConfig | null {
  const apiKey = clean('SHOPIFY_API_KEY');
  const apiSecret = clean('SHOPIFY_API_SECRET');
  const appUrl = appOrigin(clean('SHOPIFY_APP_URL'));
  if (!apiKey || !apiSecret || !appUrl) return null;
  const configured = parseScopes(clean('SHOPIFY_SCOPES'));
  const scopes = [...new Set([...REQUIRED_SHOPIFY_SCOPES, ...configured])];
  return { apiKey, apiSecret, scopes, appUrl };
}

export function shopifyCallbackUrl(cfg: ShopifyConfig): string {
  return `${cfg.appUrl}/shopify/oauth/callback`;
}

export function shopifyWebhookUrl(cfg: ShopifyConfig): string {
  return `${cfg.appUrl}/shopify/webhooks`;
}

// Shopify reports granted scopes as a comma list; write_x implies read_x.
export function missingScopes(granted: string): string[] {
  const set = new Set(parseScopes(granted));
  return REQUIRED_SHOPIFY_SCOPES.filter((s) => !set.has(s));
}
