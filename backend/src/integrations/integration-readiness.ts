import { stubAllowed } from '../channels/channels.module';
import {
  platformCredentialsFor,
  shopEnvironment,
  webhookSecretFor,
} from '../channels/providers/deliveroo/deliveroo-environment';
import type { FeatureKey } from '../features/feature-keys';
import { noonPlatformEnabled } from '../noon/noon-config';
import { platformEnv } from '../platform-config/platform-config.store';
import { readShopifyConfig } from '../shopify/shopify-config';

// Which pieces each integration needs before a shop can use it, in one place.
// Every integration has a per-shop feature flag (Platform admin > shop >
// Feature flags); some also need something only Requital can set platform-wide
// (a switch, the integrator keys) or per shop (Slider's account id). The shop's
// Integrations pages and the Platform admin shop page both read this, so the
// merchant is told which piece is missing and staff see the same thing.
export type IntegrationKey =
  | 'noon'
  | 'deliveroo'
  | 'talabat'
  | 'udora'
  | 'shopify'
  | 'slider';

export type MissingPiece =
  | 'shop_flag' // the shop's own feature flag is off
  | 'platform_switch' // the platform-wide on/off switch is off
  | 'live_integration' // there is no live integration at all (simulator only)
  | 'environment' // no Deliveroo environment applies to this shop
  | 'platform_credentials' // Requital's integrator keys are not set
  | 'webhook_secret' // Requital's webhook signing secret is not set
  | 'account_id'; // the shop's account id at the provider is not set

export interface IntegrationInputs {
  flags: Partial<Record<FeatureKey, boolean>>;
  sliderAccountId: string | null;
}

export interface IntegrationReadiness {
  key: IntegrationKey;
  name: string;
  shopFlag: FeatureKey;
  flagOn: boolean;
  ready: boolean;
  // In the order they have to be fixed.
  missing: MissingPiece[];
  // What the shop's own page says (null when ready).
  shopMessage: string | null;
  // What Platform admin shows on the shop (null when nothing to warn about).
  platformWarning: string | null;
}

const NAMES: Record<IntegrationKey, string> = {
  noon: 'noon',
  deliveroo: 'Deliveroo',
  talabat: 'Talabat',
  udora: 'Udora',
  shopify: 'Shopify',
  slider: 'Slider',
};

const FLAGS: Record<IntegrationKey, FeatureKey> = {
  noon: 'noon_marketplace',
  deliveroo: 'marketplace_channels',
  talabat: 'marketplace_channels',
  udora: 'udora_integration',
  shopify: 'shopify_integration',
  slider: 'slider',
};

export const INTEGRATION_KEYS = Object.keys(NAMES) as IntegrationKey[];

// The sentence a merchant sees for the FIRST missing piece.
export function shopMessageFor(
  key: IntegrationKey,
  piece: MissingPiece,
): string {
  const name = NAMES[key];
  switch (piece) {
    case 'shop_flag':
      // Slider's flag is the merchant's own switch (Integrations > Delivery).
      return key === 'slider'
        ? `${name} is turned off for your shop. Turn it on in Integrations > Delivery.`
        : `${name} isn't turned on for your shop. Contact Requital support.`;
    case 'platform_switch':
    case 'live_integration':
      return `${name} isn't available yet. Contact Requital support.`;
    case 'environment':
      return `${name} isn't live for your shop yet. Contact Requital support.`;
    case 'platform_credentials':
      return `${name} isn't available yet: Requital has not finished setting up its ${name} connection. Contact Requital support.`;
    case 'webhook_secret':
      return `${name} can't send orders to Requital yet: Requital has not finished setting up ${name} order notifications. Contact Requital support.`;
    case 'account_id':
      return `${name} is waiting for Requital to set up your ${name} account. Contact Requital support.`;
  }
}

