import { msg } from "./i18n/text";
import type { PublicAnalyticsConfig } from "./analytics-ids";
import type { OrderAttributionPayload } from "./attribution";

export interface Shop {
  // Every other storefront-facing endpoint (products/collections/outlets/
  // checkout) 404s for an unpublished shop — this field alone is what's
  // still exposed, specifically so ShopLayoutClient can render a branded
  // "Coming soon" placeholder instead of a dead end. See backend
  // PublicService.assertPublished.
  published: boolean;
  // Set when the shop sells in Arabic too: its pages are then also at /ar/...
  arabic?: { first: boolean } | null;
  // The language these names are in. Added by lib/api.ts, not by the server; absent = English.
  language?: "en" | "ar";
  name: string;
  displayName: string | null;
  legalName: string | null;
  trademarkFormat: "brand" | "legal";
  email: string | null;
  logoUrl: string | null;
  description: string | null;
  // The single host this shop is canonicalised to for SEO, resolved
  // server-side (backend public/canonical-origin.ts). Null-safe: every
  // consumer omits the canonical tag rather than guessing an origin.
  canonicalOrigin: string | null;
  currency: string;
  defaultLanguage: string;
  whatsappCountryCode: string | null;
  whatsappNumber: string | null;
  whatsappFloatingButtonEnabled: boolean;
  disableStoreCart: boolean;
  cartDisabledMode: "buy_now" | "contact_to_order";
  socialLinks: Record<string, string> | null;
  productDisplayOrientation: "grid" | "list";
  productImageZoomEnabled: boolean;
  showCollectionMenu: boolean;
  // True when this shop asks for a phone code before an account can be created.
  phoneOtpRequired?: boolean;
  taxRate: string;
  taxInclusive: boolean;
  taxDisplayText: string | null;
  // The shop offers gift options at checkout and keeps saved recipients.
  giftOptions?: boolean;
  // The shop sells to companies: a shopper may belong to one.
  companySales?: boolean;
  allowSameDayOrders: boolean;
  allowNextDayOrders: boolean;
  defaultDeliveryFee: string;
  deliveryTimeSlotGapMinutes: number;
  pickupTimeSlotGapMinutes: number;
  // Null = the shop promises no delivery time.
  estimatedDeliveryTimeFrom: number | null;
  estimatedDeliveryTimeTo: number | null;
  estimatedDeliveryTimeUnit: string | null;
  // #13 — shop timezone + optional "HH:MM" same-day cutoff. The storefront
  // resolves the "Earliest Delivery: Today / Tomorrow" label from these
  // (lib/earliest-delivery.ts); null cutoff ⇒ the feature is off.
  timezone: string;
  sameDayCutoffTime: string | null;
  pickupPreparationTimeMinutes: number;
  deliveryPreparationTimeMinutes: number;
  businessHours: DayHours | null;
  deliveryHours: DayHours | null;
  pickupHours: DayHours | null;
  deliveryPaymentCardOnline: boolean;
  deliveryPaymentCashOnDelivery: boolean;
  deliveryPaymentCardOnDelivery: boolean;
  pickupPaymentCardOnline: boolean;
  pickupPaymentCashOnPickup: boolean;
  pickupPaymentCardOnPickup: boolean;
  brandColor: string | null;
  secondaryColor: string | null;
  bannerUrl: string | null;
  heroText: string | null;
  faviconUrl: string | null;
  fontFamily: FontChoice | null;
  metaTitle: string | null;
  metaDescription: string | null;
  // Falls back to Theme's banner/logo server-side (see backend
  // PublicService.getShop) — never null on a shop with any branding set.
  ogImage: string | null;
  keywords: string | null;
  // Rendered in the footer's brand column — see components/Footer.tsx.
  footerLogoUrl: string | null;
  footerDescription: string | null;
  notificationText: string[] | null;
  announcementBarEnabled: boolean;
  announcementBarScrolling: boolean;
  contactNumbers: string[] | null;
  // Real multi-image slideshow banners — see components/home-layouts/
  // SlideshowHero.tsx. bannerUrl below is still used by non-slideshow
  // layouts (ClassicHero) that only ever wanted one image.
  banners: { id: number; url: string; linkUrl: string | null; order: number }[];
  // Which policy types a merchant has actually written content for — the
  // footer only links to types in this list (see components/Footer.tsx).
  policyPageTypes: string[];
  // Raw per-key overrides — see lib/theme-colors.ts for the full key list,
  // CSS var mapping, and defaults; applied in shop-context.tsx's applyTheme.
  colors: Record<string, string> | null;
  // Advanced tab — see HomepageLayout below. Always a real value (defaults
  // to "classic" server-side even for a shop that's never touched Theme).
  homepageLayout: HomepageLayout;
  // Phase C — what the Home tab renders below the banner. Always a real
  // value, same rule as homepageLayout.
  homeTabMode: HomeTabMode;
  // Theme Customizer v2 — see the enum exports below. Every field here is
  // always a real, non-null value (defaults server-side to the pre-this-
  // task behavior), same rule as homepageLayout above.
  topBarLayout: TopBarLayout;
  iconStyle: IconStyle;
  buttonRadius: ButtonRadius;
  buttonFill: ButtonFill;
  pdpLayout: PdpLayout;
  cartLayout: CartLayout;
  footerLayout: FooterLayout;
  headerDensity: Density;
  footerDensity: Density;
  // Home tab "collections" mode's own grid settings — always a real value,
  // same rule as homepageLayout above.
  collectionsGridColumns: CollectionsGridColumns;
  collectionsGridGap: CollectionsGridGap;
  collectionsGridShowTitle: boolean;
  collectionsGridImageAspectRatio: CollectionsGridAspectRatio;
  // Whether the shop's active card processor (Nomod/Stripe — see admin
  // Settings > Payment Gateways) is actually enabled, not just whether
  // card_online is offered as a payment method type at all
  // (deliveryPaymentCardOnline/pickupPaymentCardOnline above already cover
  // that). Both must be true for "Pay online" to actually work — a merchant
  // who's explicitly disabled their only card processor still has
  // deliveryPaymentCardOnline=true by default, so this second check is what
  // actually hides the option in that case.
  cardProcessorEnabled: boolean;
  // Which gateway "Pay online" goes to ("nomod", "stripe", ...), null when none is
  // usable. Only used to word the payment option.
  cardProcessor?: string | null;
  // Independent online providers (PayPal/Tabby/Tamara) currently enabled
  // for this shop — see backend PublicService.getShop /
  // PaymentSettingsService.isEnabled. Each becomes its own selectable
  // payment method at checkout, available for both delivery and pickup.
  enabledPaymentProviders: string[];
  // Null unless that provider is BOTH enabled for checkout AND has a real
  // public key configured (per-shop or the platform's own env var fallback)
  // — see backend PaymentSettingsService.resolvePublicWidgetKey. Drives
  // whether the PDP renders that provider's installment-promo widget at
  // all; entirely separate from enabledPaymentProviders above (checkout
  // method availability).
  tabbyPublicKey: string | null;
  // Tabby's banner (TabbyPromo) needs the public key AND the merchant code
  // (backend PaymentSettingsService.resolveTabbyPromo); both null unless Tabby
  // is on and both are set. The two switches say where the merchant wants it.
  tabbyMerchantCode: string | null;
  tabbyPromoOnProduct?: boolean;
  tabbyPromoOnCart?: boolean;
  tamaraPublicKey: string | null;
  // MKT-4: public pixel / measurement ids, only the configured ones; null when
  // the merchant configured none. Never contains a secret. Nothing here is
  // loaded before the visitor accepts the cookie banner (lib/analytics.ts).
  analytics?: PublicAnalyticsConfig | null;
}

