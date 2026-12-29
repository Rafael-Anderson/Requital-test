// AUTO-GENERATED ONCE from prisma/schema.prisma by scripts/generate-db-types.ts.
// schema.prisma has since been removed — this file is now the source of
// truth for row shapes. Edit by hand going forward.

export interface OrderRow {
  id: number;
  shopId: number;
  // The language the shopper ordered in: 'en', 'ar', or NULL when not recorded.
  language?: string | null;
  // Admin custom orders (migration 20261206100000); NULL on every other order.
  draftOrderId?: number | null;
  createdByUserId?: number | null;
  adminSource?: string | null;
  manualPaymentMethod?: string | null;
  manualPaymentReference?: string | null;
  // Per-shop display number (migration 20260923130000). `id` stays the identity
  // for every FK, URL and gateway round trip; this is only ever shown to a
  // human. Unique per (shopId, shopOrderNumber).
  shopOrderNumber: number;
  outletId: number;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerAddress: string;
  regionId: number | null;
  area: string | null;
  deliveryDate: Date | null;
  deliveryTimeSlot: string | null;
  deliveryNotes: string | null;
  receiverMessage: string | null;
  // Written by the shopper in the cart (theme setting cart.orderNote).
  cartNote: string | null;
  // The person who gets the order, when it is not the customer. NULL both = the customer.
  receiverName: string | null;
  receiverPhone: string | null;
  // Gift options (migration 20270117100000); see common/order-gift.ts.
  isGift: boolean;
  giftHidePrices: boolean;
  giftHideSender: boolean;
  channel: string | null;
  // Where the order came from (migration 20261208100000, orders/order-sources.ts).
  // NULL = unknown (orders before the column); read through effectiveOrderSourceSql.
  source?: string | null;
  orderType: string | null;
  paymentMethod: string | null;
  status: string;
  paymentStatus: string;
  deliveryFee: string | null;
  taxAmount: string | null;
  discountId: number | null;
  discountCode: string | null;
  discountAmount: string | null;
  giftCardId: number | null;
  giftCardCode: string | null;
  giftCardAmount: string | null;
  // CUS-6: paid with store credit (NULL = none). total is unchanged.
  storeCreditAmount: string | null;
  total: string;
  createdAt: Date;
  paymentLinkToken: string | null;
  paymentLinkExpiresAt: Date | null;
  trackingToken: string | null;
  ingredientsConsumedAt: Date | null;
  // Set when the order was created (or first consumed) by code that writes
  // orderstockconsumption. NULL = LEGACY, restocks stay recipe-driven.
  consumptionRecordedAt: Date | null;
  cashCollectedAt: Date | null;
  cashCollectedBy: number | null;
  // Set instead of cashCollectedBy when a delivery-run DRIVER took the cash
  // (migration 20261030100000). At most one of the two is non-NULL.
  cashCollectedByDriverId: number | null;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
  // The platform base the rate below is expressed against, and the rate
  // itself, frozen at creation. NULL on any order placed before migration
  // 20260926220000 - deliberately not backfilled, because "the rate this
  // order used" and "the rate that existed that day" are different claims
  // and only the first belongs here. Treat NULL as unknown, never as 1.
  rateBaseCurrency: string | null;
  exchangeRate: string | null;
  // Where the order came from (migration 20261005110000). A real JSON column, so
  // auto-parsed. NULL = UNKNOWN, never "direct". Shape: shop-analytics/attribution.ts.
  // Never spread this row into a response without stripping it: it can hold
  // click ids / fbp / fbc / user agent (see stripAttribution).
  attributionJson: unknown;
  // Migration 20261119100000: a delivery order placed with a typed address and no
  // map pin because Maps was unavailable (the merchant should confirm it).
  addressUnverified: boolean;
  // Staff hid the delivery photo from the buyer. NULL = not hidden.
  deliveryPhotoHiddenAt: Date | null;
  // Accepted although its day or slot was full (migration 20270116100000): 'paid_late',
  // 'payment_link' or 'staff'. NULL = within the limits. Staff only.
  overLimit: string | null;
  // Staff marked a preparing order ready to leave. Not a status.
  readyAt: Date | null;
  // F1 (migration 20261129100000): the customer's map pin at checkout, used as the
  // courier dropoff point. NULL = no pin (never a guess). Personal data: nulled on
  // anonymisation and stripped from every response (stripAttribution).
  dropoffLatitude: number | null;
  dropoffLongitude: number | null;
  // F8 (migration 20261120100000): the storefront checkout's per-attempt key and a
  // fingerprint of the request it arrived with. NULL for every other channel and
  // for orders placed before this existed. Never returned to a client
  // (stripAttribution removes both).
  idempotencyKey: string | null;
  idempotencyFingerprint: string | null;
  // Lease held while a request asks a payment gateway for a session for this order
  // (same migration). NULL when nobody is.
  paymentSessionClaimedAt: Date | null;
  // Who holds that lease (a random token); guards recording a session and releasing
  // the lease. NULL when nobody does.
  paymentSessionClaimToken: string | null;
  // When "we received your order" was announced (CAS from NULL, so once).
  placedNotifiedAt: Date | null;
  staffPushedAt: Date | null;
  // The checkout URL last handed to the shopper for this order and when (DB clock);
  // lets a replay return the same open session. Internal: stripAttribution removes it.
  paymentSessionUrl: string | null;
  paymentSessionAt: Date | null;
  paymentSessionStartedAt: Date | null;
  // Migration 20270203100000. Money really received (card or cash); NULL = not recorded.
  // Internal, like paymentSessionAmount (what the gateway was asked for).
  paidAmount?: string | null;
  paymentSessionAmount?: string | null;
  paymentAbandonedAt: Date | null;
  // 1 = sent to pay online and not paid: not an order yet (payments.md).
  awaitingPayment: boolean;
  onlinePaidAt: Date | null;
  // The till bill this order was made from.
  posTabId: number | null;
}

export interface MapsErrorLogRow {
  shopId: number;
  code: string;
  host: string;
  hitCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
}

export interface OrdernoteRow {
  id: number;
  orderId: number;
  authorUserId: number;
  note: string;
  createdAt: Date;
}

export interface AuditlogRow {
  id: number;
  shopId: number;
  // NULL when a delivery-run driver acted (migration 20261030100000); the
  // attribution is then actorLabel, e.g. "driver Ahmed".
  actorUserId: number | null;
  actorLabel: string | null;
  action: string;
  entityType: string;
  entityId: number | null;
  before: unknown | null;
  after: unknown | null;
  metadata: unknown | null;
  createdAt: Date;
}

export interface WebhookeventRow {
  id: number;
  shopId: number;
  source: string;
  eventType: string;
  result: string;
  createdAt: Date;
}

