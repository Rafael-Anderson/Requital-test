// Single source of truth for which gateways have a credential form in the
// admin Payment Gateways settings page, and what fields each one needs.
// Mirrored by hand in admin/lib/types.ts (no shared package between backend
// and admin — same tradeoff as every other admin/backend constant mirror in
// this codebase, e.g. theme/constants.ts).
//
// Cash on Delivery deliberately has no entry here — it has no credentials
// and isn't part of PaymentProviderRegistry; it's a plain visibility toggle
// on the two existing shop.deliveryPaymentCashOnDelivery/
// pickupPaymentCashOnPickup booleans (see PaymentSettingsService).
export const PAYMENT_GATEWAY_PROVIDERS = [
  'nomod',
  'stripe',
  'paypal',
  'tabby',
  'tamara',
] as const;
export type PaymentGatewayProvider = (typeof PAYMENT_GATEWAY_PROVIDERS)[number];

// "Card processing" — mutually exclusive, pick one. Every other provider in
// PAYMENT_GATEWAY_PROVIDERS is independent (of this choice and of each
// other).
export const CARD_PROCESSOR_PROVIDERS: PaymentGatewayProvider[] = [
  'nomod',
  'stripe',
];

export interface CredentialFieldDef {
  key: string;
  label: string;
  // false = a plain setting (a base URL, a yes/no), shown back to the admin as typed
  // instead of masked. Absent means a secret: write-only, never returned.
  secret?: boolean;
  // true = may be left unset (and cleared by saving it blank).
  optional?: boolean;
}

// Field shapes:
// - stripe: matches the real implementation's two existing env vars
//   (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) exactly, now sourceable
//   per-shop instead of only from the platform env var.
// - tabby/tamara: now real integrations (see providers/tabby-payment.provider.ts
//   / tamara-payment.provider.ts) — publicKey/secretKey/webhookSecret/
//   merchantCode and publicKey/apiUrl/apiToken/notificationToken
//   respectively, matching those providers' own env var fallbacks
//   (TABBY_PUBLIC_KEY/TABBY_SECRET_KEY/TABBY_WEBHOOK_SECRET,
//   TAMARA_PUBLIC_KEY/TAMARA_API_URL/TAMARA_TOKEN/
//   TAMARA_NOTIFICATION_TOKEN). Was a single-field placeholder from the
//   earlier structural-stub task. Tamara's publicKey and Tabby's
//   merchantCode are unused by the real checkout integration (see each
//   field's own comment below) — they're solely for the PDP's client-side
//   installment-promo widgets.
// - paypal: standard PayPal REST API OAuth2 client-credentials shape
//   (clientId/clientSecret), plus webhookId — the Webhook ID PayPal issues
//   per registered webhook, required by their remote
//   verify-webhook-signature call (see providers/paypal-payment.provider.ts).
// - nomod: Hosted Checkout. apiKey (sent as X-API-KEY) and webhookSecret (the
//   whsec_... signing secret of the Hosted Checkout webhook) are secrets;
//   baseUrl (an allow-listed Nomod host, default api.nomod.com) and
//   allowPartialRefunds ('true' | 'false', default full refunds only) are plain
//   optional settings. See payments/nomod/.
export const PROVIDER_CREDENTIAL_FIELDS: Record<
  PaymentGatewayProvider,
  CredentialFieldDef[]
> = {
  nomod: [
    { key: 'apiKey', label: 'API Key' },
    { key: 'webhookSecret', label: 'Webhook Signing Secret (whsec_...)' },
    {
      key: 'baseUrl',
      label: 'API base URL (leave blank for https://api.nomod.com)',
      secret: false,
      optional: true,
    },
    {
      key: 'allowPartialRefunds',
      label: 'Allow partial refunds through Nomod',
      secret: false,
      optional: true,
    },
  ],
  stripe: [
    { key: 'secretKey', label: 'Secret Key' },
    { key: 'webhookSecret', label: 'Webhook Secret' },
  ],
  paypal: [
    { key: 'clientId', label: 'Client ID' },
    { key: 'clientSecret', label: 'Client Secret' },
    { key: 'webhookId', label: 'Webhook ID' },
  ],
  tabby: [
    // The public key and merchant code are PUBLIC (Tabby's own docs: "Snippets
    // only need your Public Key and merchant code, never expose the Secret Key
    // in frontend code"), so they are plain settings, shown back as typed. They
    // feed the TabbyPromo banner (PaymentSettingsService.resolveTabbyPromo).
    { key: 'publicKey', label: 'Public Key', secret: false },
    { key: 'secretKey', label: 'Secret Key' },
    { key: 'webhookSecret', label: 'Webhook Secret' },
    {
      key: 'merchantCode',
      label: 'Merchant Code',
      secret: false,
      optional: true,
    },
    // 'true' | 'false'; absent = on. The banner still needs Tabby on, a public
    // key and a merchant code.
    {
      key: 'promoOnProduct',
      label: 'Show Tabby banner on product pages',
      secret: false,
      optional: true,
    },
    {
      key: 'promoOnCart',
      label: 'Show Tabby banner on the cart page',
      secret: false,
      optional: true,
    },
  ],
  tamara: [
    // publicKey has no bearing on the real checkout integration (that only
    // ever needs apiToken, server-side) — it exists purely for
    // PaymentSettingsService.resolvePublicWidgetKey, which feeds Tamara's
    // client-side installment-promo widget on the PDP (a separate, optional
    // feature from actual checkout — see that widget's own component).
    { key: 'publicKey', label: 'Public Key' },
    { key: 'apiUrl', label: 'API URL' },
    { key: 'apiToken', label: 'API Token' },
    { key: 'notificationToken', label: 'Notification Token' },
  ],
};