// Curated list — kept in sync by hand with backend/src/theme/constants.ts
// and admin/lib/types.ts. Each value doubles as the next/font/google family
// this app preloads (see app/layout.tsx) — no arbitrary font upload.
export const FONT_CHOICES = ["inter", "poppins", "playfair-display", "roboto"] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];

// Mirrors backend/src/theme/constants.ts's HOMEPAGE_LAYOUTS by hand.
// 'custom' is reserved for a future full drag-and-drop builder — the admin
// UI can't select it yet, but the storefront's dispatch still needs a safe
// fallback for it (see app/[shop]/page.tsx) rather than assuming it can
// never appear.
export const HOMEPAGE_LAYOUTS = ["classic", "slideshow", "featured_grid", "grid_first", "custom"] as const;
export type HomepageLayout = (typeof HOMEPAGE_LAYOUTS)[number];

export const HOME_TAB_MODES = ["templates", "collections"] as const;
export type HomeTabMode = (typeof HOME_TAB_MODES)[number];

// Theme Customizer v2 — mirrors backend/src/theme/constants.ts by hand (same
// no-shared-package tradeoff as everything else on this page). See
// lib/layout.tsx (top bar/PDP/cart/checkout dispatch), lib/icon-style.ts,
// and lib/button-style.ts for where each one is actually consumed.
export const TOP_BAR_LAYOUTS = ["logo_left", "logo_center", "minimal"] as const;
export type TopBarLayout = (typeof TOP_BAR_LAYOUTS)[number];

