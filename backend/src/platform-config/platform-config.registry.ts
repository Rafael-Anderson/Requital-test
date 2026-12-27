// The ONE list of platform keys a platform admin may edit in Platform admin >
// Settings > Environment variables, plus the server-only keys that page lists as
// read-only status. Editable = the same names as PLATFORM_CREDENTIAL_ENV (the
// startup sanitiser's list); a spec pins that the two sets are equal.
//
// Effective value of an editable key = the platform setting (platformsetting,
// encrypted), else the server .env value, else not configured. Read it ONLY
// through platformEnv() in platform-config.store.ts; tools/check-platform-config.js
// fails a direct process.env read of any of these names.

import {
  appOrigin,
  appStoreListingUrl,
  SHOPIFY_APP_HANDLE_RE,
} from '../shopify/shopify-config';
import {
  MAX_PAGES_CEILING,
  MODEL_ID_RE,
} from '../scan/extractors/scan-ai-config';
import { vapidPublicKey } from '../push/vapid';
import {
  APPLE_ID_RE,
  readApplePrivateKey,
  readFirebaseClient,
  readFirebaseSender,
} from '../push/app-keys';
import { APP_VERSION_RE, storeUrlProblem } from '../app-version/app-version';

export type PlatformKeyTest =
  'whatsapp' | 'resend' | 'resend_domains' | 'anthropic';

// Values the noon switch accepts (on/off, plus the 1/true/0/false an older
// backend/.env may hold).
const NOON_SWITCH_VALUES = new Set(['on', 'off', '1', '0', 'true', 'false']);

export interface EditablePlatformKey {
  name: string;
  group: string;
  description: string;
  // A secret is never shown back, a non-secret id is never shown back either
  // (no API returns any value); `secret` only picks the input type.
  secret: boolean;
  // Returns an error message, or null when the (sanitised) value is acceptable.
  validate: (value: string) => string | null;
  test?: PlatformKeyTest;
}

export interface ServerOnlyKey {
  name: string;
  group: 'Server only';
  description: string;
  // false = not readable by this process at all (a frontend build-time value).
  backendVisible: boolean;
}

const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\/|^www\./i;

// Shared shape rules for every secret-like value: no URL (a webhook URL pasted
// into a key field was the production incident behind JOB A), no whitespace
// inside, a sane length.
export function basicSecretProblem(value: string): string | null {
  if (!value) return 'Enter a value.';
  if (value.length > 4096) return 'This value is too long.';
  if (URL_LIKE.test(value))
    return 'This looks like a URL. Paste the key itself, not a link.';
  if (/\s/.test(value)) return 'Remove the spaces or line breaks.';
  return null;
}

const secret = (extra?: (v: string) => string | null) => (v: string) =>
  basicSecretProblem(v) ?? (extra ? extra(v) : null);

const STRIPE_SECRET = /^(sk|rk)_(live|test)_[A-Za-z0-9]+$/;
const STRIPE_WEBHOOK = /^whsec_[A-Za-z0-9+/=_-]+$/;
const ALERT_EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const RESEND_KEY = /^re_[A-Za-z0-9_-]+$/;
const ANTHROPIC_KEY = /^sk-ant-[A-Za-z0-9_-]+$/;

const decimalIn = (min: number, max: number, what: string) => (v: string) => {
  if (!/^\d+(\.\d+)?$/.test(v)) return `Enter ${what} as a number, like 0.10.`;
  const n = Number(v);
  return n >= min && n <= max
    ? null
    : `Enter ${what} between ${min} and ${max}.`;
};
const appVersion = (v: string) =>
  APP_VERSION_RE.test(v) ? null : 'Enter a version like 1.2.0.';
const intIn = (min: number, max: number) => (v: string) =>
  /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max
    ? null
    : `Enter a whole number from ${min} to ${max}.`;

