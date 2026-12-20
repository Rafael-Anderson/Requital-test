import { platformEnv } from '../platform-config/platform-config.store';

// The platform switch for the noon marketplace integration: Platform admin >
// Settings > NOON_MARKETPLACE_ENABLED, else backend/.env (the platform setting
// wins). 'on', '1' or 'true' turns it on; anything else (unset included) is OFF,
// and then no noon code path makes a call, accepts a webhook or runs a sweep. A
// shop also needs its own `noon_marketplace` feature (registry default false).
export function noonPlatformEnabled(): boolean {
  const v = (platformEnv('NOON_MARKETPLACE_ENABLED') ?? '').trim().toLowerCase();
  return v === 'on' || v === '1' || v === 'true';
}

// noon's production gateway. Identity (login) always lives here, also for the
// sandbox (docs/integrations/noon-marketplace.md section 10).
export const NOON_API_ORIGIN = 'https://noon-api-gateway.noon.partners';
// Static mock gateway for contract tests; opt-in per process.
export const NOON_SANDBOX_ORIGIN =
  'https://noon-sandbox-api-gateway.noon.partners';
export const NOON_USER_AGENT = 'Requital/1.0 (+https://requital.io)';
export const NOON_COUNTRIES = ['ae', 'sa'] as const;
export type NoonCountry = (typeof NOON_COUNTRIES)[number];

// TODO-CONFIRM (noon): the currency of BatchUpsertPricing `price` is not
// documented; we send the country's own currency.
export const NOON_COUNTRY_CURRENCY: Record<NoonCountry, string> = {
  ae: 'AED',
  sa: 'SAR',
};