export const ICON_STYLES = ["outline", "solid"] as const;
export type IconStyle = (typeof ICON_STYLES)[number];

export const BUTTON_RADII = ["sharp", "rounded", "pill"] as const;
export type ButtonRadius = (typeof BUTTON_RADII)[number];

export const BUTTON_FILLS = ["solid", "outline"] as const;
export type ButtonFill = (typeof BUTTON_FILLS)[number];

export const PDP_LAYOUTS = ["gallery_left", "gallery_top"] as const;
export type PdpLayout = (typeof PDP_LAYOUTS)[number];

export const CART_LAYOUTS = ["full_page", "drawer"] as const;
export type CartLayout = (typeof CART_LAYOUTS)[number];

export const FOOTER_LAYOUTS = ["columns", "centered"] as const;
export type FooterLayout = (typeof FOOTER_LAYOUTS)[number];

export const DENSITY_OPTIONS = ["compact", "regular", "spacious"] as const;
export type Density = (typeof DENSITY_OPTIONS)[number];

// Home tab "collections" mode's own grid settings — see
// components/CollectionShowcase.tsx.
export const COLLECTIONS_GRID_COLUMNS = [2, 3, 4] as const;
export type CollectionsGridColumns = (typeof COLLECTIONS_GRID_COLUMNS)[number];

export const COLLECTIONS_GRID_GAPS = ["sm", "md", "lg"] as const;
export type CollectionsGridGap = (typeof COLLECTIONS_GRID_GAPS)[number];

export const COLLECTIONS_GRID_ASPECT_RATIOS = ["square", "portrait", "landscape"] as const;
export type CollectionsGridAspectRatio = (typeof COLLECTIONS_GRID_ASPECT_RATIOS)[number];

export type DayHours = Record<string, { open: string; close: string; closed: boolean }>;

export interface Collection {
  id: number;
  name: string;
  slug: string;
  displayOrder: number;
  // The BANNER: shown only on the collection's own page.
  image: string | null;
  // Shown only in the Featured Collections circles. null/absent = first-letter placeholder.
  icon?: string | null;
  isFeatured: boolean;
  parentCollectionId: number | null;
  description: string | null;
  // Search engine listing; null = built from the name and description.
  metaTitle?: string | null;
  metaDescription?: string | null;
}

// Collection (taxonomy node) detail page — /[shop]/collections/[slug].
export interface CollectionDetail {
  id: number;
  name: string;
  slug: string;
  image: string | null;
  description: string | null;
  parentCollectionId: number | null;
  // The order the page opens in when the URL has no ?sort= (null = Newest).
  defaultSort?: string | null;
  products: CardProduct[];
}

export interface TemplateSummary {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  image: string | null;
  type: "MANUAL" | "RULE_BASED" | "COLLECTION_GROUP";
}

export interface TemplateDetail {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  image: string | null;
  products: Product[];
}

// Storefront Home tab, 'templates' mode — one section per active Template.
export interface HomepageTemplateSection {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  products: Product[];
}

export const MENU_ITEM_TYPES = ["LINK", "DROPDOWN", "MEGA"] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

export type MenuColumnLinkType = "COLLECTION" | "PRODUCT" | "CUSTOM";

export interface MenuItemCollectionRef {
  collectionId: number;
  sortOrder: number;
  collection: { id: number; name: string; slug: string } | null;
}

export interface MenuColumnLink {
  id: number;
  label: string;
  linkType: MenuColumnLinkType;
  featured: boolean;
  sortOrder: number;
  collection: { id: number; name: string; slug: string } | null;
  product: { id: number; name: string; slug: string } | null;
  customUrl: string | null;
}

export interface MenuColumn {
  id: number;
  title: string;
  sortOrder: number;
  links: MenuColumnLink[];
}

export interface MenuItemStyle {
  textColor?: string;
  backgroundColor?: string;
  borderRadius?: "none" | "slight" | "pill";
  fontWeight?: "normal" | "medium" | "bold";
  hoverBackgroundColor?: string;
}

export interface MenuItem {
  id: number;
  label: string;
  type: MenuItemType;
  style: MenuItemStyle | null;
  collectionId: number | null;
  collection: { id: number; name: string; slug: string } | null;
  collections: MenuItemCollectionRef[];
  columns: MenuColumn[];
}

