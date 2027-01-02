import type { ShopRow } from '../db/types';

// The typed registry of per-shop features (PLT-11). Every key says where its
// value lives and what it is when nothing says otherwise.
//
//   source: 'column' - an existing boolean on `shop`, read through the adapter
//                      in FeaturesService. No data moved; the merchant keeps
//                      editing the same column they always did.
//   source: 'table'  - no shop column. Value is the override row, else
//                      `default`. New features land here.
//
// `default` is what applies when nothing else decides. For a column-backed key
// it mirrors the column's own DB default (the column is NOT NULL, so it is a
// documented statement of intent, not a value any read path currently reaches).
//
// WHAT IS NOT HERE, on purpose (see docs/handoff/w1.md for the audit):
//   - tax/money booleans (taxInclusive, taxOnDelivery), payment-method toggles,
//     `published`, `disableStoreCart`, allowSameDay/NextDayOrders: merchant
//     policy or state that changes what is charged or reachable, not a
//     capability a platform grants. A platform override on those would be a
//     way to silently change someone's money.
//   - the eight booleans nothing reads (notifyWhatsapp, allowPreOrders,
//     customerConfirmationRequired, externalDeliveryEnabled,
//     asapDeliveryEnabled, deliveryCalendarEnabled, birthdayDiscountEnabled,
//     dynamicThemeBuilderEnabled). Register one together with its consumer.
type BooleanShopColumn = {
  [K in keyof ShopRow]-?: ShopRow[K] extends boolean ? K : never;
}[keyof ShopRow];

export type FeatureDef =
  | {
      source: 'column';
      column: BooleanShopColumn;
      default: boolean;
      description: string;
    }
  | { source: 'table'; default: boolean; description: string };