// The sentence Requital staff see, naming the setting to change.
export function platformWarningFor(
  key: IntegrationKey,
  piece: MissingPiece,
  env: 'sandbox' | 'production' | null,
): string {
  const name = NAMES[key];
  const ENV = env === 'production' ? 'PRODUCTION' : 'SANDBOX';
  switch (piece) {
    case 'shop_flag':
      return `${name}: the shop's ${FLAGS[key]} flag is off.`;
    case 'platform_switch':
      return `${name} is turned off platform-wide (Settings > NOON_MARKETPLACE_ENABLED).`;
    case 'live_integration':
      return `${name} has no live integration yet (simulator only).`;
    case 'environment':
      return `${name} has no environment for this shop: turn on deliveroo_sandbox, or set DELIVEROO_ENVIRONMENT to production.`;
    case 'platform_credentials':
      if (key === 'deliveroo')
        return `${name}: DELIVEROO_${ENV}_CLIENT_ID or DELIVEROO_${ENV}_CLIENT_SECRET is not set (Settings).`;
      if (key === 'shopify')
        return `${name}: SHOPIFY_API_KEY, SHOPIFY_API_SECRET or SHOPIFY_APP_URL is not set (Settings).`;
      return `${name}: SLIDER_API_KEY or SLIDER_ENVIRONMENT is not set (Settings).`;
    case 'webhook_secret':
      return `${name}: DELIVEROO_${ENV}_WEBHOOK_SECRET is not set (Settings).`;
    case 'account_id':
      return `${name}: this shop's Slider account id is not set.`;
  }
}

// Pure: what is missing for each integration, given the shop's flags and the
// platform's current settings (read through platformEnv / the config readers).
export function integrationReadiness(
  input: IntegrationInputs,
): IntegrationReadiness[] {
  return INTEGRATION_KEYS.map((key) => {
    const flag = FLAGS[key];
    const flagOn = input.flags[flag] === true;
    const missing: MissingPiece[] = [];
    let env: 'sandbox' | 'production' | null = null;
    switch (key) {
      case 'noon':
        if (!noonPlatformEnabled()) missing.push('platform_switch');
        if (!flagOn) missing.push('shop_flag');
        break;
      case 'deliveroo': {
        env = shopEnvironment(input.flags.deliveroo_sandbox === true);
        if (!env) missing.push('environment');
        else {
          if (!platformCredentialsFor(env)) missing.push('platform_credentials');
          if (!webhookSecretFor(env)) missing.push('webhook_secret');
        }
        if (!flagOn) missing.push('shop_flag');
        break;
      }
      case 'talabat':
        if (!stubAllowed()) missing.push('live_integration');
        if (!flagOn) missing.push('shop_flag');
        break;
      case 'udora':
        if (!flagOn) missing.push('shop_flag');
        break;
      case 'shopify':
        if (!readShopifyConfig()) missing.push('platform_credentials');
        if (!flagOn) missing.push('shop_flag');
        break;
      case 'slider':
        if (!platformEnv('SLIDER_API_KEY') || !platformEnv('SLIDER_ENVIRONMENT'))
          missing.push('platform_credentials');
        if (!input.sliderAccountId) missing.push('account_id');
        if (!flagOn) missing.push('shop_flag');
        break;
    }
    // Pieces only Requital can set are listed before the shop's own flag:
    // turning the flag on would not help while one of them is missing.
    const first = missing[0] ?? null;
    const staffPieces = missing.filter((m) => m !== 'shop_flag');
    return {
      key,
      name: NAMES[key],
      shopFlag: flag,
      flagOn,
      ready: missing.length === 0,
      missing,
      shopMessage: first ? shopMessageFor(key, first) : null,
      // Staff are warned only about a shop whose flag is ON but that still
      // cannot use the integration: that is the "I turned it on and nothing
      // happened" case.
      platformWarning:
        flagOn && staffPieces.length > 0
          ? staffPieces.map((p) => platformWarningFor(key, p, env)).join(' ')
          : null,
    };
  });
}