export interface ProductImage {
  id: number;
  url: string;
  order: number;
  // Merchant alt text; null/absent means the product name is used.
  alt?: string | null;
}

export interface ProductAttribute {
  id: number;
  name: string;
  value: string;
  order: number;
}

export interface ProductFaq {
  id: number;
  question: string;
  answer: string;
  order: number;
}

// Product page "Additional information" accordion blocks (storefront-v2
// Phase 3D). Only visible: true blocks are ever meant to render — the
// public API still returns hidden ones too (same "backend doesn't filter,
// consumer decides" convention as everything else on this response), so
// AdditionalInfoAccordion filters client-side.
export interface ProductAdditionalInfoBlock {
  id: string;
  title: string;
  body: string;
  visible: boolean;
}

export interface ProductOptionValue {
  id: number;
  value: string;
  order: number;
  // #rrggbb, or null when the merchant chose none.
  color?: string | null;
}

export interface ProductOption {
  id: number;
  name: string;
  order: number;
  values: ProductOptionValue[];
}

// price/compareAtPrice null only for malformed/legacy data — every variant
// generated by ProductsService.updateOptions gets a real price at creation
// time (copied from the parent product), so the storefront can treat these
// as effectively always-set once hasVariants is true.
export interface ProductVariant {
  id: number;
  sku: string | null;
  barcode: string | null;
  price: string | null;
  compareAtPrice: string | null;
  imageUrl: string | null;
  optionValue1Id: number | null;
  optionValue2Id: number | null;
  optionValue3Id: number | null;
  label: string | null;
  stockQuantity: number | null; // null = no outlet context; not "unlimited" the way product-level null can mean
}

export interface Product {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  shortSummary: string | null;
  // Only present on collection-detail products (storefront-v2's "Best
  // selling" sort) — never sent by any other product list endpoint.
  salesCount?: number;
  longSummary: string | null;
  thumbnail: string;
  price: string;
  // Product-level "was" price for a merchant markdown — struck through on
  // the PDP and drives the discount badge on cards (stakeholder #6).
  // Display only, never part of order-total math.
  compareAtPrice: string | null;
  // Resolved server-side in the shop's timezone (see backend
  // product-is-new.ts) — a plain boolean, the raw expiry date is not
  // exposed. Drives the storefront "NEW" badge.
  isNew: boolean;
  // The rate this product would be taxed at, as a percentage, resolved
  // server-side from its tax class (see backend PublicService). Optional because
  // it is absent from anything cached or persisted before it shipped - see
  // lib/order-tax.ts for how an unknown rate is handled.
  taxRate?: number;
  // Per-product override of Shop.estimatedDeliveryTime{From,To,Unit} — see
  // lib/delivery-time.ts. All three null = use the shop default.
  estimatedDeliveryTimeFrom: number | null;
  estimatedDeliveryTimeTo: number | null;
  estimatedDeliveryTimeUnit: string | null;
  // How long before delivery this product must be ordered.
  noticeMinutes?: number | null;
  sku: string;
  status: string;
  trackInventory: boolean;
  collections: { id: number; name: string }[];
  brand: { id: number; name: string; logoUrl: string | null } | null;
  stockQuantity: number | null; // null = unlimited/unknown (no outlet context or not tracked)
  images: ProductImage[];
  attributes: ProductAttribute[];
  faqs: ProductFaq[];
  additionalInfo: ProductAdditionalInfoBlock[] | null;
  // Per-product opt-in gating whether the Attributes/FAQs sections below
  // render on the PDP at all — replaces the old shop-wide
  // productAttributesEnabled/productFaqsEnabled toggles. See ProductDetailClient.
  showAttributes: boolean;
  showFaqs: boolean;
  hasVariants: boolean;
  options: ProductOption[];
  variants: ProductVariant[];
  // Already fallback-resolved server-side (name / truncated description) —
  // never null, see backend PublicService.toProductResponse.
  metaTitle: string;
  metaDescription: string | null;
  // Gift Cards — when true, `price` is a placeholder; the shopper picks a
  // denomination (or a custom amount within min/max) instead. See
  // ProductDetailClient's gift-card branch.
  isGiftCard: boolean;
  giftCardDenominations: number[] | null;
  giftCardCustomAmountMin: string | null;
  giftCardCustomAmountMax: string | null;
  // Offered in the checkout add-ons popup for carts that don't already
  // contain this product.
  isCheckoutAddon: boolean;
}