export interface PlatformadminRow {
  id: number;
  email: string;
  passwordHash: string;
  name: string;
  failedLoginAttempts: number;
  lastFailedLoginAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface PlatformauditlogentryRow {
  id: number;
  platformAdminId: number;
  action: string;
  shopId: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface ExternaldeliveryRow {
  id: number;
  orderId: number;
  carrier: string;
  vehicleType: string | null;
  price: string;
  destination: string;
  status: string;
  createdAt: Date;
  provider: string;
  sliderOrderNumber: number | null;
  trackingUrl: string | null;
  driverName: string | null;
  driverPhone: string | null;
  driverLat: string | null;
  driverLng: string | null;
  estimatedDeliveryMinutes: number | null;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
  // Slider tracking (migration 20261217100000). NULL = unknown / not yet.
  reportedStatus: string | null;
  unknownStatus: string | null;
  statusChangedAt: Date | null;
  lastReportAt: Date | null;
  lastPolledAt: Date | null;
  nextPollAt: Date | null;
  pollFailures: number;
  riderAssignedAt: Date | null;
  pickedUpAt: Date | null;
  inTransitAt: Date | null;
  atDropoffAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  failureAlertedAt: Date | null;
  deliveredOutcome: string | null;
  deliveredAppliedAt: Date | null;
  codType: string | null;
  codAmount: string | null;
  codCollectedAt: Date | null;
  driverVehicle: string | null;
  dispatchedAt: Date | null;
  pickupLat: string | null;
  pickupLng: string | null;
  dropoffLat: string | null;
  dropoffLng: string | null;
}

export interface SliderwebhookcallRow {
  id: number;
  receivedAt: Date;
  outcome: string;
  reason: string | null;
  tokenHeader: string | null;
  shopId: number | null;
  orderId: number | null;
  sliderOrderNumber: number | null;
  reportedStatus: string | null;
}

export interface SurveyresponseRow {
  id: number;
  shopId: number;
  orderId: number;
  token: string;
  rating: number | null;
  comment: string | null;
  respondedAt: Date | null;
  createdAt: Date;
  // NULL = unknown/legacy (never consent), 1 = agreed, 0 = declined
  // (migration 20261023100000).
  publishConsent: number | null;
  // NULL = not shown on the storefront.
  featuredAt: Date | null;
}

// What an order currently holds out of ingredient stock, per line identity
// (migration 20261010100000). Hand-maintained like every row type here.
export interface OrderstockconsumptionRow {
  id: number;
  shopId: number;
  orderId: number;
  productId: number;
  variantId: number | null;
  ingredientId: number;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderitemRow {
  id: number;
  orderId: number;
  productId: number;
  productName: string;
  variantId: number | null;
  variantLabel: string | null;
  quantity: number;
  priceAtPurchase: string;
  autoDiscountAmount: string | null;
  // What this line COST at order time, captured alongside the price it
  // sold for. NULL for every order placed before 20260921120000 and for
  // any line whose cost could not be determined (an ingredient with no
  // costPerUnit, a product with no costPrice) - 'unknown' rather than 0,
  // because a 0 cost reads as 100% margin.
  unitCost: string | null;
  // Always 'AED' today; exists so the captured cost is unambiguous once
  // multi-currency lands (audit D6) instead of needing a guess-migration.
  unitCostCurrency: string;
  // The tax this line actually bore, captured at order time (migration
  // 20260929170000). All three are NULL for every order placed before that
  // migration, and NULL means UNKNOWN, never zero - a consumer must not read a
  // NULL taxAmount as an untaxed line. `taxRate` is stored separately from
  // `taxClassId` on purpose: the class reference goes NULL if the merchant later
  // deletes the class, and the rate charged has to survive that.
  taxClassId: number | null;
  taxRate: string | null;
  taxAmount: string | null;
  note: string | null;
  // Marketplace orders only (migration 20261112100000): the discount the
  // marketplace states it applied to this whole line. NULL = not stated, which
  // is not the same as zero. priceAtPurchase stays the price BEFORE it.
  marketplaceDiscountAmount: string | null;
}

export interface OrderreturnRow {
  id: number;
  orderId: number;
  reason: string;
  refundAmount: string;
  refundMethod: string;
  providerRefundReference: string | null;
  giftCardRefundAmount: string;
  storeCreditRefundAmount: string;
  restocked: boolean;
  status: string;
  providerRefundStatus: string | null;
  manualRefundNote: string | null;
  manualRefundBy: string | null;
  manualRefundAt: Date | null;
  refundRetryAt: Date | null;
  providerRefundKey: string | null;
  staffUserId: number;
  createdAt: Date;
}

export interface OrderreturnitemRow {
  id: number;
  orderReturnId: number;
  orderItemId: number;
  quantity: number;
}

export interface InvoiceRow {
  id: number;
  orderId: number;
  shopId: number;
  type: string;
  invoiceNumber: string;
  issuedAt: Date;
  subtotal: string;
  taxAmount: string;
  total: string;
  notes: string | null;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
  // When the order moved on after this invoice was issued (migration
  // 20260930160000): items edited, delivery fee changed, order cancelled, or a
  // return processed. NULL means it still describes its order. Records the FIRST
  // divergence, not the latest. Never set on a PACKING_SLIP, which renders live
  // and so cannot be out of date.
  supersededAt: Date | null;
  // Everything the document renders, frozen at issue (migration 20260930120000).
  // NULL on the invoices that predate it, which fall back to live rendering, and
  // NULL on every PACKING_SLIP by design - that one is a live cash-collection
  // document. A real MySQL JSON column, so mysql2 hands it back already parsed.
  // `unknown` already admits null, which is the no-snapshot case.
  snapshotJson: unknown;
  // Which shape snapshotJson is in; see INVOICE_SNAPSHOT_VERSION. An unrecognised
  // value falls back to live rendering rather than being misread.
  snapshotVersion: number | null;
  // How the order was priced, captured at issue (migration 20260929170000).
  // `subtotal` above is the sum of `priceAtPurchase * quantity`, so on an
  // inclusive shop it ALREADY contains the tax and the document must not print
  // Tax as a further addend. Frozen rather than read live from the shop, for the
  // same reason `currency` is.
  taxInclusive: boolean;
}

// A credit note: a DOCUMENT reversing (part of) an issued INVOICE (migration
// 20261006100000). It never changes an order, payment, refund or return amount.
// Every money column is frozen at issue and NOT NULL; `snapshotJson` (a real JSON
// column, so mysql2 hands it back parsed) holds everything else the document
// prints. `returnId` is set only for reason 'return', and is UNIQUE.
export interface CreditnoteRow {
  id: number;
  shopId: number;
  orderId: number;
  invoiceId: number;
  number: string;
  reason: string;
  returnId: number | null;
  currency: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  snapshotJson: unknown;
  snapshotVersion: number;
  createdBy: number | null;
  createdAt: Date;
}

export interface InvoicecounterRow {
  shopId: number;
  type: string;
  lastNumber: number;
}

export interface PaymenttransactionRow {
  id: number;
  orderId: number;
  gateway: string;
  gatewayReference: string;
  providerChargeReference: string | null;
  amount: string;
  status: string;
  createdAt: Date;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
}

export interface ProductRow {
  // Notice this product needs before a slot. NULL = the shop's own.
  leadMinutes?: number | null;
  // 'custom_item' | 'custom_item_untaxed' for the system carriers of draft-order
  // custom lines (migration 20261206100000); NULL for every real product.
  systemRole?: string | null;
  id: number;
  shopId: number;
  name: string;
  description: string | null;
  shortSummary: string | null;
  longSummary: string | null;
  thumbnail: string;
  price: string;
  compareAtPrice: string | null;
  costPrice: string | null;
  sku: string;
  barcode: string | null;
  status: string;
  trackInventory: boolean;
  continueSellingOutOfStock: boolean;
  usesIngredients: boolean;
  chargeTax: boolean;
  // Tax class assignment (migration 20260929120000). NULL is a real state -
  // "no class of its own" - and the per-line computation falls back to the
  // shop default. `chargeTax` above was the backfill source and remains part of
  // the CSV import/export contract; it is NOT the pricing input.
  taxClassId: number | null;
  isCheckoutAddon: boolean;
  // "New" badge (stakeholder #6). isNew: merchant flag. newUntil: read via
  // `DATE_FORMAT(newUntil, '%Y-%m-%d') AS newUntil` in every SELECT that
  // needs it, so it arrives as a 'YYYY-MM-DD' string (or null), never a
  // timezone-ambiguous mysql2 Date. A raw `SELECT *` would give a Date —
  // callers that don't alias it must not rely on this field.
  isNew: boolean;
  newUntil: string | null;
  // Per-product override of shop.estimatedDeliveryTime{From,To,Unit} (PDP
  // "Delivered in X" line). All three null = use the shop default; all
  // three must be set together (enforced at the DTO layer, not here) —
  // see storefront/lib/delivery-time.ts's resolveDeliveryTimeEstimate.
  estimatedDeliveryTimeFrom: number | null;
  estimatedDeliveryTimeTo: number | null;
  estimatedDeliveryTimeUnit: string | null;
  showVariants: boolean;
  showAttributes: boolean;
  showFaqs: boolean;
  isGiftCard: boolean;
  giftCardDenominations: unknown | null;
  giftCardCustomAmountMin: string | null;
  giftCardCustomAmountMax: string | null;
  vendor: string | null;
  productType: string | null;
  physicalProduct: boolean;
  weight: string | null;
  weightUnit: string;
  dimensions: string | null;
  createdAt: Date;
  slug: string;
  metaTitle: string | null;
  metaDescription: string | null;
  additionalInfo: ProductAdditionalInfoBlock[] | null;
  brandId: number | null;
}

export interface UrlRedirectRow {
  id: number;
  shopId: number;
  fromPath: string;
  toTarget: string;
  statusCode: number;
  active: boolean;
  hitCount: number;
  lastHitAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotFoundLogRow {
  id: number;
  shopId: number;
  path: string;
  hitCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  lastReferrer: string | null;
}

export interface BrandRow {
  id: number;
  shopId: number;
  name: string;
  logoUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// Product page "Additional information" accordion blocks (storefront-v2
// Phase 3D) — admin-authored, ordered, individually hideable.
export interface ProductAdditionalInfoBlock {
  id: string;
  title: string;
  body: string;
  visible: boolean;
}

export interface NotifysubscriptionRow {
  id: number;
  shopId: number;
  language?: string | null;
  productId: number;
  variantId: number | null;
  email: string;
  createdAt: Date;
  notifiedAt: Date | null;
}

export interface ProductimageRow {
  id: number;
  productId: number;
  url: string;
  order: number;
  alt: string | null;
}

export interface ProductattributeRow {
  id: number;
  productId: number;
  name: string;
  value: string;
  order: number;
}

export interface ProductfaqRow {
  id: number;
  productId: number;
  question: string;
  answer: string;
  order: number;
}

export interface ProductoptionRow {
  id: number;
  productId: number;
  name: string;
  order: number;
}

export interface ProductoptionvalueRow {
  id: number;
  optionId: number;
  value: string;
  order: number;
  // #rrggbb; NULL = the merchant chose no colour.
  color: string | null;
}

export interface CollectionRow {
  id: number;
  shopId: number;
  name: string;
  slug: string;
  displayOrder: number;
  // The BANNER (collection page only). See `icon` for the Featured Collections circle.
  image: string | null;
  // Shown only in the Featured Collections circles. NULL = first-letter placeholder.
  icon: string | null;
  isFeatured: boolean;
  parentCollectionId: number | null;
  description: string | null;
  // 'manual' (hand-picked via productcollection) or 'automated' (rules).
  collectionType: string;
  matchMode: string;
  // One of collections/collection-sort.ts's keys, or NULL (= Newest).
  defaultSort: string | null;
  createdAt: Date;
  metaTitle: string | null;
  metaDescription: string | null;
}

export interface CollectionruleRow {
  id: number;
  shopId: number;
  collectionId: number;
  field: string;
  operator: string;
  value: string | null;
  position: number;
}

export interface ProductcollectionRow {
  productId: number;
  collectionId: number;
}

export interface TagRow {
  id: number;
  shopId: number;
  name: string;
}

export interface ProducttagRow {
  productId: number;
  tagId: number;
}

export interface ProductvariantRow {
  id: number;
  productId: number;
  sku: string | null;
  barcode: string | null;
  price: string | null;
  compareAtPrice: string | null;
  weight: string | null;
  imageId: number | null;
  order: number;
  optionValue1Id: number | null;
  optionValue2Id: number | null;
  optionValue3Id: number | null;
  createdAt: Date;
}

export interface ShopRow {
  id: number;
  // Leave links to empty collections out of the menu (off until the owner asks).
  hideEmptyMenuLinks: boolean;
  name: string;
  subdomain: string;
  currency: string;
  createdAt: Date;
  published: boolean;
  updatedAt: Date;
  displayName: string | null;
  legalName: string | null;
  trademarkFormat: string;
  logoUrl: string | null;
  email: string | null;
  whatsappCountryCode: string | null;
  whatsappNumber: string | null;
  description: string | null;
  country: string | null;
  // ISO 3166-1 alpha-2, derived from `country` (see shop/constants.ts). NULL
  // means unknown, never "assume UAE".
  countryCode: string | null;
  address: string | null;
  timezone: string;
  // Same-day delivery cutoff (stakeholder #13). "HH:MM" wall-clock in the
  // shop's timezone, or null when the shop doesn't advertise a same-day
  // earliest-delivery estimate. See storefront/lib/earliest-delivery.ts.
  sameDayCutoffTime: string | null;
  notifyWhatsapp: boolean;
  notifyCustomersWhatsapp: boolean;
  notifyEmail: boolean;
  notifyAbandonedCart: boolean;
  abandonedCartWindowMinutes: number;
  notifyLowStockDigest: boolean;
  lowStockDigestLastSentAt: Date | null;
  autoDeductIngredientStock: boolean;
  whatsappCredentials: string | null;
  sliderAccountId: string | null;
  sliderEnabled: boolean;
  // Auto-redirect old-website URLs by exact slug (default on).
  autoRedirectOldUrls: boolean;
  suspendedAt: Date | null;
  trn: string | null;
  websiteUrl: string | null;
  customDomain: string | null;
  domainType: string;
  // Custom-domain ownership verification (docs/plans/custom-domain-resolver.md
  // Phase 2). customDomainStatus: null | 'pending' | 'verifying' | 'verified'
  // | 'failed' (see custom-domain.constants.ts). customDomainVerifiedKey is
  // DB-GENERATED (= customDomain while verified, else NULL) purely to back a
  // verified-only UNIQUE index for CD2 — never written by app code.
  customDomainStatus: string | null;
  customDomainVerifyToken: string | null;
  customDomainVerifiedAt: Date | null;
  customDomainClaimedAt: Date | null;
  customDomainLastCheckedAt: Date | null;
  customDomainVerifiedKey: string | null;
  operatingModel: string | null;
  branchCount: string | null;
  businessType: string | null;
  defaultLanguage: string;
  // Google Merchant Center feed secret (migration 20261222100000). NULL = public.
  merchantFeedToken: string | null;
  // WhatsApp order confirmation to the customer (migration 20261221100000).
  // NULL template name / language = the defaults (order_confirmation / en).
  waConfirmEnabled: boolean;
  waConfirmTemplateName: string | null;
  waConfirmTemplateLanguage: string | null;
  waConfirmTemplateNameAr: string | null;
  waConfirmTemplateLanguageAr: string | null;
  defaultDeliveryFee: string;
  taxDisplayText: string | null;
  productDisplayOrientation: string;
  productImageZoomEnabled: boolean;
  showCollectionMenu: boolean;
  allowPreOrders: boolean;
  customerConfirmationRequired: boolean;
  externalDeliveryEnabled: boolean;
  asapDeliveryEnabled: boolean;
  deliveryCalendarEnabled: boolean;
  businessHours: string | null;
  whatsappFloatingButtonEnabled: boolean;
  birthdayDiscountEnabled: boolean;
  productEditorMode: string;
  customerSurveyEnabled: boolean;
  // The buyer sees the delivery photo (tracking page, delivered email). Default off.
  sendDeliveryPhotoToCustomer: boolean;
  // The shop promises a delivery time (estimatedDeliveryTime*). Default off.
  showDeliveryTime: boolean;
  // Gift options at checkout with saved recipients, and emails before a saved date. Default off.
  giftOptionsEnabled: boolean;
  occasionRemindersEnabled: boolean;
  // Arabic for shoppers (migration 20270120100000). All default off.
  arabicEnabled: boolean;
  arabicFirst: boolean;
  invoiceBilingual: boolean;
  disableStoreCart: boolean;
  cartDisabledMode: string;
  dynamicThemeBuilderEnabled: boolean;
  socialLinks: unknown | null;
  paymentGateway: string;
  deliveryPaymentCardOnline: boolean;
  deliveryPaymentCashOnDelivery: boolean;
  deliveryPaymentCardOnDelivery: boolean;
  pickupPaymentCardOnline: boolean;
  pickupPaymentCashOnPickup: boolean;
  pickupPaymentCardOnPickup: boolean;
  deliveryHours: unknown | null;
  pickupHours: unknown | null;
  deliveryTimeSlotGapMinutes: number;
  deliveryPreparationTimeMinutes: number;
  deliveryPreparationPlusDeliveryTimeMinutes: number;
  estimatedDeliveryTimeFrom: number;
  estimatedDeliveryTimeTo: number;
  estimatedDeliveryTimeUnit: string;
  pickupTimeSlotGapMinutes: number;
  pickupPreparationTimeMinutes: number;
  pickupPreparationPlusTimeMinutes: number;
  allowSameDayOrders: boolean;
  allowNextDayOrders: boolean;
  taxRate: string;
  taxInclusive: boolean;
  // false preserves the behaviour order-pricing.ts has always had (tax on the
  // goods subtotal only). Read by the per-line computation, not by B1.
  taxOnDelivery: boolean;
  // STF-3 (migration 20261021110000): every staff user must have two-factor.
  require2fa: boolean;
  // PLT-1 (migration 20261124100000): why suspendedAt is set. 'platform' |
  // 'billing' | 'cancelled'; NULL = not suspended. Written by the platform
  // suspend/unsuspend actions only in this slice.
  suspensionReason: string | null;
  // The "Get ready to open" list (migration 20270127100000). Since: written at
  // sign-up, NULL for older shops, which never see it. Done: complete or hidden.
  getReadySince: Date | null;
  getReadyDoneAt: Date | null;
  // The practice of another shop (migration 20270213100000, pos/practice). NULL: a real one.
  practiceOfShopId: number | null;
  practiceKind: string | null;
}

// PLT-1 (migration 20261124100000). Platform-owned: no shopId.
export interface PlanRow {
  id: number;
  code: string;
  name: string;
  // 'active' | 'retired'
  status: string;
  // 'legacy' | 'standard' | 'comp'
  kind: string;
  isSelectable: boolean;
  // Orders per calendar month; NULL = no ceiling. Soft: never blocks.
  orderSoftCeiling: number | null;
  sortOrder: number;
  description: string | null;
  createdAt: Date;
}

export interface PlanfeatureRow {
  planId: number;
  featureKey: string;
  entitled: boolean;
}

// Empty until the owner sets a price book.
export interface PlanpriceRow {
  id: number;
  planId: number;
  currency: string;
  // 'month' | 'year'
  billingInterval: string;
  // DECIMAL(12,3) as a string (major units).
  amount: string;
  stripePriceId: string | null;
  active: boolean;
  createdAt: Date;
}

// Exactly one current row per shop. NULL = unknown (a legacy shop has no
// currency, interval, period, trial or Stripe id).
export interface ShopsubscriptionRow {
  shopId: number;
  planId: number;
  // 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled'
  status: string;
  // 'legacy' | 'trial' | 'stripe' | 'comp'
  source: string;
  currency: string | null;
  billingInterval: string | null;
  planPriceId: number | null;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  stripeSubscriptionId: string | null;
  pastDueSince: Date | null;
  graceEndsAt: Date | null;
  suspendedSince: Date | null;
  pendingPlanId: number | null;
  pendingPlanPriceId: number | null;
  // 'test' | 'live'
  stripeMode: string | null;
  stripeScheduleId: string | null;
  stripeSyncedAt: Date | null;
  note: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubscriptioneventRow {
  id: number;
  shopId: number;
  fromStatus: string | null;
  toStatus: string;
  fromPlanId: number | null;
  toPlanId: number;
  reason: string;
  // 'merchant' | 'platform_admin' | 'stripe' | 'system'
  actorType: string;
  actorId: number | null;
  stripeEventId: string | null;
  metadata: unknown;
  createdAt: Date;
}

// A switch for the whole platform. No row = off.
export interface PlatformswitchRow {
  name: string;
  enabled: boolean;
  // platformadmin id
  updatedBy: number | null;
  updatedAt: Date;
}

export interface ShopfeatureoverrideRow {
  shopId: number;
  featureKey: string;
  enabled: boolean;
  note: string | null;
  // platformadmin id; NULL once that admin row is gone. Never a merchant user.
  updatedBy: number | null;
  updatedAt: Date;
}

export interface TaxclassRow {
  id: number;
  shopId: number;
  name: string;
  // A percentage (DECIMAL(5,2)), not money - deliberately not the
  // DECIMAL(65,30) money convention. Arrives as a string from mysql2.
  rate: string;
  // 'standard' | 'zero' | 'exempt' | 'out_of_scope'. See TAX_CLASS_TYPES;
  // zero and exempt are both 0% but are not interchangeable on a VAT return.
  type: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PolicypageRow {
  id: number;
  shopId: number;
  type: string;
  content: string;
  updatedAt: Date;
  metaTitle: string | null;
  metaDescription: string | null;
}

export interface BannerimageRow {
  id: number;
  shopId: number;
  url: string;
  linkUrl: string | null;
  order: number;
}

export interface BiolinkRow {
  id: number;
  shopId: number;
  type: string;
  label: string | null;
  url: string | null;
  productId: number | null;
  collectionId: number | null;
  templateId: number | null;
  socialPlatform: string | null;
  order: number;
  active: boolean;
  clickCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BiolinkpageconfigRow {
  id: number;
  shopId: number;
  logoUrl: string | null;
  backgroundUrl: string | null;
  description: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
}

export interface TemplateRow {
  id: number;
  shopId: number;
  title: string;
  slug: string;
  description: string | null;
  image: string | null;
  type: string;
  rules: unknown | null;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
}

export interface TemplateproductRow {
  templateId: number;
  productId: number;
  sortOrder: number;
}

export interface TemplatecollectionRow {
  templateId: number;
  collectionId: number;
  sortOrder: number;
}

export interface MenuitemRow {
  id: number;
  shopId: number;
  label: string;
  type: string;
  collectionId: number | null;
  displayOrder: number;
  style: MenuItemStyle | null;
  createdAt: Date;
}

// Per-nav-item button styling (storefront-v2 Phase 1B).
export interface MenuItemStyle {
  textColor?: string;
  backgroundColor?: string;
  borderRadius?: 'none' | 'slight' | 'pill';
  fontWeight?: 'normal' | 'medium' | 'bold';
  hoverBackgroundColor?: string;
}

export interface MenuitemcollectionRow {
  menuItemId: number;
  collectionId: number;
  sortOrder: number;
}

export interface MenucolumnRow {
  id: number;
  menuItemId: number;
  title: string;
  sortOrder: number;
}

export interface MenucolumnlinkRow {
  id: number;
  menuColumnId: number;
  label: string;
  linkType: string;
  collectionId: number | null;
  productId: number | null;
  customUrl: string | null;
  featured: boolean;
  sortOrder: number;
}

export interface AffiliateRow {
  id: number;
  shopId: number;
  name: string;
  mobile: string;
  status: string;
  createdAt: Date;
}

export interface AffiliatecodeRow {
  id: number;
  shopId: number;
  affiliateId: number;
  code: string;
  promotionFor: string;
  status: string;
  commissionType: string;
  commissionValue: string;
  validFrom: Date | null;
  validUntil: Date | null;
  createdAt: Date;
}

export interface AffiliateorderRow {
  id: number;
  shopId: number;
  orderId: number;
  affiliateCodeId: number;
  commissionAmount: string;
  status: string;
  createdAt: Date;
}

export interface ShoppaymentproviderRow {
  id: number;
  shopId: number;
  provider: string;
  enabled: boolean;
  credentials: string | null;
  webhookToken: string | null;
  // NULL = unknown/ok; 'rejected' = the provider refused the shop's own keys.
  credentialStatus: string | null;
  credentialStatusAt: Date | null;
  credentialAlertedAt: Date | null;
  updatedAt: Date;
}

export interface NewslettersubscriberRow {
  id: number;
  shopId: number;
  email: string;
  source: string;
  createdAt: Date;
  // MKT-1: NULL = unconfirmed (every pre-existing row). Only a set value is consent.
  confirmedAt: Date | null;
  confirmTokenHash: string | null;
  confirmSentAt: Date | null;
}

export interface CustomerRow {
  id: number;
  shopId: number;
  language?: string | null;
  name: string;
  phone: string;
  email: string | null;
  birthday: Date | null;
  addresses: unknown | null;
  // JSON array of product ids — see CustomerAccountService wishlist methods.
  // Same as `addresses` above (real MySQL JSON type, mysql2 pool
  // auto-parses); bare `unknown` rather than `unknown | null` only to avoid
  // adding a no-redundant-type-constituents lint finding — NULL is still a
  // valid value.
  wishlist: unknown;
  createdAt: Date;
  passwordHash: string | null;
  // Computed: 1 for a guest record, NULL for an account. Part of the unique key
  // (shopId, phone, guestSlot): one guest record per number, any number of accounts.
  guestSlot?: number | null;
  // Legacy BOOLEAN, never written by any code and no longer read. Trust lives in
  // verifiedEmail below.
  emailVerified: boolean;
  // The address the owner proved by clicking a link (NULL = none). The ONLY
  // address a password reset is sent to; written only by the verification
  // endpoint. See migration 20261101100000.
  verifiedEmail: string | null;
  emailVerifiedAt: Date | null;
  registeredAt: Date | null;
  lastDataExportAt: Date | null;
  failedLoginAttempts: number;
  lastFailedLoginAt: Date | null;
  // When the holder last proved control of `phone` with a one-time code (NULL =
  // never). See PhoneOtpService.
  phoneVerifiedAt: Date | null;
}

export interface PhoneotpRow {
  id: number;
  shopId: number;
  // E.164 (normalizePhoneToE164 with the shop's countryCode), not the raw spelling.
  phone: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  proofHash: string | null;
  proofExpiresAt: Date | null;
  proofUsedAt: Date | null;
  createdAt: Date;
}

export interface CustomerrefreshtokenRow {
  id: number;
  customerId: number;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CustomerauthtokenRow {
  id: number;
  customerId: number;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface OutletRow {
  id: number;
  shopId: number;
  name: string;
  nameAr: string | null;
  email: string | null;
  whatsapp: string | null;
  active: boolean;
  regionId: number | null;
  area: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  businessHours: unknown | null;
  closedOverride: boolean;
  closedOverrideSetAt: Date | null;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryRadiusKm: number | null;
  createdAt: Date;
}

export interface DeliveryzoneRow {
  id: number;
  outletId: number;
  name: string;
  fee: string;
  minOrderAmount: string;
  isActive: boolean;
  lat: string | null;
  lng: string | null;
  radiusKm: string | null;
  createdAt: Date;
  // NULL until a merchant reviews the zone's region mapping.
  mappingConfirmedAt: Date | null;
}

export interface RegionRow {
  id: number;
  countryCode: string;
  code: string;
  nameEn: string;
  nameAr: string;
  parentRegionId: number | null;
  sortOrder: number;
}

export interface DeliveryzoneregionRow {
  zoneId: number;
  regionId: number;
}

export interface IngredientRow {
  id: number;
  shopId: number;
  name: string;
  unit: string;
  trackInventory: boolean;
  image: string | null;
  description: string | null;
  costPerUnit: string | null;
  supplier: string | null;
  categoryId: number | null;
  shadowProductId: number | null;
  shadowVariantId: number | null;
  createdAt: Date;
}

export interface IngredientcategoryRow {
  id: number;
  shopId: number;
  name: string;
  createdAt: Date;
}

export interface BranchroleRow {
  id: number;
  shopId: number;
  name: string;
  permissions: unknown;
  createdAt: Date;
}

export interface UseroutletroleRow {
  id: number;
  userId: number;
  outletId: number;
  branchRoleId: number;
  createdAt: Date;
}

export interface OutletingredientstockRow {
  outletId: number;
  ingredientId: number;
  stockQuantity: number;
  lowStockThreshold: number | null;
  // INV-5. NULL = unknown (no suggestion), never 0.
  reorderPoint: number | null;
  reorderQuantity: number | null;
}

export interface ProductingredientRow {
  id: number;
  shopId: number;
  productId: number;
  variantId: number | null;
  ingredientId: number;
  quantityPerUnit: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StockmovementRow {
  id: number;
  shopId: number;
  productId: number | null;
  variantId: number | null;
  ingredientId: number | null;
  type: string;
  reason: string | null;
  delta: number;
  outletId: number;
  toOutletId: number | null;
  note: string | null;
  actorUserId: number | null;
  createdAt: Date;
  scanBatchId: number | null;
}

export interface ScanbatchRow {
  id: number;
  shopId: number;
  imageUrl: string;
  actorUserId: number;
  createdAt: Date;
}

export interface ScansettingsRow {
  id: number;
  shopId: number;
  excludeKeywords: unknown;
  includeKeywords: unknown;
  defaultOutletId: number | null;
  unmatchedBehavior: string;
  aiScanningEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ScanailimitRow {
  shopId: number;
  monthlyLimit: number;
  updatedAt: Date;
  updatedBy: number | null;
}

export interface ScanaiusageRow {
  id: number;
  shopId: number;
  userId: number | null;
  createdAt: Date;
  model: string;
  documentType: string;
  pages: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: string | null;
  outcome: string;
  httpStatus: number | null;
  durationMs: number | null;
}

export interface ThemesettingsRow {
  id: number;
  shopId: number;
  templateId: number | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  brandColor: string | null;
  secondaryColor: string | null;
  heroText: string | null;
  faviconUrl: string | null;
  fontFamily: string | null;
  footerLogoUrl: string | null;
  footerDescription: string | null;
  // Real JSON column as of 20260816130000_fix_notification_text_column (was
  // LONGTEXT — see that migration's comment) — mysql2 now auto-parses it on
  // read, same as every other real JSON column in this schema.
  notificationText: string[] | null;
  announcementBarEnabled: boolean;
  announcementBarScrolling: boolean;
  // Real JSON columns as of 20260816140000_fix_contact_numbers_colors_columns
  // (were LONGTEXT — see that migration's comment) — same fix as
  // notificationText above, just applied one PR later once the sibling bug
  // was confirmed to be live-crashing two real shops.
  contactNumbers: string[] | null;
  colors: Record<string, string> | null;
  homepageLayout: string;
  homeTabMode: string;
  topBarLayout: string;
  iconStyle: string;
  buttonRadius: string;
  buttonFill: string;
  pdpLayout: string;
  cartLayout: string;
  checkoutLayout: string;
  footerLayout: string;
  headerDensity: string;
  footerDensity: string;
  collectionsGridColumns: number;
  collectionsGridGap: string;
  collectionsGridShowTitle: boolean;
  collectionsGridImageAspectRatio: string;
  updatedAt: Date;
}

export interface ShopseosettingsRow {
  id: number;
  shopId: number;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImage: string | null;
  keywords: string | null;
  aiReadersBlocked: boolean;
}

export interface UserRow {
  id: number;
  shopId: number;
  outletId: number | null;
  // NULL for a rider or cashier who logs in with the phone.
  email: string | null;
  name: string;
  passwordHash: string;
  // E.164; also a login identifier. One per shop, not globally unique.
  phone: string | null;
  role: string;
  // 1 for the shop's one Owner, else NULL (unique per shop).
  isOwner: number | null;
  disabledAt: Date | null;
  invitePending: boolean;
  canDeliver: boolean;
  emailVerified: boolean;
  // S1a (migration 20261024100000): set by a platform-admin 2FA reset; AuthGuard
  // confines the user to the enrolment routes until they enrol again.
  mustEnrol2fa: boolean;
  failedLoginAttempts: number;
  lastFailedLoginAt: Date | null;
  createdAt: Date;
}

export interface RefreshtokenRow {
  id: number;
  userId: number;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  // STF-4 (migration 20261021100000). NULL = written before the column existed.
  userAgent: string | null;
  ip: string | null;
}

// STF-3 (migration 20261021110000). Secrets are encrypted at rest, recovery
// codes are SHA-256 only; these tables are never joined into account responses.
export interface UsertotpRow {
  userId: number;
  secretEnc: string;
  confirmedAt: Date | null;
  lastStep: number | null;
  failedAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
}

export interface UserrecoverycodeRow {
  id: number;
  userId: number;
  codeHash: string;
  usedAt: Date | null;
  createdAt: Date;
}

export interface PlatformadmintotpRow {
  platformAdminId: number;
  secretEnc: string;
  confirmedAt: Date | null;
  lastStep: number | null;
  failedAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
}

export interface PlatformadminrecoverycodeRow {
  id: number;
  platformAdminId: number;
  codeHash: string;
  usedAt: Date | null;
  createdAt: Date;
}

export interface AuthtokenRow {
  id: number;
  userId: number;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface DiscountRow {
  id: number;
  shopId: number;
  code: string | null;
  discountType: string;
  type: string;
  value: string | null;
  minPurchaseAmount: string | null;
  appliesTo: string;
  usageLimit: number | null;
  usageLimitPerCustomer: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  active: boolean;
  // Migration 20270203100000. False = never together with another discount.
  combinable: boolean;
  timesUsed: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DiscountproductRow {
  discountId: number;
  productId: number;
}

export interface DiscountcollectionRow {
  discountId: number;
  collectionId: number;
}

export interface DiscountredemptionRow {
  id: number;
  discountId: number;
  customerId: number | null;
  orderId: number;
  createdAt: Date;
}

export interface DraftorderRow {
  id: number;
  shopId: number;
  outletId: number;
  status: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerAddress: string | null;
  regionId: number | null;
  area: string | null;
  orderType: string | null;
  discountId: number | null;
  notes: string | null;
  convertedOrderId: number | null;
  createdAt: Date;
  updatedAt: Date;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
  // Custom orders (migration 20261206100000). All NULL = not set.
  payToken: string | null;
  payLinkSentAt: Date | null;
  payLinkExpiresAt: Date | null;
  snapshotJson: unknown;
  snapshotAt: Date | null;
  convertingAt: Date | null;
  deliveryFeeOverride: string | null;
  deliveryFeeOverrideReason: string | null;
  orderDiscountType: string | null;
  orderDiscountValue: string | null;
  orderDiscountReason: string | null;
  customerNote: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
  receiverMessage: string | null;
  // Only a shop with gift options on writes these (migration 20270118100000).
  isGift: boolean;
  giftHidePrices: boolean;
  giftHideSender: boolean;
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  createdByUserId: number | null;
  // What a quote or a repeating order prices with.
  forCompany: boolean;
}

export interface DraftorderitemRow {
  id: number;
  draftOrderId: number;
  productId: number;
  variantId: number | null;
  productName: string;
  quantity: number;
  price: string;
  isCustom: boolean;
  taxable: boolean | null;
  priceOverrideReason: string | null;
}

export interface AbandonedcartRow {
  id: number;
  shopId: number;
  language?: string | null;
  outletId: number | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  cartItems: unknown;
  cartValue: string;
  capturedAt: Date;
  updatedAt: Date;
  recoverToken: string;
  recoveryEmailSentAt: Date | null;
  recoveredOrderId: number | null;
  unpaidOrderId: number | null;
  unpaidAt: Date | null;
  whatsappOpenedAt: Date | null;
}

export interface GiftcardRow {
  id: number;
  shopId: number;
  code: string;
  initialValue: string;
  remainingBalance: string;
  status: string;
  expiresAt: Date | null;
  purchasedByCustomerId: number | null;
  purchaseOrderId: number | null;
  createdAt: Date;
  updatedAt: Date;
  // ISO 4217, frozen at insert (migration 20260926210000). Reading this
  // rather than shop.currency is what stops a later shop-setting change
  // from re-denominating rows that are already written.
  currency: string;
}

export interface GiftcardredemptionRow {
  id: number;
  giftCardId: number;
  orderId: number;
  amountUsed: string;
  createdAt: Date;
}

// Per-shop analytics / ad-pixel config (migration 20261005100000). Every column
// but `metaCapiTokenEnc` is a public identifier; that one is AES-256-GCM
// ciphertext and must never reach a response, a log line or a job payload.
export interface ShopanalyticsRow {
  id: number;
  shopId: number;
  ga4MeasurementId: string | null;
  metaPixelId: string | null;
  metaCapiTokenEnc: string | null;
  metaTestEventCode: string | null;
  tiktokPixelId: string | null;
  // AES-GCM ciphertext (migration 20261122100000), same rules as metaCapiTokenEnc.
  tiktokEventsTokenEnc: string | null;
  snapPixelId: string | null;
  snapCapiTokenEnc: string | null;
  googleAdsConversionId: string | null;
  googleAdsConversionLabel: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobRow {
  id: number;
  shopId: number;
  type: string;
  payload: unknown;
  idempotencyKey: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

// New visual theme builder — see prisma/migrations/20260812130000_create_theme_table.
// `config`/`publishedConfig` are real JSON columns (auto-parsed by
// DatabaseService), typed `unknown` here and narrowed to `ThemeConfig` at the
// service boundary, same convention as every other JSON column in this file.
export interface ThemeRow {
  id: number;
  shopId: number;
  name: string;
  isPublished: boolean;
  config: unknown;
  publishedConfig: unknown;
  publishedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  revision: number;
}

export interface ThemeversionRow {
  id: number;
  shopId: number;
  themeId: number;
  config: unknown;
  publishedAt: Date;
  publishedBy: number | null;
}

export interface ScheduledjoblockRow {
  name: string;
  lockedUntil: Date | null;
}

// ANL-1 rollups (migration 20260922120000). Per-OUTLET rows, never a
// shop-wide row with a NULL outletId - a shop-wide figure is SUM() over these
// at query time, so the same money is never stored twice. `cogs` is nullable
// and means "cost of the lines whose cost we captured", never a zero-filled
// total; `linesWithoutCost` says how many were left out.
export interface DailyshopmetricsRow {
  shopId: number;
  outletId: number;
  date: Date;
  orders: number;
  revenue: string;
  cogs: string | null;
  discount: string;
  delivery: string;
  tax: string;
  newCustomers: number;
  returningCustomers: number;
  linesWithoutCost: number;
  computedAt: Date;
  // The currency every money column on this row is denominated in. A
  // revenue figure with no currency is only readable while the whole
  // platform shares one, which is what Phase 2a stops being true.
  currency: string;
}

export interface DailyproductmetricsRow {
  shopId: number;
  productId: number;
  outletId: number;
  date: Date;
  units: number;
  revenue: string;
  cogs: string | null;
  linesWithoutCost: number;
  computedAt: Date;
  // The currency every money column on this row is denominated in. A
  // revenue figure with no currency is only readable while the whole
  // platform shares one, which is what Phase 2a stops being true.
  currency: string;
}

// A whole-history snapshot per customer, not a daily series - there is nothing
// to bucket by date in "when did they first order".
export interface CustomermetricsRow {
  shopId: number;
  customerId: number;
  firstOrder: Date | null;
  lastOrder: Date | null;
  orderCount: number;
  ltv: string;
  computedAt: Date;
  // The currency every money column on this row is denominated in. A
  // revenue figure with no currency is only readable while the whole
  // platform shares one, which is what Phase 2a stops being true.
  currency: string;
}

export interface MetafielddefinitionRow {
  id: number;
  shopId: number;
  ownerType:
    'product' | 'variant' | 'collection' | 'customer' | 'order' | 'outlet';
  namespace: string;
  // `key` in the API; `fieldKey` here because KEY is a MySQL reserved word.
  fieldKey: string;
  name: string;
  type: string;
  validationJson: Record<string, unknown> | null;
  displayOrder: number;
  visibleOnStorefront: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MetafieldvalueRow {
  id: number;
  shopId: number;
  ownerType:
    'product' | 'variant' | 'collection' | 'customer' | 'order' | 'outlet';
  // Polymorphic (no FK): points into the table named by ownerType.
  ownerId: number;
  definitionId: number;
  // Real JSON column, auto-parsed by mysql2. Never NULL: no value = no row.
  value: unknown;
  createdAt: Date;
  updatedAt: Date;
}

// Per-order check state for the payment reconciliation sweep (migration
// 20261009100000). Operational only: never selected into an API response.
// What an unpaid online checkout still holds (payments/unpaid-orders.service.ts).
export interface UnpaidorderRow {
  orderId: number;
  shopId: number;
  holdUntil: Date;
  lastCheckedAt: Date | null;
  releasedAt: Date | null;
  replacedAt: Date | null;
  settledAt: Date | null;
  createdAt: Date;
}

export interface PaymentreconciliationRow {
  orderId: number;
  shopId: number;
  lastCheckedAt: Date;
  // Set when the gateway reported the session expired; never polled again.
  settledAt: Date | null;
}

// INV-1. `currency` NULL = unknown (never defaulted). Money is DECIMAL(65,30),
// arrives as a string, and is trimmed with trimDecimal at the API boundary.
export interface SupplierRow {
  id: number;
  shopId: number;
  name: string;
  // 'active' | 'archived'
  status: string;
  paymentTerms: string | null;
  leadTimeDays: number | null;
  currency: string | null;
  minimumOrderAmount: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SuppliercontactRow {
  id: number;
  supplierId: number;
  shopId: number;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplieritemRow {
  id: number;
  shopId: number;
  supplierId: number;
  ingredientId: number;
  supplierSku: string | null;
  unitCost: string | null;
  currency: string | null;
  minOrderQty: number | null;
  leadTimeDays: number | null;
  createdAt: Date;
  updatedAt: Date;
  // 1 is the first choice. NULL: not decided.
  position: number | null;
}

// INV-2. Money is DECIMAL(65,30) (string from mysql2, trimmed at the API
// boundary). `currency` on every money row is the currency that row was
// captured in, never inferred from the shop.
export interface PurchaseorderRow {
  id: number;
  shopId: number;
  outletId: number;
  supplierId: number;
  poNumber: string;
  // 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled'
  status: string;
  currency: string;
  subtotal: string;
  total: string;
  expectedAt: string | null;
  notes: string | null;
  createdByUserId: number | null;
  sentAt: Date | null;
  cancelledAt: Date | null;
  receivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  // Buying (buying_plus). NULL on an order made without it.
  taxTotal: string | null;
  // 'needed' | 'approved' | 'refused'
  approval: string | null;
  approvalAskedByUserId: number | null;
  approvalByUserId: number | null;
  approvalAt: Date | null;
  approvalNote: string | null;
  requestId: number | null;
  closedShortAt: Date | null;
  closedShortNote: string | null;
  emailedAt: Date | null;
}

export interface PurchaseorderlineRow {
  id: number;
  poId: number;
  shopId: number;
  ingredientId: number | null;
  productId: number | null;
  variantId: number | null;
  supplierSku: string | null;
  description: string;
  quantityOrdered: number;
  quantityReceived: number;
  unitCost: string;
  currency: string;
  lineTotal: string;
  createdAt: Date;
  updatedAt: Date;
  // Buying: what the supplier reads. The line total comes from these.
  unitName: string | null;
  unitFactor: number | null;
  unitQuantity: number | null;
  unitPrice: string | null;
  discountPercent: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  billPolicy: string | null;
  agreementLineId: number | null;
}

export interface PurchaseorderreceiptRow {
  id: number;
  poId: number;
  shopId: number;
  outletId: number;
  receivedByUserId: number | null;
  deliveryNoteRef: string | null;
  note: string | null;
  idempotencyKey: string | null;
  currency: string;
  total: string;
  receivedAt: Date;
  // Set on goods taken out of stock again; the quantities are below zero.
  reversesReceiptId: number | null;
}

export interface PurchaseorderreceiptlineRow {
  id: number;
  receiptId: number;
  poId: number;
  poLineId: number;
  shopId: number;
  ingredientId: number | null;
  quantity: number;
  unitCost: string;
  currency: string;
  lineTotal: string;
  stockMovementId: number | null;
  createdAt: Date;
  reversesLineId: number | null;
  overQuantity: number | null;
}

export interface DriverRow {
  id: number;
  shopId: number;
  // The first branch; every branch is in driveroutlet.
  outletId: number;
  // The staff account this driver logs in with. NULL = links only.
  userId: number | null;
  name: string;
  phone: string;
  active: boolean;
  // The rider's own Online switch. Offline riders get no offers.
  isOnline: boolean;
  onlineChangedAt: Date | null;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderofferRow {
  id: number;
  shopId: number;
  outletId: number;
  orderId: number;
  // orderId while waiting or open, else NULL (UNIQUE).
  activeOrderId: number | null;
  mode: 'all' | 'area' | 'direct';
  status: 'waiting' | 'open' | 'accepted' | 'expired' | 'cancelled';
  round: number;
  maxRounds: number;
  ifNobody: 'alert' | 'again' | 'all';
  acceptSeconds: number;
  proof: 'photo_or_otp' | 'photo' | 'otp' | 'none';
  sendAt: Date | null;
  expiresAt: Date | null;
  acceptedDriverId: number | null;
  acceptedAt: Date | null;
  runId: number | null;
  attention: 'nobody' | 'handed_back' | 'failed' | null;
  createdByUserId: number | null;
  closedAt: Date | null;
  createdAt: Date;
}

export type DeliveryRunStatus =
  'draft' | 'dispatched' | 'in_progress' | 'completed' | 'cancelled';

export interface DeliveryrunRow {
  id: number;
  shopId: number;
  outletId: number;
  driverId: number;
  status: DeliveryRunStatus;
  runDate: string | null;
  notes: string | null;
  proofRequirement: 'photo_or_otp' | 'photo' | 'otp' | 'none';
  createdByUserId: number | null;
  dispatchedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeliveryrunstopRow {
  id: number;
  shopId: number;
  runId: number;
  orderId: number;
  position: number;
  status: 'pending' | 'delivered' | 'failed';
  // orderId while pending inside a live run, else NULL (UNIQUE: one active run
  // per order). See the migration.
  activeOrderId: number | null;
  failureReason: string | null;
  deliveredAt: Date | null;
  failedAt: Date | null;
  proofType: 'photo' | 'otp' | 'both' | 'none' | null;
  proofPhotoKey: string | null;
  proofPhotoUrl: string | null;
  proofPhotoAt: Date | null;
  otpSalt: string | null;
  otpHash: string | null;
  otpExpiresAt: Date | null;
  otpAttempts: number;
  otpSendCount: number;
  otpSentAt: Date | null;
  codExpected: string | null;
  cashCollectedAmount: string | null;
  cashCurrency: string | null;
  cashDiscrepancy: boolean;
  // 1 = still with the driver, 0 = handed in, NULL = no cash or unknown.
  cashHeld: boolean | null;
  cashHandoverId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeliveryrunlinkRow {
  id: number;
  shopId: number;
  runId: number;
  driverId: number;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdByUserId: number | null;
  createdAt: Date;
}

// CUS-2 / CUS-3 / CUS-11 (migration 20261027100000). A customer with NO
// customerconsent row has an UNKNOWN consent (never false).
export interface CustomertagRow {
  id: number;
  shopId: number;
  name: string;
  color: string | null;
  createdAt: Date;
}

export interface CustomertagassignmentRow {
  customerId: number;
  tagId: number;
  shopId: number;
  createdAt: Date;
}

export interface CustomernoteRow {
  id: number;
  shopId: number;
  customerId: number;
  authorUserId: number | null;
  authorName: string;
  body: string;
  createdAt: Date;
}

export interface CustomerconsentRow {
  customerId: number;
  channel: string;
  shopId: number;
  status: 'granted' | 'withdrawn';
  source: string;
  wordingVersion: string | null;
  updatedAt: Date;
}

export interface CustomerconsenteventRow {
  id: number;
  shopId: number;
  customerId: number;
  channel: string;
  status: 'granted' | 'withdrawn';
  source: string;
  wordingVersion: string | null;
  wordingText: string | null;
  actorUserId: number | null;
  note: string | null;
  createdAt: Date;
}

// CUS-6 (migration 20261027120000). Append-only; balance = SUM(amount) per
// (customerId, currency). amount is signed.
export interface StorecreditentryRow {
  id: number;
  shopId: number;
  customerId: number;
  currency: string;
  amount: string;
  entryType:
    | 'grant'
    | 'deduct'
    | 'spend'
    | 'spend_reversal'
    | 'spend_release'
    | 'return_refund';
  // 1-based edit number for a 'spend_release' row, 0 for every other entry.
  editSeq: number;
  reason: string | null;
  orderId: number | null;
  returnId: number | null;
  actorUserId: number | null;
  idempotencyKey: string | null;
  createdAt: Date;
}

// CUS-1 (migration 20261027110000)
export interface CustomersegmentRow {
  id: number;
  shopId: number;
  name: string;
  rules: unknown;
  createdByUserId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

// ---- Marketplace channels (E1, migration 20261110100000) ----
// credentials / webhookSecret are AES-GCM ciphertext (common/crypto.ts), never
// returned by any API. See docs/plans/marketplace-channels.md.
export interface ChannelconnectionRow {
  id: number;
  shopId: number;
  outletId: number;
  provider: string;
  externalLocationId: string | null;
  externalBrandId: string | null;
  externalSiteId: string | null;
  apiSuite: string | null;
  credentials: string | null;
  webhookSecret: string | null;
  enabled: boolean;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
  lastError: string | null;
  // Consecutive failed polls (reset by a good one); escalated at the threshold.
  pollFailures: number;
  // Opt-in (default 0): the sweep may confirm accepted scheduled orders itself.
  autoConfirmScheduled: boolean;
  // Platform-staff confirmation of the location (NULL = not verified).
  locationVerifiedAt: Date | null;
  locationVerifiedBy: number | null;
  // The merchant asked staff to verify (once a day); cleared with the ids.
  verificationRequestedAt: Date | null;
  // Once-a-day gate for the request; only a request writes it, a PATCH never clears it.
  verificationNotifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  // Generated: non-NULL only while enabled with a location id (UNIQUE).
  routingKey: string | null;
}

export interface ChannelinboundeventRow {
  id: number;
  shopId: number;
  connectionId: number;
  provider: string;
  eventId: string;
  source: string;
  eventType: string | null;
  externalOrderId: string | null;
  signatureVerified: boolean;
  payloadHash: string;
  // Real JSON column (auto-parsed). NULL once purged (payloadPurgedAt set).
  payload: unknown;
  payloadPurgedAt: Date | null;
  status: string;
  attempts: number;
  nextAttemptAt: Date;
  lockedAt: Date | null;
  lastError: string | null;
  receivedAt: Date;
  processedAt: Date | null;
}

export interface ChannelorderRow {
  id: number;
  shopId: number;
  connectionId: number;
  outletId: number;
  provider: string;
  externalOrderId: string;
  displayId: string | null;
  // NULL while the order waits for item mappings.
  orderId: number | null;
  state: string;
  externalStatus: string;
  acceptBy: Date | null;
  scheduledFor: Date | null;
  // Marketplace deadline to confirm an accepted scheduled order (UNVERIFIED field).
  confirmBy: Date | null;
  confirmedAt: Date | null;
  confirmClaimedAt: Date | null;
  confirmAttempts: number;
  readyClaimedAt: Date | null;
  // Set when a person marked the order ready for collection.
  readyAt: Date | null;
  currency: string;
  // NULL = the marketplace payload did not say, never zero.
  commissionAmount: string | null;
  cashDueAmount: string | null;
  priceMismatch: unknown;
  // ChannelHandover; NULL for an order that arrived before it was recorded.
  handover: string | null;
  // When staff's phones rang because its items still had to be matched.
  staffPushedAt: Date | null;
  staffRungAgainAt: Date | null;
  // The captured VAT is contained in the prices; NULL = no VAT was captured.
  taxInclusive: boolean | null;
  canonical: unknown;
  payloadHash: string;
  alertedAt: Date | null;
  staleAlertedAt: Date | null;
  lastError: string | null;
  receivedAt: Date;
  updatedAt: Date;
}

export interface ChannelitemmappingRow {
  id: number;
  shopId: number;
  provider: string;
  externalItemId: string;
  productId: number;
  variantId: number | null;
  externalName: string | null;
  createdAt: Date;
}

export interface ChannelunmappeditemRow {
  id: number;
  shopId: number;
  provider: string;
  externalItemId: string;
  externalName: string | null;
  occurrences: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
}

// MKT-3 (migration 20261126100000). `verifiedKey` is a generated column
// (domain while verified, else NULL); never written.
export interface ShopsendingdomainRow {
  id: number;
  shopId: number;
  domain: string;
  status: 'pending' | 'verifying' | 'verified' | 'failed';
  providerDomainId: string | null;
  recordsJson: unknown;
  lastError: string | null;
  claimedAt: Date;
  lastCheckedAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  verifiedKey: string | null;
}

// CUS-5 (migration 20261128100000)
export interface LoyaltyprogramRow {
  id: number;
  shopId: number;
  enabled: boolean;
  earnRate: string;
  earnBase: 'net_paid' | 'items_after_discount';
  redeemEnabled: boolean;
  redeemPointsPerUnit: string;
  redeemMinPoints: number;
  redeemStepPoints: number;
  redeemMaxPoints: number | null;
  updatedAt: Date;
}

export interface LoyaltyentryRow {
  id: number;
  shopId: number;
  customerId: number;
  entryType: 'earn' | 'clawback' | 'adjust' | 'redeem';
  points: number;
  shortfall: number;
  reason: string | null;
  orderId: number | null;
  returnId: number | null;
  storeCreditEntryId: number | null;
  actorUserId: number | null;
  idempotencyKey: string | null;
  createdAt: Date;
}

export interface CampaignRow {
  id: number;
  shopId: number;
  name: string;
  subject: string;
  bodyHtml: string;
  segmentId: number | null;
  status: 'draft' | 'sending' | 'sent' | 'cancelled' | 'failed';
  audienceCount: number | null;
  failureReason: string | null;
  createdBy: number | null;
  sendingStartedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CampaignrecipientRow {
  id: number;
  campaignId: number;
  shopId: number;
  // NULL once PDPL-anonymised.
  email: string | null;
  status: 'pending' | 'sent' | 'skipped' | 'failed';
  claimedAt: Date | null;
  sentAt: Date | null;
  unsubTokenHash: string | null;
  note: string | null;
  createdAt: Date;
}

export interface EmailsuppressionRow {
  id: number;
  shopId: number;
  email: string;
  reason: 'unsubscribe' | 'bounce' | 'complaint' | 'manual';
  campaignId: number | null;
  createdAt: Date;
}

// Nomod hosted checkout we created for an order (migration 20261203100000).
export interface NomodcheckoutRow {
  id: number;
  shopId: number;
  // NULL when a company pays an invoice or a deposit.
  orderId: number | null;
  companyChargeId?: number | null;
  attempt: number;
  referenceId: string;
  checkoutId: string | null;
  amountMinor: number;
  currency: string;
  status: string;
  chargeId: string | null;
  refundedMinor: number;
  reviewReason: string | null;
  disputedAt: Date | null;
  lastCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NomodwebhookeventRow {
  id: number;
  shopId: number;
  eventId: string;
  eventType: string;
  objectId: string | null;
  orderId: number | null;
  outcome: string | null;
  receivedAt: Date;
  processedAt: Date | null;
}

// Shopify integration (migration 20261209100000). Tokens are NOT here: they live
// encrypted in channelconnection.credentials ({ accessToken, refreshToken }).
export interface ShopifystoreRow {
  id: number;
  shopId: number;
  connectionId: number | null;
  shopDomain: string;
  shopName: string | null;
  // 'connected' | 'needs_reauth' | 'disconnected'
  status: string;
  scopes: string | null;
  accessTokenExpiresAt: Date | null;
  refreshTokenExpiresAt: Date | null;
  refreshClaimedAt: Date | null;
  refreshClaimToken: string | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  lastSyncAt: Date | null;
  notifyCustomerOnFulfil: boolean;
  // NULL (never run) | 'running' | 'done' | 'failed'
  backfillStatus: string | null;
  backfillCursor: string | null;
  backfillSince: Date | null;
  backfillImported: number;
  backfillSkipped: number;
  backfillFailed: number;
  backfillStartedAt: Date | null;
  backfillFinishedAt: Date | null;
  backfillNextAt: Date | null;
  backfillError: string | null;
  reauthAlertedAt: Date | null;
  redactedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// One-time code a Requital admin generates to link a Shopify store (installed
// from the App Store) to this shop from the embedded App Home. Only the hash is
// stored; single use, short lived.
export interface ShopifylinkcodeRow {
  id: number;
  shopId: number;
  userId: number;
  outletId: number;
  codeHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  usedByDomain: string | null;
  createdAt: Date;
}

export interface ShopifyoauthstateRow {
  stateHash: string;
  shopId: number;
  userId: number;
  outletId: number;
  shopDomain: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface ShopifyorderinfoRow {
  channelOrderId: number;
  shopId: number;
  orderId: number | null;
  shopifyOrderGid: string;
  orderName: string | null;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  gatewayNames: string | null;
  noteAttributes: unknown;
  lineDetails: unknown;
  shopifyCustomerId: string | null;
  contentHash: string | null;
  shopifyUpdatedAt: Date | null;
  updatedInShopifyAt: Date | null;
  cancelledInShopifyAt: Date | null;
  // Set by a Shopify privacy deletion (customers/redact, shop/redact). NULL = not removed.
  customerDataRemovedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShopifycustomerRow {
  id: number;
  shopId: number;
  connectionId: number;
  shopifyCustomerId: string;
  customerId: number;
  createdByImport: boolean;
  createdAt: Date;
}

export interface ShopifywritebackRow {
  id: number;
  shopId: number;
  orderId: number;
  // 'fulfill' | 'cancel'
  kind: string;
  // 'pending' | 'synced' | 'failed'
  status: string;
  options: unknown;
  attempts: number;
  nextAttemptAt: Date;
  lockedAt: Date | null;
  lastError: string | null;
  syncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// Migration 20261215100000_udora_integration. One row per Requital shop.
// LEGACY since 20261216100000_udora_multishop: no longer read or written by the
// code (kept for a code rollback); see UdoraconnectionRow / UdorashoplinkRow.
export interface UdorastoreRow {
  id: number;
  shopId: number;
  connectionId: number | null;
  // 'disconnected' | 'needs_shop' | 'connected'
  status: string;
  udoraShopId: number | null;
  udoraShopName: string | null;
  currency: string | null;
  webhookTokenHash: string | null;
  webhookTokenEnc: string | null;
  writeBackEnabled: boolean;
  // NULL = no known problem; 'rejected' = Udora refused the saved API token.
  credentialStatus: string | null;
  credentialStatusAt: Date | null;
  credentialAlertedAt: Date | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  lastSyncAt: Date | null;
  lastWebhookAt: Date | null;
  nextPollAt: Date | null;
  pollFailures: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UdoraorderinfoRow {
  channelOrderId: number;
  shopId: number;
  orderId: number | null;
  udoraOrderId: number;
  udoraShopId: number;
  udoraStatus: number | null;
  deliveryType: number | null;
  deliveryTimeType: number | null;
  deliveryFrom: Date | null;
  deliveryTo: Date | null;
  courierInfo: string | null;
  recipientName: string | null;
  photoBeforeUrl: string | null;
  photoAfterUrl: string | null;
  sourceHost: string | null;
  lineDetails: unknown;
  contentHash: string | null;
  createdOnUdoraAt: Date | null;
  cancelledOnUdoraAt: Date | null;
  finishedOnUdoraAt: Date | null;
  // 20261216100000: when the status sweep last re-read the order (NULL = never).
  lastCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// Migration 20261216100000_udora_multishop. One row per Udora API token (one
// Udora holding); several per Requital shop.
export interface UdoraconnectionRow {
  id: number;
  shopId: number;
  // The shop's Udora anchor channelconnection (inbox, order links, mappings).
  channelConnectionId: number;
  // 'active' | 'disconnected'
  status: string;
  credentialsEnc: string | null;
  webhookSecretEnc: string | null;
  webhookTokenHash: string | null;
  webhookTokenEnc: string | null;
  // Shops the token sees (sets Udora's rate limit); NULL = not known yet.
  holdingShopCount: number | null;
  // NULL = no known problem; 'rejected' = Udora refused the token (every call stops).
  credentialStatus: string | null;
  credentialStatusAt: Date | null;
  credentialAlertedAt: Date | null;
  // A 429 asked us to wait until then (NULL = not throttled).
  throttledUntil: Date | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  lastWebhookAt: Date | null;
  lastError: string | null;
  legacyStoreId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

// One Udora shop linked under a connection. At most one 'linked' row per Udora
// shop on the whole platform (UNIQUE linkedUdoraShopKey).
export interface UdorashoplinkRow {
  id: number;
  shopId: number;
  udoraConnectionId: number;
  udoraShopId: number;
  udoraShopName: string | null;
  // NULL = use udoraShopName.
  displayName: string | null;
  currency: string | null;
  outletId: number;
  // 'linked' | 'unlinked'
  status: string;
  writeBackEnabled: boolean;
  // Orders created on Udora before this are never imported (NULL = no horizon).
  importFrom: Date | null;
  linkedAt: Date | null;
  unlinkedAt: Date | null;
  lastSyncAt: Date | null;
  nextPollAt: Date | null;
  pollFailures: number;
  lastError: string | null;
  // Last poll diagnostics (migration 20261218100000); NULL = unknown.
  lastAttemptAt: Date | null;
  lastOutcome: string | null;
  lastHttpStatus: number | null;
  lastCallPath: string | null;
  lastErrorDetail: string | null;
  linkedUdoraShopKey: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UdorawritebackRow {
  id: number;
  shopId: number;
  orderId: number;
  // 'accept' | 'refuse' | 'courier_left' | 'finish' | 'photo_before' | 'photo_after'
  kind: string;
  // 'pending' | 'synced' | 'failed'
  status: string;
  options: unknown;
  attempts: number;
  nextAttemptAt: Date;
  lockedAt: Date | null;
  lastError: string | null;
  syncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeliveroowebhookcallRow {
  id: number;
  accepted: boolean;
  // 'sandbox' | 'production' | 'unknown'
  environment: string;
  // 'orders' | 'picking' | 'riders' | 'menu' | 'catalogue' | 'webhook'
  address: string;
  statusCode: number;
  reason: string | null;
  payloadType: string | null;
  bodyBytes: number | null;
  // 'sandbox' | 'test' | 'production' | 'location'
  secretLabel: string | null;
  repeats: number;
  receivedAt: Date;
}

export interface ContenttranslationRow {
  id: number;
  shopId: number;
  entityType: string;
  entityId: number;
  field: string;
  value: string;
  sourceHash: string;
  updatedAt: Date;
}

export interface ShopphraseRow {
  id: number;
  shopId: number;
  sourceHash: string;
  source: string;
  value: string;
  updatedAt: Date;
}

export interface PlatformhealthpartRow {
  part: string;
  badStreak: number;
  goodStreak: number;
  checkedAt: Date;
}

export interface PlatformincidentRow {
  id: number;
  part: string;
  openPart: string | null;
  title: string;
  detail: string;
  startedAt: Date;
  endedAt: Date | null;
  startNotifiedAt: Date | null;
  endNotifiedAt: Date | null;
  quiet: boolean;
}

export interface HealthoutcomeRow {
  id: number;
  part: string;
  shopId: number;
  ok: boolean;
  createdAt: Date;
}

export interface PossettingRow {
  shopId: number;
  mode: string;
  cashierMaxDiscountPercent: number;
  cashierCustomItems: boolean;
  cashierRefunds: boolean;
  receiptFooter: string | null;
  serviceChargePercent: number;
  waiterPayments: boolean;
  kitchenOrders: string;
  kitchenLateMinutes: number;
  guestOrders: string;
  kioskOn: boolean;
  bookingOn: boolean;
  bookingAuto: boolean;
  bookingMinutes: number;
  bookingMaxGuests: number;
  bookingDays: number;
  bookingNoticeMinutes: number;
  cashRounding: number | string | null;
  updatedAt: Date;
}

export interface PostabRow {
  id: number;
  shopId: number;
  outletId: number;
  clientKey: string;
  status: string;
  label: string | null;
  customerId: number | null;
  discountKind: string | null;
  discountValue: string | null;
  discountCode: string | null;
  discountReason: string | null;
  discountCapPercent: number | null;
  currency: string;
  billJson: unknown;
  version: number;
  createdByUserId: number | null;
  closedByUserId: number | null;
  closedAt: Date | null;
  cancelReason: string | null;
  atTable: number;
  guests: number | null;
  serviceOff: number;
  splitFromId: number | null;
  calledCourse: number;
  priceListId: number | null;
  priceListBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PostablineRow {
  id: number;
  tabId: number;
  clientKey: string;
  productId: number;
  variantId: number | null;
  customName: string | null;
  name: string;
  variantLabel: string | null;
  quantity: number;
  unitPrice: string;
  autoDiscountAmount: string | null;
  autoCombinable: boolean | null;
  taxClassId: number | null;
  taxRate: number;
  note: string | null;
  course: number | null;
  parentId: number | null;
  perParent: number | null;
  sentQuantity: number;
  rootId: number | null;
  createdByUserId: number | null;
  createdAt: Date;
  removedAt: Date | null;
  removedByUserId: number | null;
}

export interface PospaymentRow {
  id: number;
  shopId: number;
  outletId: number;
  tabId: number;
  clientKey: string;
  kind: string;
  method: string;
  amount: string | null;
  tendered: string | null;
  changeGiven: string | null;
  roundingAmount: string | null;
  currency: string;
  reference: string | null;
  returnId: number | null;
  giftCardId: number | null;
  shiftId: number | null;
  userId: number | null;
  createdAt: Date;
  removedAt: Date | null;
  removedByUserId: number | null;
  removedReason: string | null;
}

export interface PostillRow {
  id: number;
  shopId: number;
  outletId: number;
  name: string;
  active: boolean;
  createdAt: Date;
}

export interface PosshiftRow {
  id: number;
  shopId: number;
  outletId: number;
  tillId: number;
  openTillId: number | null;
  clientKey: string;
  currency: string;
  openingCash: string;
  openedByUserId: number | null;
  openedAt: Date;
  closedByUserId: number | null;
  closedAt: Date | null;
  closeNote: string | null;
}

export interface PoscashmoveRow {
  id: number;
  shopId: number;
  shiftId: number;
  clientKey: string;
  direction: string;
  amount: string;
  reason: string;
  userId: number | null;
  createdAt: Date;
}

export interface PosfloorRow {
  id: number;
  shopId: number;
  outletId: number;
  name: string;
  sortOrder: number;
  removedAt: Date | null;
  createdAt: Date;
}

export interface PostableRow {
  id: number;
  shopId: number;
  outletId: number;
  floorId: number;
  name: string;
  seats: number;
  shape: string;
  x: number;
  y: number;
  w: number;
  h: number;
  guestToken: string | null;
  bookable: boolean;
  removedAt: Date | null;
  createdAt: Date;
}

export interface PosticketitemRow {
  id: number;
  ticketId: number;
  shopId: number;
  outletId: number;
  stationId: number;
  lineRootId: number | null;
  orderItemId: number | null;
  parentItemId: number | null;
  withName: string | null;
  name: string;
  variantLabel: string | null;
  note: string | null;
  course: number | null;
  quantity: number;
  cancelled: number;
  calledAt: Date | null;
  readyAt: Date | null;
  readyByUserId: number | null;
  servedAt: Date | null;
  noticeAt: Date | null;
  open: number;
  createdAt: Date;
}

// Sent by guests themselves: an order from a table or the kiosk, or a call for staff.
export interface PosguestorderRow {
  id: number;
  shopId: number;
  outletId: number;
  source: string;
  tableId: number | null;
  clientKey: string;
  kind: string;
  status: string;
  itemsJson: unknown;
  leftOutJson: unknown;
  total: string | null;
  currency: string;
  reason: string | null;
  tabId: number | null;
  day: string | null;
  number: number | null;
  place: string | null;
  takeAway: boolean;
  handledByUserId: number | null;
  handledAt: Date | null;
  createdAt: Date;
}

export interface PosbookingRow {
  id: number;
  shopId: number;
  outletId: number;
  tableId: number | null;
  clientKey: string;
  token: string;
  startsAt: Date;
  endsAt: Date;
  guests: number;
  name: string | null;
  phone: string | null;
  note: string | null;
  status: string;
  source: string;
  language: string;
  tabId: number | null;
  createdByUserId: number | null;
  handledByUserId: number | null;
  handledAt: Date | null;
  createdAt: Date;
}

export interface PospricelistRow {
  id: number;
  shopId: number;
  name: string;
  percentOff: string;
  cashierMayChoose: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PospricelistpriceRow {
  id: number;
  priceListId: number;
  productId: number;
  variantId: number | null;
  price: string;
}

export interface PospricelistcustomerRow {
  customerId: number;
  priceListId: number;
  shopId: number;
}

export interface MapsworkingRow {
  shopId: number;
  host: string;
  lastOkAt: Date;
}

export interface OrderunpaidokRow {
  orderId: number;
  shopId: number;
  reason: string;
  userId: number | null;
  createdAt: Date;
}

// Buying (docs/plans/buying-sales-books.md, stage 1).
export interface BuyingsettingRow {
  shopId: number;
  // Orders above this need somebody else's yes. NULL: no approval.
  approvalLimit: string | null;
  approvalCurrency: string | null;
  // How much more than ordered may be received, in percent. NULL: nothing more.
  overReceivePercent: string | null;
  // ordered | received: what a supplier may bill.
  billPolicy: string;
  // A bill price this many percent away from the order still counts as the same.
  priceTolerancePercent: string;
  updatedAt: Date;
}

export interface BuyingcounterRow {
  shopId: number;
  // request | agreement | bill | payment
  kind: string;
  lastNumber: number;
}

export interface SupplierdetailRow {
  shopId: number;
  // What buying needs to know about a supplier. No row: not told yet.
  supplierId: number;
  taxNumber: string | null;
  countryCode: string | null;
  address: string | null;
  // Days from the bill date. NULL: not agreed.
  paymentDays: number | null;
  bankName: string | null;
  accountName: string | null;
  iban: string | null;
  swift: string | null;
  updatedAt: Date;
}

export interface BuyingunitRow {
  id: number;
  shopId: number;
  ingredientId: number;
  name: string;
  // How many stock units are in one. Copied to every line that uses it.
  factor: number;
  createdAt: Date;
}

export interface BuyingitemRow {
  shopId: number;
  ingredientId: number;
  // NULL: the shop's own choice (buyingsetting.billPolicy).
  billPolicy: string | null;
  updatedAt: Date;
}

export interface SupplierpriceRow {
  id: number;
  shopId: number;
  supplierId: number;
  ingredientId: number;
  // NULL unit: the price is for one stock unit.
  unitName: string | null;
  unitFactor: number;
  // From this many units on.
  minQuantity: number;
  price: string;
  discountPercent: string;
  currency: string;
  leadTimeDays: number | null;
  validFrom: string | null;
  validTo: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BuyingnoteRow {
  id: number;
  shopId: number;
  supplierId: number | null;
  ingredientId: number | null;
  // warn | block
  kind: string;
  text: string;
  createdByUserId: number | null;
  createdAt: Date;
}

export interface PricerequestRow {
  id: number;
  shopId: number;
  outletId: number;
  number: string;
  // draft | sent | ordered | cancelled
  status: string;
  answerBy: string | null;
  note: string | null;
  createdByUserId: number | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PricerequestlineRow {
  id: number;
  shopId: number;
  requestId: number;
  ingredientId: number | null;
  description: string;
  unitName: string | null;
  unitFactor: number;
  quantity: number;
}

export interface PricerequestsupplierRow {
  id: number;
  shopId: number;
  requestId: number;
  supplierId: number;
  // asked | answered | declined | closed
  status: string;
  currency: string | null;
  leadTimeDays: number | null;
  freight: string | null;
  note: string | null;
  // email | print. NULL: not sent yet.
  sentHow: string | null;
  sentAt: Date | null;
  answeredAt: Date | null;
}

export interface PricerequestquoteRow {
  id: number;
  shopId: number;
  lineId: number;
  askedId: number;
  price: string;
  discountPercent: string;
}

export interface SupplieragreementRow {
  id: number;
  shopId: number;
  supplierId: number;
  number: string;
  title: string | null;
  currency: string;
  startsOn: string;
  endsOn: string;
  // active | ended
  status: string;
  note: string | null;
  createdByUserId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplieragreementlineRow {
  id: number;
  shopId: number;
  agreementId: number;
  ingredientId: number | null;
  description: string;
  unitName: string | null;
  unitFactor: number;
  quantity: number;
  price: string;
}

export interface OrdertemplateRow {
  id: number;
  shopId: number;
  supplierId: number;
  name: string;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrdertemplatelineRow {
  id: number;
  shopId: number;
  templateId: number;
  ingredientId: number;
  unitName: string | null;
  unitFactor: number;
  quantity: number;
}

export interface PurchaseordercostRow {
  id: number;
  shopId: number;
  poId: number;
  // freight | customs | other
  kind: string;
  label: string | null;
  amount: string;
  currency: string;
  // value | quantity
  splitBy: string;
  createdByUserId: number | null;
  createdAt: Date;
  voidedAt: Date | null;
}

export interface PurchaseordercostshareRow {
  shopId: number;
  costId: number;
  poLineId: number;
  amount: string;
}

export interface SupplierbillRow {
  id: number;
  shopId: number;
  supplierId: number;
  // The branch the bill is for. NULL: the whole shop.
  outletId: number | null;
  // bill | credit
  kind: string;
  number: string;
  // The number the supplier printed.
  supplierNumber: string | null;
  // draft | confirmed | void
  status: string;
  billDate: string;
  dueDate: string | null;
  currency: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  // Paid, or taken off by a credit note. On a credit note: how much of it is used.
  settled: string;
  note: string | null;
  // A person looked at the differences and said it is fine. Kept with what they saw.
  lookedByUserId: number | null;
  lookedAt: Date | null;
  lookedNote: string | null;
  lookedAtProblems: string | null;
  createdByUserId: number | null;
  confirmedByUserId: number | null;
  confirmedAt: Date | null;
  voidedAt: Date | null;
  voidReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplierbilllineRow {
  id: number;
  shopId: number;
  billId: number;
  // Both NULL: something without an order (rent, fuel, electricity).
  poId: number | null;
  poLineId: number | null;
  ingredientId: number | null;
  // For a line without goods: rent, power, fuel and so on.
  category: string | null;
  description: string;
  quantity: string;
  unitName: string | null;
  // The same quantity in whole stock units, for a line of an order.
  stockQuantity: number | null;
  unitPrice: string;
  // Without tax.
  lineTotal: string;
  // standard | zero | exempt | reverse | none
  taxKind: string;
  taxRate: string;
  taxAmount: string;
}

export interface SupplierbillfileRow {
  id: number;
  shopId: number;
  // NULL until the bill is saved.
  billId: number | null;
  fileKey: string;
  name: string;
  uploadedByUserId: number | null;
  createdAt: Date;
}

export interface SupplierpaymentRow {
  id: number;
  shopId: number;
  supplierId: number;
  outletId: number | null;
  number: string;
  // One payment run over several suppliers.
  batchKey: string;
  // out: we paid. in: the supplier paid us back.
  direction: string;
  // bank | cash | card | credit
  method: string;
  // The credit note used, when method is credit.
  creditBillId: number | null;
  paidOn: string;
  amount: string;
  currency: string;
  reference: string | null;
  note: string | null;
  createdByUserId: number | null;
  createdAt: Date;
  voidedAt: Date | null;
  voidedByUserId: number | null;
  voidReason: string | null;
}

export interface SupplierpaymentpartRow {
  id: number;
  shopId: number;
  paymentId: number;
  billId: number;
  amount: string;
}

export interface SuppliercomplaintRow {
  id: number;
  shopId: number;
  supplierId: number;
  poId: number | null;
  ingredientId: number | null;
  text: string;
  photoKey: string | null;
  // open | solved
  status: string;
  result: string | null;
  createdByUserId: number | null;
  createdAt: Date;
  solvedAt: Date | null;
}