export const EDITABLE_PLATFORM_KEYS: readonly EditablePlatformKey[] = [
  // Slider
  {
    name: 'SLIDER_API_KEY',
    group: 'Slider',
    description: 'Requital partner API key for Slider on-demand delivery.',
    secret: true,
    validate: secret(),
  },
  {
    name: 'SLIDER_ENVIRONMENT',
    group: 'Slider',
    description: 'Which Slider API to use: sandbox or production.',
    secret: false,
    validate: (v) =>
      v === 'sandbox' || v === 'production'
        ? null
        : 'Enter sandbox or production.',
  },
  {
    name: 'SLIDER_WEBHOOK_TOKEN',
    group: 'Slider',
    description: 'Token Slider sends with its delivery status webhooks.',
    secret: true,
    validate: secret(),
  },
  // Resend
  {
    name: 'ALERT_EMAILS',
    group: 'Problem emails',
    description:
      'Who gets an email when something breaks. One address, or a few with commas between them. Empty: every platform admin.',
    secret: false,
    validate: (v) =>
      v.split(',').every((e) => ALERT_EMAIL.test(e.trim()))
        ? null
        : 'Enter email addresses with commas between them.',
  },
  {
    name: 'OUTSIDE_CHECK_URL',
    group: 'Problem emails',
    description:
      'The address of the outside check on Cloudflare. It ends in .workers.dev. Empty: the check still runs from GitHub.',
    secret: false,
    validate: (v) =>
      /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.workers\.dev\/?$/.test(v)
        ? null
        : 'Enter the address Cloudflare shows. It starts with https:// and ends in .workers.dev.',
  },
  {
    name: 'RESEND_API_KEY',
    group: 'Email (Resend)',
    description: 'Sends every platform and merchant email.',
    secret: true,
    validate: secret((v) =>
      RESEND_KEY.test(v) ? null : 'A Resend API key starts with re_.',
    ),
    test: 'resend',
  },
  {
    name: 'RESEND_DOMAINS_API_KEY',
    group: 'Email (Resend)',
    description: 'Manages merchant sending domains (full-access key).',
    secret: true,
    validate: secret((v) =>
      RESEND_KEY.test(v) ? null : 'A Resend API key starts with re_.',
    ),
    test: 'resend_domains',
  },
  // Phone notifications (web push)
  {
    name: 'WEB_PUSH_PRIVATE_KEY',
    group: 'Phone notifications',
    description:
      "Signs notifications to riders' phones. Make one once and keep it: a new key silences every phone until its rider turns notifications on again. Without it the app still works and checks for new orders by itself while it is open.",
    secret: true,
    validate: secret((v) =>
      vapidPublicKey(v)
        ? null
        : 'This is not a notification key. Press "Make a key".',
    ),
  },
  // Alerts in the phone app. Whole files, pasted as they are.
  {
    name: 'FIREBASE_SERVICE_ACCOUNT',
    group: 'Phone notifications',
    description:
      'Lets Requital send alerts to the Android app. Firebase > Project settings > Service accounts > Generate new private key. Open the file, copy everything in it and paste it here.',
    secret: true,
    validate: (v) =>
      readFirebaseSender(v)
        ? null
        : 'This is not the service account file. Paste everything in it, from { to }.',
  },
  {
    name: 'FIREBASE_ANDROID_CONFIG',
    group: 'Phone notifications',
    description:
      'Tells the Android app which Firebase project it belongs to. Firebase > Project settings > General > Your apps > google-services.json. Open the file, copy everything in it and paste it here.',
    secret: false,
    validate: (v) =>
      readFirebaseClient(v)
        ? null
        : 'This is not google-services.json for the app io.requital.app. Paste everything in it, from { to }.',
  },
  {
    name: 'APPLE_PUSH_KEY',
    group: 'Phone notifications',
    description:
      'Lets Requital send alerts to the iPhone app. Apple Developer > Keys > a key with Apple Push Notifications service. Paste everything in the .p8 file.',
    secret: true,
    validate: (v) =>
      readApplePrivateKey(v)
        ? null
        : 'This is not the key file from Apple. Paste everything in the .p8 file.',
  },
  {
    name: 'APPLE_PUSH_KEY_ID',
    group: 'Phone notifications',
    description: 'The ten letters and numbers Apple shows next to that key.',
    secret: false,
    validate: (v) =>
      APPLE_ID_RE.test(v) ? null : 'Enter the ten capital letters and numbers.',
  },
  {
    name: 'APPLE_TEAM_ID',
    group: 'Phone notifications',
    description:
      'The Team ID on the Membership page of the Apple Developer account.',
    secret: false,
    validate: (v) =>
      APPLE_ID_RE.test(v) ? null : 'Enter the ten capital letters and numbers.',
  },
  // Phone app
  {
    name: 'APP_MIN_VERSION_ANDROID',
    group: 'Phone app',
    description:
      'The oldest Android app version that still works. Anyone on an older one is asked to update before they can go on. Leave it empty to allow every version.',
    secret: false,
    validate: appVersion,
  },
  {
    name: 'APP_STORE_URL_ANDROID',
    group: 'Phone app',
    description:
      'Where the "Update now" button leads on Android: the app\'s page on play.google.com.',
    secret: false,
    validate: (v) => storeUrlProblem(v, 'play.google.com'),
  },
  {
    name: 'APP_MIN_VERSION_IOS',
    group: 'Phone app',
    description:
      'The oldest iPhone app version that still works. Anyone on an older one is asked to update before they can go on. Leave it empty to allow every version.',
    secret: false,
    validate: appVersion,
  },
  {
    name: 'APP_STORE_URL_IOS',
    group: 'Phone app',
    description:
      'Where the "Update now" button leads on iPhone: the app\'s page on apps.apple.com.',
    secret: false,
    validate: (v) => storeUrlProblem(v, 'apps.apple.com'),
  },
  // AI document reading (Scan to Stock)
  {
    name: 'ANTHROPIC_API_KEY',
    group: 'AI document reading',
    description:
      'Anthropic API key used by Scan to Stock to read invoices and receipts. Without it every scan uses the basic scanner.',
    secret: true,
    validate: secret((v) =>
      ANTHROPIC_KEY.test(v)
        ? null
        : 'An Anthropic API key starts with sk-ant-.',
    ),
    test: 'anthropic',
  },
  {
    name: 'SCAN_AI_MODEL',
    group: 'AI document reading',
    description:
      'Claude model id for reading documents. Default claude-haiku-5-5.',
    secret: false,
    validate: (v) =>
      MODEL_ID_RE.test(v)
        ? null
        : 'Enter a Claude model id, like claude-haiku-5-5.',
    test: 'anthropic',
  },
  {
    name: 'SCAN_AI_INPUT_USD_PER_MTOK',
    group: 'AI document reading',
    description:
      'Input price in USD per million tokens, for the cost estimate. Default 0.10.',
    secret: false,
    validate: decimalIn(0, 1000, 'the price'),
  },
  {
    name: 'SCAN_AI_OUTPUT_USD_PER_MTOK',
    group: 'AI document reading',
    description:
      'Output price in USD per million tokens, for the cost estimate. Default 0.50.',
    secret: false,
    validate: decimalIn(0, 1000, 'the price'),
  },
  {
    name: 'SCAN_AI_MONTHLY_LIMIT_DEFAULT',
    group: 'AI document reading',
    description:
      'AI scans each shop may use per month unless its own limit is set. Default 100.',
    secret: false,
    validate: intIn(0, 100000),
  },
  {
    name: 'SCAN_AI_MAX_PAGES',
    group: 'AI document reading',
    description: 'Most PDF pages the AI reader accepts in one scan. Default 5.',
    secret: false,
    validate: intIn(1, MAX_PAGES_CEILING),
  },
  // Platform WhatsApp
  {
    name: 'PLATFORM_WHATSAPP_PHONE_NUMBER_ID',
    group: 'Platform WhatsApp',
    description:
      'Phone Number ID of the Requital WhatsApp account that alerts merchants.',
    secret: false,
    validate: (v) =>
      /^\d{10,20}$/.test(v)
        ? null
        : 'The Phone Number ID is 10 to 20 digits (Meta Business Manager > WhatsApp > API setup).',
    test: 'whatsapp',
  },
  {
    name: 'PLATFORM_WHATSAPP_ACCESS_TOKEN',
    group: 'Platform WhatsApp',
    description: 'Access token for the Requital WhatsApp account.',
    secret: true,
    validate: secret(),
    test: 'whatsapp',
  },
  // Shopify
  {
    name: 'SHOPIFY_API_KEY',
    group: 'Shopify',
    description: 'Client ID of the Requital Shopify app.',
    secret: false,
    validate: secret(),
  },
  {
    name: 'SHOPIFY_API_SECRET',
    group: 'Shopify',
    description: 'Client secret of the Requital Shopify app (signs webhooks).',
    secret: true,
    validate: secret(),
  },
  {
    name: 'SHOPIFY_APP_URL',
    group: 'Shopify',
    description:
      'Public origin of this API (for example https://api.requital.io).',
    secret: false,
    validate: (v) =>
      appOrigin(v)
        ? null
        : 'Enter an https origin, like https://api.requital.io.',
  },
  {
    name: 'SHOPIFY_SCOPES',
    group: 'Shopify',
    description:
      'Extra Shopify scopes, comma separated (the required ones are always added).',
    secret: false,
    validate: (v) =>
      /^[a-z_]{1,80}(,[a-z_]{1,80})*$/.test(v.replace(/\s+/g, ''))
        ? null
        : 'Enter scope names separated by commas, like read_products.',
  },
  {
    name: 'SHOPIFY_APP_HANDLE',
    group: 'Shopify',
    description:
      'The app handle from shopify.app.toml (lowercase, used in the Shopify admin app link).',
    secret: false,
    validate: (v) =>
      SHOPIFY_APP_HANDLE_RE.test(v)
        ? null
        : 'Enter the handle in lowercase letters, digits and dashes, like requital.',
  },
  {
    name: 'SHOPIFY_APP_STORE_URL',
    group: 'Shopify',
    description:
      'The Shopify App Store listing URL merchants install from (https://apps.shopify.com/...).',
    secret: false,
    validate: (v) =>
      appStoreListingUrl(v)
        ? null
        : 'Enter the listing URL, like https://apps.shopify.com/requital.',
  },
  // Requital charging merchants. Never the shops' payment keys: a separate Stripe account.
  {
    name: 'BILLING_STRIPE_SECRET_KEY',
    group: 'Billing (Requital plans)',
    description:
      'Secret key of the Stripe account that charges merchants for Requital. Not the key shops use for their own customers. A test key keeps billing visible to test shops only.',
    secret: true,
    validate: secret((v) =>
      STRIPE_SECRET.test(v)
        ? null
        : 'A Stripe secret key starts with sk_test_, sk_live_, rk_test_ or rk_live_.',
    ),
  },
  {
    name: 'BILLING_STRIPE_WEBHOOK_SECRET',
    group: 'Billing (Requital plans)',
    description:
      'Signing secret of the webhook that Stripe sends to /billing/webhook.',
    secret: true,
    validate: secret((v) =>
      STRIPE_WEBHOOK.test(v)
        ? null
        : 'A Stripe webhook signing secret starts with whsec_.',
    ),
  },
  // Payment fallbacks (used only by shops that have not set their own keys)
  {
    name: 'STRIPE_SECRET_KEY',
    group: 'Payment fallbacks',
    description: 'Platform Stripe secret key, used when a shop has none.',
    secret: true,
    validate: secret((v) =>
      STRIPE_SECRET.test(v)
        ? null
        : 'A Stripe secret key starts with sk_live_, sk_test_, rk_live_ or rk_test_.',
    ),
  },
  {
    name: 'STRIPE_WEBHOOK_SECRET',
    group: 'Payment fallbacks',
    description: 'Signing secret of the platform Stripe webhook.',
    secret: true,
    validate: secret((v) =>
      STRIPE_WEBHOOK.test(v)
        ? null
        : 'A Stripe webhook secret starts with whsec_.',
    ),
  },
  ...(
    [
      ['TELR_STORE_ID', 'Telr store ID (provider not live yet).', false],
      ['TELR_AUTH_KEY', 'Telr auth key (provider not live yet).', true],
      [
        'PAYTABS_PROFILE_ID',
        'PayTabs profile ID (provider not live yet).',
        false,
      ],
      [
        'PAYTABS_SERVER_KEY',
        'PayTabs server key (provider not live yet).',
        true,
      ],
      ['TABBY_PUBLIC_KEY', 'Platform Tabby public key.', false],
      ['TABBY_SECRET_KEY', 'Platform Tabby secret key.', true],
      ['TABBY_WEBHOOK_SECRET', 'Platform Tabby webhook secret.', true],
      ['TAMARA_PUBLIC_KEY', 'Platform Tamara public key.', false],
      ['TAMARA_TOKEN', 'Platform Tamara API token.', true],
      [
        'TAMARA_NOTIFICATION_TOKEN',
        'Platform Tamara notification token.',
        true,
      ],
      ['PAYPAL_CLIENT_ID', 'Platform PayPal client ID.', false],
      ['PAYPAL_CLIENT_SECRET', 'Platform PayPal client secret.', true],
      ['PAYPAL_WEBHOOK_ID', 'Platform PayPal webhook ID.', false],
    ] as const
  ).map(([name, description, isSecret]) => ({
    name,
    group: 'Payment fallbacks',
    description,
    secret: isSecret,
    validate: secret(),
  })),
  // noon marketplace: the platform-wide switch. A shop also needs its own
  // noon_marketplace feature flag. Falls back to backend/.env, as before.
  {
    name: 'NOON_MARKETPLACE_ENABLED',
    group: 'noon',
    description:
      'Turns the noon marketplace integration on platform-wide: on or off. A shop also needs its own noon_marketplace flag. Off means no noon call, webhook or sweep runs for any shop.',
    secret: false,
    validate: (v) =>
      NOON_SWITCH_VALUES.has(v.trim().toLowerCase())
        ? null
        : 'Enter on or off.',
  },
  // Deliveroo. The sandbox pair is used only by shops a platform admin marked
  // with the per-shop "Deliveroo sandbox mode" flag; every other shop uses the
  // production pair, and only once DELIVEROO_ENVIRONMENT is production.
  {
    name: 'DELIVEROO_ENVIRONMENT',
    group: 'Deliveroo',
    description:
      'Which Deliveroo API live shops use: sandbox (not live yet, no shop calls production) or production. Shops in Deliveroo sandbox mode always use the sandbox.',
    secret: false,
    validate: (v) =>
      v === 'sandbox' || v === 'production'
        ? null
        : 'Enter sandbox or production.',
  },
  {
    name: 'DELIVEROO_SANDBOX_CLIENT_ID',
    group: 'Deliveroo',
    description:
      'Deliveroo sandbox client ID (Retail Platform Suite). Used only by shops in Deliveroo sandbox mode.',
    secret: false,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_SANDBOX_CLIENT_SECRET',
    group: 'Deliveroo',
    description:
      'Deliveroo sandbox client secret. Used only by shops in Deliveroo sandbox mode.',
    secret: true,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_SANDBOX_WEBHOOK_SECRET',
    group: 'Deliveroo',
    description:
      'Webhook secret shown in the Deliveroo Developer Portal for the sandbox webhooks. Verifies every sandbox webhook.',
    secret: true,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_SANDBOX_TEST_WEBHOOK_SECRET',
    group: 'Deliveroo',
    description:
      'Sandbox test webhook secret (optional). The "test" secret on the Deliveroo Developer Portal\'s Webhook secrets page. Also accepted on the sandbox webhook addresses, never on production ones.',
    secret: true,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_PRODUCTION_CLIENT_ID',
    group: 'Deliveroo',
    description:
      'Deliveroo production client ID. Used only when DELIVEROO_ENVIRONMENT is production.',
    secret: false,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_PRODUCTION_CLIENT_SECRET',
    group: 'Deliveroo',
    description:
      'Deliveroo production client secret. Used only when DELIVEROO_ENVIRONMENT is production.',
    secret: true,
    validate: secret(),
  },
  {
    name: 'DELIVEROO_PRODUCTION_WEBHOOK_SECRET',
    group: 'Deliveroo',
    description:
      'Webhook secret shown in the Deliveroo Developer Portal for the production webhooks.',
    secret: true,
    validate: secret(),
  },
];