// A product as lists carry it (GET ...?fields=card): what a card shows, nothing of the
// product page. `description` is then plain text, cut short.
export type CardProduct = Omit<
  Product,
  "longSummary" | "additionalInfo" | "attributes" | "faqs" | "metaTitle" | "metaDescription"
>;

export interface Brand {
  id: number;
  name: string;
  logoUrl: string | null;
}

export interface Outlet {
  id: number;
  name: string;
  nameAr: string | null;
  region?: Region | null;
  area: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  deliveryRadiusKm: number | null;
  businessHours: DayHours | null;
  isOpen: boolean;
  // Ways of ordering whose dates the shop manages (limits, closed dates, notice). Empty
  // for a shop that never set any: its checkout then works as it always did.
  managedDates?: OrderType[];
  // How long before delivery any order must be placed.
  deliveryNoticeMinutes?: number | null;
  minOrder?: Record<OrderType, string | null>;
  // Some delivery areas ask for more, up to this.
  minOrderAreasUpTo?: string | null;
}

// One day of GET /public/:shop/availability.
export interface AvailableDay {
  day: string;
  state: "open" | "full" | "closed" | "late";
  name: string | null;
  fee: { mode: "fixed" | "extra"; amount: string } | null;
  // The smallest order for this date: its own, or the shop's.
  minOrder: string | null;
  slots: { slot: string; full: boolean }[];
}

export interface DeliveryZone {
  id: number;
  name: string;
  fee: string;
  minOrderAmount: string;
}

export type OrderType = "delivery" | "pickup";
export type PaymentMethod =
  | "card_online"
  | "cash_on_delivery"
  | "card_on_delivery"
  | "cash_on_pickup"
  | "card_on_pickup"
  // Independent online providers (Payment Gateways settings) — available
  // for both delivery and pickup once enabled, unlike card_online's
  // separate delivery/pickup toggles. See shop.enabledPaymentProviders.
  | "paypal"
  | "tabby"
  | "tamara";

export interface CreateOrderPayload {
  outletId: number;
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerAddress: string;
  // Required for a delivery order in a country that has regions; omitted for
  // pickup (there is no customer address to place in a region).
  regionId?: number;
  area?: string;
  latitude?: number;
  longitude?: number;
  // Maps was unavailable and no pin was given (F9): the server geocodes or
  // accepts the typed address and flags the order for the merchant.
  addressManual?: boolean;
  deliveryDate?: string;
  deliveryTimeSlot?: string;
  deliveryNotes?: string;
  receiverMessage?: string;
  // Written in the cart, sent only when the theme's cart.orderNote is on.
  cartNote?: string;
  // A separate receiver; both or neither. Sent only when the shopper ticked
  // "Receiver is someone else".
  receiverName?: string;
  receiverPhone?: string;
  // Gift options, sent only when the shopper ticked "This is a gift".
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  recipientId?: number;
  saveRecipient?: boolean;
  // The payment page this browser went to before and may not have finished.
  previousAttempt?: string;
  // Captured from ?ref=<code> and persisted — see lib/referral.ts. An
  // unknown/expired/blocked code is silently ignored server-side, never
  // blocks checkout.
  referralCode?: string;
  // MKT-14: first/last-touch UTM + referrer, and the cookie-consent state. Click
  // ids / fbp / fbc / user agent are present only with marketing consent. Never
  // blocks checkout; see lib/attribution.ts.
  attribution?: OrderAttributionPayload;
  // Re-validated and atomically claimed server-side — unlike referralCode,
  // an invalid/expired/exhausted discount code rejects the whole checkout
  // rather than being silently dropped (see backend PublicService.createOrder).
  discountCode?: string;
  // Re-validated and atomically claimed server-side, same discipline as
  // discountCode — applies up to min(remainingBalance, order total),
  // combines with whichever paymentMethod covers any remainder.
  giftCardCode?: string;
  // CUS-6: spend the logged-in customer's store credit. A bare yes: the server
  // reads the balance and applies up to what is payable. Never an amount.
  useStoreCredit?: boolean;
  // F8: one key per checkout ATTEMPT (lib/checkout-attempt.ts). A retry of the same
  // attempt carries the same key and gets the same order back, never a second one.
  idempotencyKey?: string;
  items: { productId: number; variantId?: number; quantity: number; giftCardAmount?: number; note?: string }[];
}