export const FEATURE_KEYS = {
  slider: {
    source: 'column',
    column: 'sliderEnabled',
    default: false,
    description: 'Slider on-demand courier dispatch',
  },
  customer_survey: {
    source: 'column',
    column: 'customerSurveyEnabled',
    default: false,
    description: 'Post-delivery customer survey email',
  },
  notify_email: {
    source: 'column',
    column: 'notifyEmail',
    default: false,
    description: 'Order status emails to customers',
  },
  notify_customers_whatsapp: {
    source: 'column',
    column: 'notifyCustomersWhatsapp',
    default: false,
    description: 'Order status WhatsApp messages to customers',
  },
  abandoned_cart_recovery: {
    source: 'column',
    column: 'notifyAbandonedCart',
    default: false,
    description: 'Abandoned cart recovery emails',
  },
  low_stock_digest: {
    source: 'column',
    column: 'notifyLowStockDigest',
    default: false,
    description: 'Daily low stock digest email',
  },
  auto_deduct_ingredient_stock: {
    source: 'column',
    column: 'autoDeductIngredientStock',
    default: true,
    description: 'Deduct ingredient stock when an order is confirmed',
  },
  whatsapp_floating_button: {
    source: 'column',
    column: 'whatsappFloatingButtonEnabled',
    default: false,
    description: 'Storefront WhatsApp floating button',
  },
  product_image_zoom: {
    source: 'column',
    column: 'productImageZoomEnabled',
    default: true,
    description: 'Storefront product image zoom',
  },
  collection_menu: {
    source: 'column',
    column: 'showCollectionMenu',
    default: true,
    description: 'Storefront collection menu bar',
  },
  // E1. Gates creating and enabling marketplace (Deliveroo / Talabat) channel
  // connections, so the platform grants it per shop. Deliberately NOT consulted
  // when a webhook arrives for an already-enabled connection: switching the flag
  // off must not make the platform drop orders the marketplace has accepted.
  marketplace_channels: {
    source: 'table',
    default: false,
    description: 'Marketplace channels (Deliveroo, Talabat) order intake',
  },
  // Phone OTP on customer register-claim. Gates the send/verify routes and makes
  // register demand a proof of control of the phone. Ships off with a stub delivery
  // channel. BEFORE enabling it for any shop:
  //   - a real OtpChannel (SMS/WhatsApp provider, approved templates, sender-ID
  //     registration per country) must exist: with the stub nothing is delivered
  //     and registration is impossible for that shop;
  //   - TRUST_PROXY=loopback must be set (it is in production), or every per-IP
  //     throttle is one shared bucket;
  //   - know that the per-phone (1/60s, 5/h, 10/day) and per-shop (daily cap)
  //     send caps are also a denial-of-registration lever: someone can burn a
  //     number's or a shop's quota to stop real customers getting a code;
  //   - the allowed country is read live from shop.countryCode, so changing a
  //     shop's country changes which numbers may receive a code (and E.164
  //     normalisation for numbers already stored).
  phone_otp_register: {
    source: 'table',
    default: false,
    description:
      'Phone one-time code required to register a storefront account',
  },
  // MKT-1. Gates the campaign admin routes, the send itself (re-checked by every
  // batch, so switching it off stops an in-flight campaign) and the newsletter
  // double opt-in email. Ships off; the platform turns it on per shop. BEFORE
  // enabling it for a shop: the shop needs a VERIFIED sending domain (the only
  // way a campaign is sent), and the merchant should know that unconfirmed
  // newsletter rows and customers with no recorded email consent are never mailed.
  // Enabling it ALSO requires TRUST_PROXY=loopback (set in production): the public
  // unsubscribe and newsletter-confirm routes are throttled per client IP (20/min),
  // and without it every caller shares one bucket behind the proxy.
  email_campaigns: {
    source: 'table',
    default: false,
    description: 'Consent-gated email campaigns and newsletter confirmation',
  },
  // CUS-5. The platform grant for loyalty points. The merchant's own switch is
  // loyaltyprogram.enabled (default off), so BOTH must be on for anything to be
  // earned, shown or written. Consumer: loyalty/loyalty.service.ts. Redeeming
  // points for store credit additionally needs phone_otp_register.
  loyalty: {
    source: 'table',
    default: false,
    description: 'Loyalty points earned on delivered orders',
  },
  // Nomod (UAE) Hosted Checkout. The platform grant for the gateway: with it off the
  // merchant cannot enable Nomod, the storefront never offers it and no new checkout
  // is created. GRANTED TO EVERY SHOP BY DEFAULT (the owner authorised the
  // platform-wide grant for the Nomod rollout; new shops get it too), which only makes
  // Nomod SELECTABLE: the merchant's own switch (shoppaymentprovider.enabled, default
  // off) must ALSO be on, and that needs the merchant's own API key and signing
  // secret. A platform-set shopfeatureoverride (enabled = 0) still revokes it for one
  // shop. planfeature rows already entitle every plan. Deliberately NOT consulted when a webhook, a return-page
  // confirmation, a reconciliation poll or a refund arrives for an order already
  // charged: switching the flag off must never make the platform drop money a
  // customer has paid. Consumer: payments/nomod/*.
  nomod_payments: {
    source: 'table',
    default: true,
    description: 'Nomod (UAE) hosted checkout card payments',
  },
  // Shopify integration: a merchant connects their own Shopify store; Shopify
  // orders arrive as Requital orders (source "Shopify") and fulfilment / an
  // optional cancel are written back. Ships OFF; the platform turns it on per
  // shop. Gates connecting, order import and write-back. The three Shopify
  // compliance webhooks and app/uninstalled are processed regardless of the flag
  // (privacy duties do not depend on a commercial switch). Consumer: shopify/*.
  shopify_integration: {
    source: 'table',
    default: false,
    description: 'Shopify store connection: order import and status write-back',
  },
  // Udora (Flowwow seller API) connection: order import, optional status
  // write-back. Separate from marketplace_channels on purpose (enabling one
  // never enables the other). Consumer: udora/*.
  udora_integration: {
    source: 'table',
    default: false,
    description:
      'Udora seller connection: order import and optional status write-back',
  },
  // noon.com marketplace (FBPI): products, prices, stock and orders. Also needs
  // the platform switch NOON_MARKETPLACE_ENABLED. Consumer: noon/*.
  noon_marketplace: {
    source: 'table',
    default: false,
    description:
      'noon.com marketplace: list products, sync prices and stock, import orders',
  },
  // Deliveroo sandbox mode: this shop's Deliveroo connection uses the SANDBOX
  // hosts, credentials and webhook URLs. Set only by platform staff, only for a
  // test shop (testadmin). A shop without it never touches the sandbox, and a
  // shop with it never touches production. Consumer: channels/providers/deliveroo.
  deliveroo_sandbox: {
    source: 'table',
    default: false,
    description:
      'Deliveroo sandbox mode: use the Deliveroo sandbox (test shops only)',
  },
  // Rider accounts and order offers (drivers/*). Off until the platform turns it
  // on for a shop: without it nobody can be given the Rider role or "Can also
  // deliver", and orders are not offered. Delivery runs and driver links are not
  // part of it.
  rider_accounts: {
    source: 'table',
    default: false,
    description: 'Rider accounts and order offers for the shop’s own riders',
  },
  // The till, tables and kitchen screens (pos/*). Off until the platform turns it on
  // for a shop; the shop then chooses its mode. Selling already done stays readable
  // as normal orders when it is switched off again.
  point_of_sale: {
    source: 'table',
    default: false,
    description: 'Point of sale: sell in the shop, tables and kitchen screens',
  },
  // The fuller buying: price requests, units, approval, bills and payments to suppliers
  // (buying/*). Off until the platform turns it on for a shop. Switched off again it hides
  // the screens and stops new work; orders, stock and bills stay as they are.
  buying_plus: {
    source: 'table',
    default: false,
    description:
      'Buying: price requests, supplier prices, approval, supplier bills and payments',
  },
  // Companies, quotes, invoices and what is owed (company-sales/*). Off until the platform
  // turns it on for a shop. Switched off again it hides the screens and closes the
  // customer's links; orders and invoices stay as they are.
  company_sales: {
    source: 'table',
    default: false,
    description:
      'Company sales: companies, quotes, company invoices, repeating orders and money owed',
  },
  // Double entry from what the shop does (books/*). Off until the platform turns it on for a
  // shop, and nothing is written until the owner presses "Start". Switched off again it hides
  // the screens; entries stay.
  books: {
    source: 'table',
    default: false,
    description:
      'The books: money owed, costs, profit, and entries for an accountant',
  },
  // Lets one shop turn Arabic on while the platform switch "arabic_texts_approved" is
  // still off, for a test. Consumer: translations/arabic-access.service.ts.
  arabic_early_access: {
    source: 'table',
    default: false,
    description:
      'Arabic before approval: this shop may turn Arabic on although the shopper texts are not approved yet (testing only)',
  },
  // Lets one shop see Plan & Billing while Platform admin holds Stripe TEST keys.
  // Consumer: billing/billing-access.service.ts. No effect once the keys are live.
  billing_test: {
    source: 'table',
    default: false,
    description:
      'Billing test: this shop sees plans and payments while Stripe is in test mode (test shops only)',
  },
} as const satisfies Record<string, FeatureDef>;

export type FeatureKey = keyof typeof FEATURE_KEYS;

export const FEATURE_KEY_LIST = Object.keys(FEATURE_KEYS) as FeatureKey[];

export function isFeatureKey(key: string): key is FeatureKey {
  return (FEATURE_KEY_LIST as string[]).includes(key);
}