export const SERVER_ONLY_KEYS: readonly ServerOnlyKey[] = [
  [
    'CREDENTIAL_ENCRYPTION_KEY',
    'Encrypts stored credentials, including these settings.',
  ],
  ['DATABASE_URL', 'Database connection, with its password.'],
  ['JWT_SECRET', 'Signs staff sessions.'],
  ['CUSTOMER_JWT_SECRET', 'Signs shopper sessions.'],
  ['PLATFORM_JWT_SECRET', 'Signs platform admin sessions.'],
  ['CSRF_SECRET', 'Signs CSRF tokens.'],
  ['INTERNAL_API_SECRET', 'Signs storefront server requests.'],
  ['S3_ACCESS_KEY_ID', 'File storage access key.'],
  ['S3_SECRET_ACCESS_KEY', 'File storage secret.'],
  [
    'TAMARA_API_URL',
    'Tamara API host (a host change would redirect shop tokens).',
  ],
  [
    'PAYPAL_API_URL',
    'PayPal API host (a host change would redirect shop credentials).',
  ],
  ['ERROR_TRACKING_WEBHOOK_URL', 'Where server errors are posted.'],
]
  .map(([name, description]) => ({
    name,
    group: 'Server only' as const,
    description,
    backendVisible: true,
  }))
  .concat(
    [
      [
        'NEXT_PUBLIC_API_URL',
        'Public API origin, built into the admin and storefront.',
      ],
      [
        'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY',
        'Maps key, built into the admin and storefront.',
      ],
    ].map(([name, description]) => ({
      name,
      group: 'Server only' as const,
      description,
      backendVisible: false,
    })),
  );

const EDITABLE = new Map(EDITABLE_PLATFORM_KEYS.map((k) => [k.name, k]));

export function editableKey(name: string): EditablePlatformKey | undefined {
  return EDITABLE.get(name);
}

export const EDITABLE_PLATFORM_KEY_NAMES = EDITABLE_PLATFORM_KEYS.map(
  (k) => k.name,
);