export interface OrderResult {
  id: number;
  // Per-shop display number. `id` remains the identity used for URLs and every
  // API call - this is only what the customer is shown.
  shopOrderNumber: number;
  channel: string | null;
  orderType: string | null;
  paymentMethod: string | null;
  deliveryFee: string | null;
  taxAmount: string | null;
  discountCode: string | null;
  discountAmount: string | null;
  total: string;
  // The currency this order was priced in (captured at creation), the one a
  // purchase event must report - not whatever the shop is set to today.
  currency: string;
  status: string;
  paymentStatus?: string;
  customerName: string;
  // Short code the customer needs to look their order up later — there's no
  // login system, so this (not the sequential order id) is the credential.
  trackingToken: string | null;
}

// What a recovery link brings back about the buyer (GET /public/abandoned-carts/recover).
export interface RecoveredDetails {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  orderType: string | null;
  address: {
    address: string;
    regionId: number | null;
    area: string | null;
    latitude: number | null;
    longitude: number | null;
    notes: string | null;
  } | null;
}

export interface CreateOrderResponse {
  order: OrderResult;
  checkoutUrl: string | null;
}

// The ONE shape a holder of an order's tracking token may read (GET
// /public/orders/lookup). Hand-mirrored from backend/src/public/order-lookup.ts
// (PublicOrderView). Money is in `currency`, the ORDER's own captured currency.
export interface OrderLookupResult {
  // Kept for the tracking page's ownership check; never shown to a person.
  id: number;
  // The per-shop number a human is shown.
  shopOrderNumber: number;
  shopName: string;
  outletName: string;
  customerName: string;
  // The person who gets the order when it is not the customer; both null = the customer.
  receiverName: string | null;
  receiverPhone: string | null;
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  status: string;
  orderType: string | null;
  createdAt: string;
  paymentMethod: string | null;
  // The server's word on payment. Nothing in a URL is evidence of payment.
  paymentStatus: string;
  // An online (card / BNPL) method: an unpaid order is waiting on the gateway.
  onlinePayment: boolean;
  // Sent to pay and not paid yet, so not an order. Cancelled as well = its time is over.
  awaitingPayment?: boolean;
  // A gateway reported a failed payment and the order is still unpaid.
  paymentFailed: boolean;
  // YYYY-MM-DD
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  estimatedTime: string | null;
  items: {
    productName: string;
    variantLabel: string | null;
    quantity: number;
    priceAtPurchase: string;
    lineTotal: string;
    imageUrl: string | null;
    note: string | null;
  }[];
  currency: string;
  subtotal: string;
  discountCode: string | null;
  discountAmount: string | null;
  deliveryFee: string | null;
  taxAmount: string | null;
  taxInclusive: boolean;
  giftCardAmount: string | null;
  storeCreditAmount: string | null;
  total: string;
  amountDue: string;
  deliveryAddress: string | null;
  region: { id: number; nameEn: string; nameAr: string } | null;
  area: string | null;
  pickupLocation: {
    name: string;
    area: string | null;
    phone: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  hasAccount: boolean;
  // The buyer may open the delivery photo (components/DeliveryPhoto.tsx).
  hasDeliveryPhoto?: boolean;
}

// One merchant-approved review (GET /public/:shop/reviews/featured). Exactly
// these four fields: no id, contact detail, order or full name ever arrives.
// Average over every answered survey, one decimal.
export interface RatingSummary {
  average: number;
  count: number;
}

export interface FeaturedReview {
  name: string;
  rating: number;
  comment: string;
  date: string;
}

export interface SurveyLookupResult {
  shopName: string;
  rating: number | null;
  comment: string | null;
  respondedAt: string | null;
  // true = agreed to publication and not withdrawn; false = declined or
  // withdrawn; null = not answered (or no answer recorded).
  publishConsent: boolean | null;
}

// Mirrors backend/src/bio-links/bio-link-constants.ts by hand.
export type BioLinkType = "EXTERNAL_URL" | "PRODUCT" | "COLLECTION" | "TEMPLATE" | "SOCIAL_ICON";
export type BioLinkSocialPlatform =
  | "instagram"
  | "facebook"
  | "x"
  | "tiktok"
  | "whatsapp"
  | "youtube"
  | "snapchat"
  | "pinterest";

export interface BioLink {
  id: number;
  type: BioLinkType;
  label: string;
  // Present only for PRODUCT/COLLECTION/SOCIAL_ICON respectively — see backend
  // BioLinksService.listPublic, which already excludes anything unresolvable
  // (deleted/unavailable product or collection, unconfigured social platform)
  // rather than sending a broken entry.
  product?: { name: string; slug: string; thumbnail: string } | null;
  collection?: { name: string; slug: string; image: string | null; icon?: string | null } | null;
  template?: { title: string; slug: string; image: string | null } | null;
  socialPlatform?: BioLinkSocialPlatform | null;
}

// Raw bio-specific overrides only — no fallback resolution server-side (see
// backend BioLinksService.getPublicPageConfig). lib/bio-page.ts's
// resolveBioPageDisplay and lib/seo.ts's buildBioPageMetadata do that
// merging here, reusing the Shop fields already fetched via useShop().
export interface BioPageConfig {
  logoUrl: string | null;
  backgroundUrl: string | null;
  description: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
}

// Mirrors backend DiscountsService.evaluate's return shape by hand.
export interface ValidateDiscountResult {
  valid: boolean;
  reason?: string;
  // Human-readable, specific to the rejection reason (not a generic
  // "invalid code") — see backend DISCOUNT_REJECTION_MESSAGES.
  message?: string;
  discountId?: number;
  code?: string;
  type?: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING";
  discountAmount?: number;
  freeShipping?: boolean;
}

// A live auto-apply discount (no code) — mirrors backend
// DiscountsService.PublicAutoDiscount by hand. See lib/auto-discounts.ts for
// how a product's own struck-through price gets computed from this list.
export interface AutoDiscount {
  id: number;
  type: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING";
  value: string;
  appliesTo: "ALL_PRODUCTS" | "SPECIFIC_PRODUCTS" | "SPECIFIC_COLLECTIONS";
  productIds: number[];
  collectionIds: number[];
}

// Mirrors backend GiftCardsService.validateCode's return shape by hand.
export interface ValidateGiftCardResult {
  valid: boolean;
  reason?: string;
  message?: string;
  giftCardId?: number;
  code?: string;
  remainingBalance?: number;
}

export interface AbandonedCartItemInput {
  isGiftCard?: boolean;
  note?: string;
  productId: number;
  variantId?: number;
  name: string;
  variantLabel?: string;
  price: number;
  quantity: number;
  thumbnail: string;
}

// Customer-facing storefront accounts — mirrors backend
// CustomerAuthService/CustomerAccountService response shapes by hand.
export interface Customer {
  id: number;
  shopId: number;
  name: string;
  phone: string;
  email: string | null;
  emailVerified: boolean;
  registeredAt: string | null;
  createdAt: string;
}

// Session-cookie migration (security audit finding #1), phase 3 — the
// customer session is an httpOnly cookie now, set directly by the backend
// response; there's no token left in the body for the frontend to hold.
export interface CustomerAuthResult {
  customer: Customer;
}

// Same shape checkout already collects (see CreateOrderPayload) plus a
// server-generated `id` — see backend schema.prisma's comment on
// customer.addresses.
export interface CustomerAddress {
  id: string;
  label?: string;
  address: string;
  regionId?: number | null;
  region?: Region | null;
  area?: string;
  latitude?: number;
  longitude?: number;
}

export interface Occasion {
  id?: number;
  name: string;
  month: number;
  day: number;
  remind: boolean;
  remindDaysBefore: number;
}

// Someone the customer sends gifts to (backend GiftRecipientsService).
export interface SavedRecipient {
  id: number;
  name: string;
  phone: string;
  address: string | null;
  regionId: number | null;
  regionName: string | null;
  area: string | null;
  latitude: number | null;
  longitude: number | null;
  hasOrder: boolean;
  occasions: Occasion[];
}

export interface SaveRecipientInput {
  name: string;
  phone: string;
  address?: string;
  regionId?: number;
  area?: string;
  latitude?: number;
  longitude?: number;
  occasions?: Occasion[];
}

export interface MyRecipients {
  recipients: SavedRecipient[];
  // null while the shop sends no reminders. The wording is what they agree to.
  reminders: { wording: string } | null;
}

export interface LastGiftOrder {
  outletId: number;
  items: { productId: number; variantId: number | null; quantity: number }[];
  products: Product[];
}

export interface CustomerOrderSummary {
  id: number;
  // Per-shop display number. `id` remains the identity used for URLs and every
  // API call - this is only what the customer is shown.
  shopOrderNumber: number;
  // The order's own captured currency.
  currency: string;
  status: string;
  orderType: string | null;
  paymentStatus: string;
  paymentMethod: string | null;
  outletName: string;
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  customerAddress: string;
  receiverName?: string | null;
  receiverPhone?: string | null;
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  items: { productName: string; variantLabel: string | null; quantity: number; priceAtPurchase: string }[];
  deliveryFee: string | null;
  taxAmount: string | null;
  discountAmount: string | null;
  total: string;
  trackingToken: string | null;
  createdAt: string;
  // True once the merchant has generated a real (INVOICE-type) invoice for
  // this order from the admin Order detail modal's Invoice tab — the
  // storefront never generates one itself, only downloads an already-issued
  // one, so this is what gates whether "Download Invoice" renders at all.
  hasInvoice: boolean;
}

// Mirrors backend/src/policy-pages/policy-page-constants.ts by hand.
export const POLICY_PAGE_TYPES = ["TERMS", "PRIVACY", "REFUND", "PAYMENT", "SHIPPING"] as const;
export type PolicyPageType = (typeof POLICY_PAGE_TYPES)[number];
export const POLICY_PAGE_LABELS: Record<PolicyPageType, string> = {
  TERMS: msg("Terms & Conditions"),
  PRIVACY: msg("Privacy Policy"),
  REFUND: msg("Refund & Return Policy"),
  PAYMENT: msg("Payment Policy"),
  SHIPPING: msg("Shipping & Delivery Policy"),
};
export interface SearchResultItem {
  id: number;
  name: string;
  slug: string;
  thumbnail: string;
  price: string;
}

export interface SearchResponse {
  results: SearchResultItem[];
  nextCursor: string | null;
  matchType: "exact" | "fuzzy" | "none";
  suggestion: string | null;
}

export interface PolicyPage {
  type: PolicyPageType;
  content: string;
  // Search engine listing; null = the page name and its own text.
  metaTitle?: string | null;
  metaDescription?: string | null;
  updatedAt: string;
}

// A first-level administrative region of a country (an emirate, a province, a
// governorate). Options come from GET /public/:shopSlug/regions, never a
// hardcoded list: they differ per country.
export interface Region {
  id: number;
  code: string;
  nameEn: string;
  nameAr: string;
}

export interface RegionsResponse {
  // null for a shop whose country is unknown; it then has no regions either.
  country: { code: string; regionLabel: string } | null;
  regions: (Region & { sortOrder: number })[];
}

// What the /pay page renders before the customer commits. Comes from the
// READ-ONLY GET /pay/:token/summary - deliberately not GET /pay/:token, which
// mints a gateway checkout session as a side effect.
// GET /public/:shop/custom-orders/pay/:token (an admin custom order's pay page).
export type CustomOrderPayState = "payable" | "unavailable" | "paid" | "closed" | "cancelled" | "expired" | "review";
export interface CustomOrderPay {
  state: CustomOrderPayState;
  shop: { name: string; phone: string | null; email: string | null };
  bill: {
    currency: string;
    taxInclusive: boolean;
    lines: { name: string; variantLabel: string | null; quantity: number; unitPrice: string; lineTotal: string }[];
    subtotal: string;
    discount: { amount: string; code: string | null };
    deliveryFee: string | null;
    taxAmount: string | null;
    total: string | null;
  };
  fulfilment: {
    orderType: "delivery" | "pickup";
    customerName: string;
    customerAddress: string | null;
    regionName: string | null;
    area: string | null;
    deliveryDate: string | null;
    deliveryTimeSlot: string | null;
    receiverName: string | null;
    receiverPhone: string | null;
    receiverMessage: string | null;
    customerNote: string | null;
    outletName: string;
  };
  expiresAt: string | null;
  order: { shopOrderNumber: number; trackingToken: string } | null;
}

export interface PaymentLinkSummary {
  shopOrderNumber: number;
  total: string;
  currency: string;
  shopName: string;
  alreadyPaid: boolean;
  expired: boolean;
  expiresAt: string | null;
}

// CUS-11. status null = the customer has never answered (shown unticked).
export type ConsentChannel = "email" | "whatsapp" | "sms";

export interface MyConsent {
  wording: { version: string; channels: Record<ConsentChannel, string> };
  channels: { channel: ConsentChannel; status: "granted" | "withdrawn" | null }[];
}

// CUS-5. `enabled: false` (and nothing else) when the shop has loyalty off.
export type MyLoyalty =
  | { enabled: false }
  | {
      enabled: true;
      balance: number;
      entries: { id: number; type: "earn" | "clawback" | "adjust" | "redeem"; points: number; orderNumber: number | null; createdAt: string }[];
    };

// CUS-6. Balances are per currency and are never summed across currencies.
export interface MyStoreCredit {
  balances: { currency: string; balance: string; balanceMinor: number }[];
  entries: { id: number; currency: string; amount: string; type: string; createdAt: string }[];
}
