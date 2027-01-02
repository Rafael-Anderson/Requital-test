import type { OrderSource } from "./order-sources";
export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// Mirrors the linear flow + CAS transition rules in backend/src/orders/constants.ts
// (isValidStatusTransition) — keep in sync by hand, same as the rest of this file.
const STATUS_FLOW: OrderStatus[] = [
  "pending",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
];

export function getValidNextStatuses(current: OrderStatus): OrderStatus[] {
  if (current === "delivered" || current === "cancelled") return [];
  const next = STATUS_FLOW[STATUS_FLOW.indexOf(current) + 1];
  return next ? [next, "cancelled"] : ["cancelled"];
}

// Single forward action for a status, with the label used on kanban cards
// and the detail modal — same underlying transition, one place to name it.
const NEXT_ACTION: Partial<Record<OrderStatus, { next: OrderStatus; label: string }>> = {
  pending: { next: "confirmed", label: "Accept" },
  confirmed: { next: "preparing", label: "Start preparing" },
  preparing: { next: "out_for_delivery", label: "Mark out for delivery" },
  out_for_delivery: { next: "delivered", label: "Mark delivered" },
};

export function getNextAction(status: OrderStatus) {
  return NEXT_ACTION[status] ?? null;
}

// The same action on an order-board card, where the button shares one row with
// two fixed 32px icon buttons at a column as narrow as 16rem. Every card label
// must fit on one line there (measured in Inter 12px semibold: the primary
// button has about 104px of text room); "Mark out for delivery" (111px) does
// not, so cards always say "Out for delivery". Everything else is unchanged.
const CARD_ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
  preparing: "Out for delivery",
};

export function getCardActionLabel(status: OrderStatus): string | null {
  const action = NEXT_ACTION[status];
  if (!action) return null;
  return CARD_ACTION_LABEL[status] ?? action.label;
}

export interface OrderItem {
  id: number;
  productId: number;
  productName: string;
  variantId?: number | null;
  variantLabel?: string | null;
  quantity: number;
  priceAtPurchase: string;
  // Optional note the customer typed on the storefront PDP at add-to-cart
  // time — staff-facing display only, distinct from any merchant note.
  note?: string | null;
  // Only populated on the single-order detail fetch (GET /orders/:id).
  product?: { thumbnail: string } | null;
}

export interface PaymentTransaction {
  id: number;
  gateway: string;
  status: string;
  amount: string;
  createdAt: string;
}

export interface Order {
  id: number;

  // Per-shop display number. `id` remains the identity used for URLs,

  // lookups and every API call - this is only what a human is shown.

  shopOrderNumber: number;
  outletId: number;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerAddress: string;
  // The person who gets the order when it is not the customer. NULL/NULL (or absent)
  // = the customer is the receiver.
  receiverName?: string | null;
  receiverPhone?: string | null;
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  // Typed address with no map pin (the shopper's Google Maps was unavailable).
  addressUnverified?: boolean;
  region?: Region | null;
  area: string | null;
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  // Over the shop's own order limits, and why: staff | paid_late | payment_link.
  overLimit?: string | null;
  deliveryNotes: string | null;
  receiverMessage: string | null;
  // Written by the shopper in the cart.
  cartNote?: string | null;
  channel: string | null;
  // Where the order came from (lib/order-sources.ts): stored, or derived by the
  // backend for an order placed before it was recorded. Always set on a response.
  source?: OrderSource;
  // A Udora order: the linked Udora shop it came from ("Udora · <name>") and
  // whether it is worked in Udora (write-back off: no accepting here). null for
  // any other order.
  udoraShop?: { udoraShopId: number; name: string; managedInUdora: boolean } | null;
  // Who is taking the order out: a Slider rider or an in-house driver (first
  // name only). Absent on an older API; null when neither.
  deliveryAssignment?: DeliveryAssignment | null;
  // A marketplace order still waiting for Accept or Reject. `id` is what the marketplace
  // endpoints take; acceptBy null = it gave no deadline.
  marketplace?: { id: number; acceptBy: string | null } | null;
  // "Ready to leave" (shops with riders only).
  readyAt?: string | null;
  orderType: string | null;
  status: OrderStatus;
  paymentStatus: "unpaid" | "paid" | "refunded";
  paymentMethod: string | null;
  customerId?: number | null;
  // CUS-6: part of the total paid with the customer's store credit / a gift card.
  storeCreditAmount?: string | null;
  giftCardAmount?: string | null;
  // Null until POST /orders/:id/collect-cash marks a COD order's cash as
  // collected. cashCollectedByName is only populated when cashCollectedAt
  // is set (joined server-side, see OrdersService.loadOrdersWithRelations).
  cashCollectedAt: string | null;
  cashCollectedBy: number | null;
  cashCollectedByName: string | null;
  // Admin custom orders (a converted draft order); absent/null on every other order.
  adminSource?: "payment_link" | "cod" | "marked_paid" | null;
  createdByName?: string | null;
  draftOrderId?: number | null;
  manualPaymentMethod?: string | null;
  manualPaymentReference?: string | null;
  // Null only for orders created before this field existed — falls back to
  // deriving it from total - subtotal for display in that case.
  deliveryFee: string | null;
  // Order-level discount (a code, or the marketplace's own offer).
  discountAmount?: string | null;
  total: string;
  createdAt: string;
  // Null for admin-created orders — only storefront checkout generates one,
  // for the customer-facing order-tracking page (see PublicOrderLookupController).
  trackingToken: string | null;
  paymentLinkToken: string | null;
  paymentLinkExpiresAt: string | null;
  orderitem: OrderItem[];
  // Only populated on the single-order detail fetch (GET /orders/:id).
  paymenttransaction?: PaymentTransaction[];
  customerOrderCount?: number;
  // Only populated on the single-order detail fetch — null until a merchant
  // logs a courier handoff (see ExternalDelivery, components/OrderDetailModal.tsx).
  externaldelivery?: ExternalDelivery | null;
  // Only populated on the single-order detail fetch — staff-only, never
  // present on anything the storefront/public tracking page reads.
  ordernote?: OrderNote[];
  // Only populated on the single-order detail fetch — null until the
  // customer actually submits the survey (or the order never reached
  // 'delivered' with the toggle on, in which case no row exists at all).
  // Read-only here — responses are customer-submitted only, see
  // PublicSurveyController.
  surveyresponse?: SurveyResponse | null;
  // Frozen at creation by migration 20260926210000 and returned by the API
  // today (the backend selects the whole row). Render money with THIS, not
  // with the shop's current setting - a historical record must keep the
  // currency it was actually priced in.
  currency: string;
  // Only populated on the single-order detail fetch. null = where this order
  // came from was never recorded (placed before attribution, entered by staff, or
  // the browser sent nothing): NOT the same as "direct".
  attribution?: OrderAttributionView | null;
}

export interface AttributionTouchView {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
  referrer?: string;
  landingPath?: string;
  capturedAt?: string;
}

// Click ids, Meta cookies and the user agent are deliberately not exposed to
// staff by the API; only the touches and the shopper's cookie choice.
export interface OrderAttributionView {
  firstTouch: AttributionTouchView | null;
  lastTouch: AttributionTouchView | null;
  // true = accepted marketing cookies at checkout, false = declined, null = unknown.
  consentMarketing: boolean | null;
}

// MKT-4. The Meta, TikTok and Snap access tokens are write-only: the API only
// ever says whether one is set.
export interface AnalyticsSettings {
  ga4MeasurementId: string | null;
  metaPixelId: string | null;
  metaCapiTokenSet: boolean;
  metaTestEventCode: string | null;
  tiktokPixelId: string | null;
  tiktokEventsTokenSet: boolean;
  snapPixelId: string | null;
  snapCapiTokenSet: boolean;
  googleAdsConversionId: string | null;
  googleAdsConversionLabel: string | null;
}

export type AnalyticsTokenKey = "metaCapiToken" | "tiktokEventsToken" | "snapCapiToken";

export type AnalyticsSettingsUpdate = Partial<
  Omit<AnalyticsSettings, "metaCapiTokenSet" | "tiktokEventsTokenSet" | "snapCapiTokenSet"> &
    Record<AnalyticsTokenKey, string | null>
>;

export type AttributionModel = "first" | "last";

// One row per source / medium / campaign AND currency: a shop can hold orders in
// several currencies over its life and they are never summed together.
export interface AttributionReportRow {
  source: string;
  medium: string;
  campaign: string;
  currency: string;
  orders: number;
  revenue: number;
}

export interface AttributionReport {
  model: AttributionModel;
  truncated: boolean;
  rows: AttributionReportRow[];
}

export interface SurveyResponse {
  id: number;
  rating: number | null;
  comment: string | null;
  respondedAt: string | null;
  createdAt: string;
}

// One entry per real status transition (plus a synthesized "pending" entry
// for order creation, which is never itself a logged transition) — backs
// the order detail modal's timeline. See backend OrdersService.getHistory.
export interface OrderHistoryEntry {
  // A real status, or a pseudo-status: delivery_failed, items_changed, unpaid_allowed,
  // whatsapp_confirmation_{sent,failed,skipped,queued}.
  status: OrderStatus | string | null;
  timestamp: string;
  actorName: string | null;
  // WhatsApp confirmation entries: the reason a send failed or was skipped.
  // items_changed: what changed. unpaid_allowed: the reason staff gave.
  detail?: string | null;
}

export interface OrderReturnItem {
  id: number;
  orderItemId: number;
  quantity: number;
}

// Amounts are exact decimals in the order's own currency.
export interface MoneyBack {
  currency: string;
  owed: string;
  // null = nothing recorded as received (an order from before this was kept).
  paid: string | null;
  costsNow: string;
  // null = the payment cannot be sent back from here.
  gateway: string | null;
  given: {
    id: number;
    amount: string;
    status: "sending" | "pending" | "completed" | "failed" | "manual";
    note: string | null;
    staffName: string;
    createdAt: string;
  }[];
}

export interface OrderReturn {
  id: number;
  orderId: number;
  reason: "damaged" | "wrong_item" | "changed_mind" | "other";
  refundAmount: string;
  refundMethod: "provider" | "manual" | "store_credit";
  storeCreditRefundAmount?: string;
  providerRefundReference: string | null;
  // null: no gateway refund was tried, or the gateway reports no state.
  providerRefundStatus?: "pending" | "completed" | "failed" | "retrying" | null;
  // It failed, or the last try never finished: it can be tried again or recorded by hand.
  refundOpen?: boolean;
  manualRefundNote?: string | null;
  manualRefundBy?: string | null;
  manualRefundAt?: string | null;
  restocked: boolean;
  status: string;
  staff: { id: number; name: string };
  orderreturnitem: OrderReturnItem[];
  createdAt: string;
}

export interface OrderNote {
  id: number;
  note: string;
  author: { id: number; name: string };
  createdAt: string;
}

export interface PaginatedProducts {
  data: Product[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedOrders {
  data: Order[];
  // With `acceptable`: orders paid online in the last minutes that need no accepting.
  justPaid?: Pick<Order, "id" | "shopOrderNumber" | "customerName">[];
  page: number;
  pageSize: number;
  total: number;
}

export const INVOICE_TYPES = ["INVOICE", "PACKING_SLIP"] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];

export interface Invoice {
  id: number;
  orderId: number;
  shopId: number;
  type: InvoiceType;
  invoiceNumber: string;
  issuedAt: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  notes: string | null;
  // Set when the order changed after this invoice was issued (C2). The document
  // is still a correct record of what was issued; it just no longer describes the
  // order. Never set on a packing slip, which renders live.
  supersededAt: string | null;
}

// A credit note: a DOCUMENT reversing an issued invoice. Issuing one never
// changes the order, its payments or its returns. Money is frozen in the note's
// own captured `currency` (format with formatMoney(x, note.currency)).
export const CREDIT_NOTE_REASONS = ["return", "cancellation", "correction"] as const;
export type CreditNoteReason = (typeof CREDIT_NOTE_REASONS)[number];

export interface CreditNote {
  id: number;
  orderId: number;
  invoiceId: number;
  number: string;
  reason: CreditNoteReason;
  returnId: number | null;
  currency: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  createdAt: string;
}

export interface ReportsFilters {
  dateFrom?: string;
  dateTo?: string;
  outletId?: number;
  orderType?: string;
  status?: OrderStatus;
  // Free-text, not a closed enum — see backend ReportsFilterQueryDto:
  // paymentMethod is only ever set by storefront orders today, and channel
  // has no real multi-channel attribution system behind it yet.
  paymentMode?: string;
  channel?: string;
}

export interface GeneralReportSummary {
  totalOrders: number;
  grandTotal: number;
  totalPayments: number;
  totalDeliveryFee: number;
  otherCurrencies?: OtherCurrency[];
}

export interface GeneralReportOrderRow {
  id: number;
  shopOrderNumber: number;
  outletName: string;
  status: OrderStatus;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  orderType: string | null;
  marketplaceCourier?: boolean;
  paymentMethod: string | null;
  total: string;
  currency: string;
  channel: string | null;
  createdAt: string;
}

export interface PaginatedGeneralReportOrders {
  data: GeneralReportOrderRow[];
  page: number;
  pageSize: number;
  total: number;
}

// Same non-date filters as ReportsFilters — Monthly Report swaps
// dateFrom/dateTo for a single month, everything else is identical.
export interface MonthlyReportFilters {
  month: string; // "YYYY-MM"
  outletId?: number;
  orderType?: string;
  status?: OrderStatus;
  paymentMode?: string;
  channel?: string;
}

// Manual carrier logging's own 4 statuses, plus Slider's 9 (some names
// overlap, e.g. 'picked_up'/'delivered' — reused, not duplicated). Mirrors
// backend EXTERNAL_DELIVERY_STATUSES exactly.
export type ExternalDeliveryStatus =
  | "pending"
  | "picked_up"
  | "delivered"
  | "failed"
  | "searching_rider"
  | "rider_assigned"
  | "heading_to_pickup"
  | "at_pickup"
  | "in_transit"
  // Slider: rider arrived at the drop-off (documented; added 2026-12).
  | "at_dropoff"
  | "return_trip_started"
  | "cancelled";

export interface ExternalDeliveryRow {
  id: number;
  orderId: number;
  // The per-shop number the merchant sees everywhere. Never show orderId.
  shopOrderNumber: number;
  outletName: string;
  customerName: string;
  customerPhone: string;
  carrier: string;
  vehicleType: string | null;
  price: string;
  destination: string;
  status: ExternalDeliveryStatus;
  createdAt: string;
  provider: "manual" | "slider";
  trackingUrl: string | null;
  driverName: string | null;
  driverPhone: string | null;
  // Frozen at creation by migration 20260926210000 and returned by the API
  // today (the backend selects the whole row). Render money with THIS, not
  // with the shop's current setting - a historical record must keep the
  // currency it was actually priced in.
  currency: string;
}

export interface PaginatedExternalDeliveries {
  data: ExternalDeliveryRow[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ExternalDelivery {
  id: number;
  orderId: number;
  carrier: string;
  vehicleType: string | null;
  price: string;
  destination: string;
  status: ExternalDeliveryStatus;
  createdAt: string;
  provider: "manual" | "slider";
  sliderOrderNumber: number | null;
  trackingUrl: string | null;
  driverName: string | null;
  driverPhone: string | null;
  driverLat: string | null;
  driverLng: string | null;
  estimatedDeliveryMinutes: number | null;
  // Frozen at creation by migration 20260926210000 and returned by the API
  // today (the backend selects the whole row). Render money with THIS, not
  // with the shop's current setting - a historical record must keep the
  // currency it was actually priced in.
  currency: string;
  // Slider tracking (2026-12). Optional: absent on an older API. NULL = unknown.
  unknownStatus?: string | null;
  failureReason?: string | null;
  codType?: "cash" | "card" | null;
  codAmount?: string | null;
  codCollectedAt?: string | null;
  deliveredOutcome?: string | null;
}

// Who is taking an order out (GET /orders list and detail). First name only.
export type DeliveryAssignment =
  | {
      kind: "slider";
      status: string;
      riderFirstName: string | null;
      unknownStatus: string | null;
      failureReason: string | null;
      codCollectedBySlider: { amount: string | null; currency: "AED" } | null;
    }
  | {
      kind: "driver";
      driverFirstName: string;
      runStatus: string;
      // They took it from "Send to a rider".
      accepted?: boolean;
    }
  | {
      // The marketplace's own rider collects the order at the shop.
      kind: "marketplace";
      provider: string;
      riderStatus: string | null;
    };

// GET /orders/:id/slider-delivery/tracking: the Slider tracking popup.
export interface SliderTracking {
  orderId: number;
  shopOrderNumber: number;
  sliderOrderNumber: number | null;
  status: string;
  reportedStatus: string | null;
  unknownStatus: string | null;
  trackingUrl: string | null;
  vehicleType: string | null;
  etaMinutes: number | null;
  stages: {
    dispatchedAt: string | null;
    riderAssignedAt: string | null;
    pickedUpAt: string | null;
    startedAt: string | null;
    reachedAt: string | null;
    completedAt: string | null;
    failedAt: string | null;
  };
  failureReason: string | null;
  deliveredOutcome: string | null;
  rider: {
    name: string;
    phone: string | null;
    vehicle: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  pickup: { address: string; latitude: number | null; longitude: number | null };
  dropoff: { address: string; latitude: number | null; longitude: number | null };
  recipientPhone: string | null;
  cod: { type: string; amount: string | null; currency: string; collectedAt: string | null } | null;
  statusChangedAt: string | null;
  lastReportAt: string | null;
  lastPolledAt: string | null;
  refreshed: boolean;
}

export interface ProductSalesRow {
  productId: number;
  name: string;
  thumbnail: string;
  currentPrice: string;
  orderCount: number;
  totalQuantity: number;
  totalSalePrice: number;
  otherCurrencies?: OtherCurrency[];
  deliveryFee: number;
}

export interface PaginatedProductSales {
  data: ProductSalesRow[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CustomerListItem {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  createdAt: string;
  // Cancelled orders are excluded from both — see backend CustomersService.
  orderCount: number;
  lifetimeValue: number;
  otherCurrencies?: OtherCurrency[];
  lastOrderDate: string | null;
  tags: CustomerTag[];
}

export interface NewsletterSubscriber {
  id: number;
  email: string;
  // Always 'newsletter_widget' today - the storefront widget is the only
  // writer. Surfaced anyway so a second capture point (a checkout opt-in,
  // an import) is distinguishable the day one exists.
  source: string;
  createdAt: string;
}

// One answered post-purchase survey, as the admin Reviews page sees it.
// publishConsent: null = unknown (answered before the checkbox existed),
// 1 = the customer agreed to show it on the store, 0 = they did not.
export interface ReviewItem {
  id: number;
  orderNumber: number;
  customerName: string;
  rating: number | null;
  comment: string | null;
  respondedAt: string;
  publishConsent: number | null;
  featuredAt: string | null;
  canFeature: boolean;
}

export interface PaginatedReviews {
  data: ReviewItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedNewsletterSubscribers {
  data: NewsletterSubscriber[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedCustomers {
  data: CustomerListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CustomerDetail {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  birthday: string | null;
  createdAt: string;
  orderCount: number;
  lifetimeValue: number;
  otherCurrencies?: OtherCurrency[];
  firstOrderDate: string | null;
  lastOrderDate: string | null;
  // Full history, including cancelled orders (only excluded from the
  // orderCount/lifetimeValue aggregates above, not from this list).
  orders: Order[];
}

export interface Collection {
  id: number;
  name: string;
  slug: string;
  displayOrder: number;
  // The BANNER: shown only on the collection's own page.
  image: string | null;
  // Shown only in the Featured Collections circles. null = first-letter placeholder.
  icon?: string | null;
  isFeatured: boolean;
  parentCollectionId: number | null;
  description: string | null;
  // Absent on an older API response: treat as manual.
  collectionType?: "manual" | "automated";
  matchMode?: "all" | "any";
  // Storefront opens the collection in this order (NULL = Newest). See lib/collection-sort.ts.
  defaultSort?: string | null;
  // Search engine listing; null = built from the name and description.
  metaTitle?: string | null;
  metaDescription?: string | null;
}

export type CollectionRuleField =
  | "title"
  | "variant_title"
  | "vendor"
  | "product_type"
  | "price"
  | "compare_at_price"
  | "stock"
  | "weight"
  | "status"
  | "tag"
  | "category";

export interface CollectionRule {
  field: CollectionRuleField;
  operator: string;
  value?: string;
}

export interface CollectionRulePreview {
  total: number;
  page: number;
  pageSize: number;
  data: { id: number; name: string; thumbnail: string; status: string; price: string }[];
}

export interface CollectionNode extends Collection {
  children: CollectionNode[];
  depth: number;
}

export interface Brand {
  id: number;
  name: string;
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

// Tax classes (see backend tax-classes/). `rate` is a percentage string from
// mysql2's DECIMAL(5,2), not money. `type` distinguishes zero from exempt: both
// are 0% but they are not interchangeable on a VAT return.
export interface TaxClass {
  id: number;
  shopId: number;
  name: string;
  rate: string;
  type: TaxClassType;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export const TAX_CLASS_TYPES = [
  "standard",
  "zero",
  "exempt",
  "out_of_scope",
] as const;

export type TaxClassType = (typeof TAX_CLASS_TYPES)[number];

// Merchant-facing wording. No em dashes, per the admin copy rule.
export const TAX_CLASS_TYPE_LABELS: Record<TaxClassType, string> = {
  standard: "Standard rate",
  zero: "Zero rated (0%)",
  exempt: "Exempt",
  out_of_scope: "Out of scope",
};

export interface TaxClassInput {
  name: string;
  rate: number;
  type: TaxClassType;
  isDefault?: boolean;
}

// Metafields / custom fields (see backend metafields/). `key` is the API name;
// the value's JS shape depends on `type`.
export const METAFIELD_OWNER_TYPES = [
  "product",
  "variant",
  "collection",
  "customer",
  "order",
  "outlet",
] as const;
export type MetafieldOwnerType = (typeof METAFIELD_OWNER_TYPES)[number];

export const METAFIELD_TYPES = [
  "text",
  "multiline",
  "number",
  "boolean",
  "date",
  "json",
  "single_select",
  "multi_select",
] as const;
export type MetafieldType = (typeof METAFIELD_TYPES)[number];

export const METAFIELD_TYPE_LABELS: Record<MetafieldType, string> = {
  text: "Single line text",
  multiline: "Multi-line text",
  number: "Number",
  boolean: "Yes or no",
  date: "Date",
  json: "JSON",
  single_select: "Choose one",
  multi_select: "Choose several",
};

export const METAFIELD_OWNER_LABELS: Record<MetafieldOwnerType, string> = {
  product: "Products",
  variant: "Variants",
  collection: "Collections",
  customer: "Customers",
  order: "Orders",
  outlet: "Outlets",
};

export interface MetafieldValidation {
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  options?: string[];
}

export interface MetafieldDefinition {
  id: number;
  ownerType: MetafieldOwnerType;
  namespace: string;
  key: string;
  name: string;
  type: MetafieldType;
  validation: MetafieldValidation | null;
  displayOrder: number;
  visibleOnStorefront: boolean;
}

// A definition plus this record's value (null when unset).
export interface MetafieldEntry extends MetafieldDefinition {
  value: unknown;
}

export interface MetafieldDefinitionInput {
  ownerType: MetafieldOwnerType;
  namespace: string;
  key: string;
  name: string;
  type: MetafieldType;
  validation?: MetafieldValidation;
  displayOrder?: number;
  visibleOnStorefront?: boolean;
}

export interface BrandInput {
  name: string;
  logoUrl?: string | null;
}

// Builds a tree from the flat list the API returns. Ignores a
// parentCollectionId that doesn't resolve to another row in the list (treats
// it as root) rather than dropping the collection — the backend already
// guarantees valid parents, but this keeps the client-side tree from
// silently losing a collection if it ever doesn't.
export function buildCollectionTree(collections: Collection[]): CollectionNode[] {
  const byId = new Map<number, CollectionNode>(
    collections.map((c) => [c.id, { ...c, children: [], depth: 0 }]),
  );
  const roots: CollectionNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentCollectionId !== null ? byId.get(node.parentCollectionId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortAndSetDepth = (nodes: CollectionNode[], depth: number) => {
    nodes.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
    for (const node of nodes) {
      node.depth = depth;
      sortAndSetDepth(node.children, depth + 1);
    }
  };
  sortAndSetDepth(roots, 0);
  return roots;
}

// Flattens a tree back to depth-ordered rows, for rendering an indented list.
export function flattenCollectionTree(nodes: CollectionNode[]): CollectionNode[] {
  return nodes.flatMap((node) => [node, ...flattenCollectionTree(node.children)]);
}

// A collection's full descendant id set, used to keep the parent-reassign
// dropdown cycle-safe on the client (the backend re-checks this too).
export function descendantIds(collectionId: number, collections: Collection[]): Set<number> {
  const childrenOf = new Map<number, number[]>();
  for (const c of collections) {
    if (c.parentCollectionId !== null) {
      childrenOf.set(c.parentCollectionId, [...(childrenOf.get(c.parentCollectionId) ?? []), c.id]);
    }
  }
  const result = new Set<number>();
  const stack = [...(childrenOf.get(collectionId) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    stack.push(...(childrenOf.get(id) ?? []));
  }
  return result;
}

export const WEIGHT_UNITS = ["kg", "g", "lb"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

// Cosmetic relabel only — the underlying stored values (Available/
// Unavailable/Archived) are unchanged, see backend PRODUCT_STATUSES. Reusing
// the existing lifecycle values rather than adding a real "Draft" concept
// that doesn't otherwise exist in this schema.
export const PRODUCT_STATUS_LABELS: Record<string, string> = {
  Available: "Active",
  Unavailable: "Draft",
  Archived: "Archived",
};

export interface ProductImage {
  id: number;
  url: string;
  order: number;
  // Alt text; null = the product name is used.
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
// Phase 3D) — admin-authored, ordered, individually hideable. id is
// client-generated (crypto.randomUUID()), opaque to the backend.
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

export interface StockByOutlet {
  outletId: number;
  outletName: string;
  stockQuantity: number;
}

// price/compareAtPrice/weight null = not overridden on this variant, falls
// back to the parent product's own field until a merchant edits it — see
// backend ProductsService.updateOptions (new variants inherit the current
// product price at generation time, so this is rarely actually null).
//
// Bill of Materials — one recipe row, ingredient name/unit resolved
// server-side for display (not just the bare id) since the editing UI
// always needs the label anyway. Shared shape for both a product's
// default recipe (Product.ingredients) and a variant's own override list
// (ProductVariant.ingredientOverrides).
export interface ProductIngredientLink {
  id: number;
  ingredientId: number;
  ingredientName: string;
  ingredientUnit: string;
  quantityPerUnit: number;
}

export interface ProductVariant {
  id: number;
  sku: string | null;
  barcode: string | null;
  price: string | null;
  compareAtPrice: string | null;
  weight: string | null;
  imageId: number | null;
  imageUrl: string | null;
  order: number;
  optionValue1Id: number | null;
  optionValue2Id: number | null;
  optionValue3Id: number | null;
  label: string | null;
  stockQuantity: number | null;
  lowStockThreshold: number | null;
  // Only present when fetched with allOutlets: true (the product edit page)
  // — see getProduct.
  stockByOutlet?: StockByOutlet[];
  // Bill of Materials — this variant's own override rows only; empty means
  // it inherits the product's default recipe wholesale (see
  // Product.ingredients). makeableQuantity/limitedByIngredient are computed
  // from the *effective* recipe (override if set, else the product
  // default) — informational only, doesn't gate cart/checkout, null when
  // no recipe applies or no outlet was resolved for this request.
  ingredientOverrides: ProductIngredientLink[];
  makeableQuantity: number | null;
  limitedByIngredient: string | null;
}

// Shape accepted by POST/PATCH /products — distinct from Product (the API
// response) because collection assignment is written as collectionIds, not the
// expanded Collection[] the response returns. Stock is no longer set here —
// it's per-outlet now (see PATCH /products/stock/bulk-adjust).
export interface ProductInput {
  name: string;
  price: number;
  thumbnail: string;
  // Left out: the server makes one.
  sku?: string;
  description?: string;
  compareAtPrice?: number;
  barcode?: string;
  chargeTax?: boolean;
  isCheckoutAddon?: boolean;
  // Not the same concept as the standalone GiftCard entity (a purchased,
  // redeemable code — see lib/api.ts's listGiftCards/createGiftCard). This
  // is the catalog-level config for *selling* a gift-card product; buying
  // one issues real GiftCard rows, one per unit, at order time.
  isGiftCard?: boolean;
  giftCardDenominations?: number[];
  // Per-product opt-in for the Variants/Attributes/FAQs sections — see Product.
  showVariants?: boolean;
  showAttributes?: boolean;
  showFaqs?: boolean;
  continueSellingOutOfStock?: boolean;
  vendor?: string;
  productType?: string;
  // Optional brand. `null` clears an existing assignment on update.
  brandId?: number | null;
  // Optional tax class. `null` clears it, which means "no class of its own" and
  // falls back to the shop default, not "no tax".
  taxClassId?: number | null;
  physicalProduct?: boolean;
  weight?: number;
  weightUnit?: WeightUnit;
  dimensions?: string;
  trackInventory?: boolean;
  // false (default, omitted): this product auto-mirrors as its own shadow
  // Ingredient — the Inventory card's stock table is what's editable. true:
  // stock/availability is computed from `ingredients` below against real
  // Ingredient stock instead — requires at least one row. See Product's own
  // comment for the toggle-flip semantics.
  usesIngredients?: boolean;
  status?: string;
  collectionIds: number[];
  tags?: string[];
  // Replaces the full gallery when provided — images[0] (by `order`)
  // becomes the canonical thumbnail server-side. Omitted leaves the
  // existing gallery/thumbnail untouched on update.
  images?: { url: string; order?: number }[];
  // Informational, non-purchasable attributes (e.g. Material: Cotton) —
  // distinct from options/variants. Replaces the full list when provided,
  // same convention as images. See ProductAttribute.
  attributes?: { name: string; value: string; order?: number }[];
  // Per-product FAQ list. Same "replaces the full set" convention. See ProductFaq.
  faqs?: { question: string; answer: string; order?: number }[];
  // Storefront SEO — all optional, sensible fallbacks computed server-side
  // (see backend PublicService) when left unset. slug is auto-generated
  // from name on create if omitted; editing it after publish is a deliberate
  // choice (see products.service.ts), not something the form does silently.
  slug?: string;
  metaTitle?: string;
  metaDescription?: string;
  // Bill of Materials — product-level default recipe. Replaces the full
  // set on update when provided (same convention as images/collectionIds);
  // omitted leaves it untouched. See ProductIngredientLink.
  ingredients?: { ingredientId: number; quantityPerUnit: number }[];
  // Product page "Additional information" accordion blocks. Replaces the
  // full set when provided, same convention as attributes/faqs above.
  additionalInfo?: { id: string; title: string; body: string; visible: boolean }[];
}

export interface UpdateVariantInput {
  sku?: string;
  barcode?: string;
  price?: number;
  compareAtPrice?: number;
  weight?: number;
  imageId?: number | null;
  // Bill of Materials — this variant's override recipe, replacing the
  // product default for exactly this variant when provided.
  ingredients?: { ingredientId: number; quantityPerUnit: number }[];
}

export interface Product {
  id: number;
  name: string;
  description: string | null;
  price: string;
  compareAtPrice: string | null;
  // Returned by the API (toResponse spreads every scalar product column) but
  // not previously declared here — used by the CSV export/import round trip.
  costPrice: string | null;
  sku: string;
  barcode: string | null;
  status: string;
  trackInventory: boolean;
  continueSellingOutOfStock: boolean;
  // Phase A (Ingredient-Based Stock) — false (default): this product IS its
  // own atomic stock unit, auto-mirrored as an invisible shadow Ingredient
  // (see the Inventory card / OutletQuantityTable, unchanged UI). true:
  // stock/availability is computed from `ingredients` (the recipe) against
  // real Ingredient stock instead — the Inventory card is replaced by the
  // Recipe section, and lowStockThreshold below is always null (no single
  // number across a multi-ingredient recipe; set thresholds per-ingredient
  // on the Ingredients page instead).
  usesIngredients: boolean;
  chargeTax: boolean;
  isCheckoutAddon: boolean;
  // "New" badge merchandising metadata (stakeholder #6). isNew: merchant
  // flag driving the storefront NEW badge. newUntil: optional 'YYYY-MM-DD'
  // expiry (the API returns it DATE_FORMAT'd to a string), null = no
  // expiry. Optional here only so existing test fixtures need no change —
  // the API always returns both.
  isNew?: boolean;
  newUntil?: string | null;
  // Per-product override of Shop.estimatedDeliveryTime{From,To,Unit} (PDP
  // "Delivered in X" line). All three null/omitted = use the shop default.
  // Optional here for the same existing-fixture reason as isNew above.
  estimatedDeliveryTimeFrom?: number | null;
  estimatedDeliveryTimeTo?: number | null;
  estimatedDeliveryTimeUnit?: "minutes" | "hours" | "days" | null;
  // Longer notice than the shop's own, for this product only. null = none.
  leadMinutes?: number | null;
  isGiftCard: boolean;
  giftCardDenominations: number[];
  // Per-product opt-in gating the Variants/Attributes/FAQs sections of the
  // product form (ProductForm.tsx) — replaces the old shop-wide
  // productVariantsEnabled/productAttributesEnabled/productFaqsEnabled toggles.
  showVariants: boolean;
  showAttributes: boolean;
  showFaqs: boolean;
  vendor: string | null;
  productType: string | null;
  // Optional brand (see the Brands page). `brandId` is the raw column;
  // `brand` is the resolved row, null when unset.
  brandId: number | null;
  brand: { id: number; name: string; logoUrl: string | null } | null;
  // null means the shop's default class applies, not that the product is untaxed.
  taxClassId: number | null;
  physicalProduct: boolean;
  weight: string | null;
  weightUnit: WeightUnit;
  dimensions: string | null;
  slug: string;
  metaTitle: string | null;
  metaDescription: string | null;
  // null when no outlet was resolved for this request (e.g. an admin
  // viewing the catalog without picking a branch) — distinct from 0, which
  // means "this outlet genuinely has none in stock". Always resolved for a
  // branch user (forced to their own outlet server-side).
  stockQuantity: number | null;
  lowStockThreshold: number | null;
  // Only present when fetched with allOutlets: true — see getProduct.
  stockByOutlet?: StockByOutlet[];
  // All-time units sold across non-cancelled orders, shop-wide (not
  // outlet-filtered — unlike stockQuantity, which is per-selected-branch).
  totalSold: number;
  thumbnail: string;
  images: ProductImage[];
  attributes: ProductAttribute[];
  faqs: ProductFaq[];
  additionalInfo: ProductAdditionalInfoBlock[] | null;
  hasVariants: boolean;
  options: ProductOption[];
  variants: ProductVariant[];
  collections: Collection[];
  tags: string[];
  // Bill of Materials — this product's own default recipe (applies
  // directly when hasVariants is false; each variant either overrides it
  // or inherits it, see ProductVariant.ingredientOverrides).
  // makeableQuantity/limitedByIngredient mirror the variant-level fields'
  // own doc comment.
  ingredients: ProductIngredientLink[];
  makeableQuantity: number | null;
  limitedByIngredient: string | null;
}

// Shared by products' and ingredients' CSV import preview/confirm — see
// backend's products-import.ts for the header/type contract this mirrors.
export interface ImportRowResult {
  rowNumber: number;
  kind: "product" | "variant" | "ingredient";
  identifier: string;
  action: "create" | "update" | "reject";
  errors: string[];
}
export interface ImportPreviewResult {
  rows: ImportRowResult[];
}
export interface ImportConfirmResult {
  rows: ImportRowResult[];
  created: number;
  updated: number;
  skipped: number;
}

// "Scan to Stock" — see backend/src/scan for the OCR/parsing pipeline this
// mirrors.
export interface ScanSettings {
  excludeKeywords: string[];
  includeKeywords: string[];
  defaultOutletId: number | null;
  unmatchedBehavior: "ask" | "create";
  // Read invoices with AI (default on). Off = the basic scanner, nothing sent out.
  aiScanningEnabled: boolean;
}

// This shop's AI scans in the current (UTC) month and its monthly limit.
export interface ScanAiUsage {
  month: string;
  used: number;
  limit: number;
  limitSource: "shop" | "platform";
}

export type ScanLineField = "name" | "quantity" | "unit" | "unit_price" | "line_total";
export type ScanDocumentField =
  | "supplier_name"
  | "invoice_number"
  | "invoice_date"
  | "currency"
  | "subtotal"
  | "tax"
  | "total";

export interface ScanExtractedDocument {
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  uncertainFields: ScanDocumentField[];
}

export interface ScanMatchSuggestion {
  id: number;
  type: "product" | "ingredient";
  name: string;
  score: number;
}

export interface ScanPreviewItem {
  rawLine: string;
  name: string;
  // null = could not be read (flagged in uncertainFields).
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  lineTotal: number | null;
  // Cost per unit to start from: unit price, else line total / quantity.
  price: number | null;
  uncertainFields: ScanLineField[];
  suggestions: ScanMatchSuggestion[];
}

export interface ScanPreviewResult {
  imageUrl: string;
  documentType: "image" | "pdf";
  extractor: "ai" | "basic";
  // Why the AI reader was not used (null when it was).
  aiSkippedReason: string | null;
  aiSkippedMessage: string | null;
  basicScannerMessage: string | null;
  // Raw OCR text: basic scanner only.
  rawText: string | null;
  document: ScanExtractedDocument;
  items: ScanPreviewItem[];
  droppedByKeywords: number;
  aiUsage: ScanAiUsage;
  defaultOutletId: number | null;
  unmatchedBehavior: "ask" | "create";
}

export interface ScanCommitNewItem {
  name: string;
  price?: number;
  collectionId?: number;
  unit?: string;
}

export interface ScanCommitItem {
  targetType: "product" | "ingredient";
  matchedId?: number;
  // Required whenever matchedId resolves to a variant-carrying product —
  // scanned stock has to land on one specific variant's shadow ingredient.
  variantId?: number;
  outletId: number;
  quantity: number;
  // OCR-parsed and merchant-confirmed/edited cost — persisted to the
  // target's own cost field (product.costPrice / ingredient.costPerUnit)
  // on commit. Optional — omitted skips price capture for that line.
  price?: number;
  createNew?: ScanCommitNewItem;
}

export interface ScanCommitResult {
  batchId: number;
  created: number;
  updated: number;
  total: number;
}

export type UserRole = "admin" | "manager" | "branch" | "order_manager" | "viewer" | "cashier" | "waiter" | "kitchen" | "rider";

export const STAFF_ROLE_LABELS: Record<UserRole, string> = {
  admin: "Admin",
  manager: "Store manager",
  branch: "Branch",
  order_manager: "Order manager",
  viewer: "Viewer",
  cashier: "Cashier",
  waiter: "Waiter",
  kitchen: "Kitchen",
  rider: "Rider",
};

// What each account can do, in plain words (Team page).
export const STAFF_ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: "Everything, including payments, domain, billing and other admins.",
  manager:
    "Runs the shop day to day: orders, products, stock, discounts, customers, reports and the team. No billing, payment keys, domain, design or admin accounts.",
  branch: "One branch only: its orders, stock, purchasing and deliveries. No prices or settings.",
  order_manager: "Orders in every branch, and creating orders for customers. No prices, stock changes or settings.",
  viewer: "Looks, never changes: orders, products, customers, reports and the activity log.",
  cashier:
    "One branch only: sees and moves its orders, creates orders at your prices and takes payment. No price changes, reports, refunds or settings.",
  waiter:
    "One branch only, and only the tables at the point of sale: takes orders, moves and splits tables. Takes payment only if you allow it. No prices, discounts, customers or reports.",
  kitchen:
    "One branch only, and only the kitchen and bar screen: sees what to make and marks it ready. No prices, customers, payments or reports.",
  rider: "Delivers orders. Sees only the delivery screens on their phone, never the shop panel.",
};

// GET /auth/2fa (staff) and, normalised by the platform adapter, the platform tier.
export interface TwoFactorStatus {
  enabled: boolean;
  pendingEnrollment: boolean;
  recoveryCodesRemaining: number;
  // The shop (or, for platform admins, the deployment) requires two-factor.
  required: boolean;
}

// One signed-in device (a refresh-token family). No token material, ever.
export interface StaffSession {
  id: string;
  userAgent: string | null;
  ip: string | null;
  startedAt: string;
  lastActiveAt: string;
  current: boolean;
}

export interface AuthUser {
  id: number;
  shopId: number;
  outletId: number | null;
  name: string;
  // A rider or cashier may log in with a phone alone.
  email: string | null;
  phone?: string | null;
  role: UserRole;
  // The one protected admin of the shop.
  isOwner?: boolean;
  // Any staff member an admin lets deliver as well.
  canDeliver?: boolean;
  emailVerified: boolean;
  createdAt: string;
  // Only populated by GET /auth/users (the outlet management page's user list).
  outlet?: { id: number; name: string } | null;
  shopName?: string;
  // Set only on a token a platform admin minted via "Impersonate" (see
  // PlatformAdminService.impersonate) — drives ImpersonationBanner. Absent
  // (not merely false) on every normal merchant session.
  impersonating?: boolean;
  // GET /auth/me only. enrollmentRequired: the shop requires two-factor and this
  // user has not set it up, so the API refuses everything but the enrolment
  // endpoints until they do.
  twoFactor?: { enabled: boolean; enrollmentRequired: boolean };
  // GET /auth/me only: the shop is offline because its Requital plan is unpaid
  // ("billing") or has ended ("cancelled"). The API then answers only the plan page
  // and the data exports.
  billingLocked?: "billing" | "cancelled";
}

// One row of the Team page (GET /auth/users).
export interface TeamMember extends AuthUser {
  phone: string | null;
  isOwner: boolean;
  canDeliver: boolean;
  switchedOff: boolean;
  invitePending: boolean;
  twoFactorOn: boolean;
  lastActiveAt: string | null;
  // False for the Owner, yourself, and accounts above yours.
  canManage: boolean;
  rider: { driverId: number; outletIds: number[]; regionIds: number[]; zoneIds: number[] } | null;
}

// GET /shop/basics: what every staff screen may know about the shop.
export interface ShopBasics {
  id: number;
  name: string;
  displayName: string | null;
  currency: string;
  taxDisplayText: string | null;
  countryCode: string | null;
  timezone: string;
  published: boolean;
  productEditorMode: "simple" | "advanced" | null;
  dynamicThemeBuilderEnabled: boolean;
  subdomain: string;
  domainType: Shop["domainType"];
  customDomain: string | null;
  customDomainStatus: Shop["customDomainStatus"];
  riderAccounts: boolean;
  // The till is on for this shop.
  pointOfSale?: boolean;
  // The fuller buying (requests, bills, payments) is on for this shop.
  buyingPlus?: boolean;
  // Quotes, companies and their invoices are on for this shop.
  companySales?: boolean;
  // The books (money, costs, profit) are on for this shop.
  books?: boolean;
  // The owner has set an order limit or a special date.
  orderLimits?: boolean;
  // Gift options are on for the shop.
  giftOptions?: boolean;
  // A new shop still working through its "Get ready to open" list.
  gettingReady?: boolean;
}

// Mirrors backend/src/shop/get-ready.service.ts.
export type ReadyStepKey = "products" | "delivery" | "payment" | "look" | "policies" | "email" | "open" | "order";
export interface ReadyStep {
  key: ReadyStepKey;
  done: boolean;
  count?: number;
}
export interface ReadyList {
  active: boolean;
  steps: ReadyStep[];
}

// Fixed vocabulary — mirrors backend/src/common/permissions.ts exactly.
// Kept as a plain union (not admin-extensible) so every value here is
// guaranteed to correspond to a real enforcement point.
export const ALL_PERMISSIONS = [
  "orders.view",
  "orders.manage",
  "orders.create",
  "dashboard.view",
  "products.view",
  "products.manage_stock",
  "ingredients.view",
  "search.use",
  "outlets.view_own",
  "delivery_zones.view",
  "payments.generate_link",
  "purchase_orders.view",
  "purchase_orders.manage",
  "purchase_orders.receive",
  "deliveries.view",
  "deliveries.manage",
] as const;
export type Permission = (typeof ALL_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  "orders.view": "View orders",
  "orders.manage": "Manage orders (create, update status, cancel, notes)",
  "orders.create": "Create custom orders and send payment links",
  "dashboard.view": "View dashboard",
  "products.view": "View product catalog",
  "products.manage_stock": "Manage stock (adjust, transfer, thresholds)",
  "ingredients.view": "View ingredients",
  "search.use": "Use search",
  "outlets.view_own": "View own outlet details",
  "delivery_zones.view": "View delivery zones",
  "payments.generate_link": "Generate payment links",
  "purchase_orders.view": "View purchase orders",
  "purchase_orders.manage": "Manage purchase orders (create, edit, send, cancel)",
  "purchase_orders.receive": "Receive purchase order deliveries into stock",
  "deliveries.view": "View drivers and delivery runs",
  "deliveries.manage": "Manage drivers and delivery runs (build, dispatch, cancel)",
};

// A named, admin-defined bundle of permissions that can be assigned to a
// staff member at a specific outlet — layered on top of (never replacing)
// the shop-wide role above. See BranchRoleAssignment.
export interface BranchRole {
  id: number;
  shopId: number;
  name: string;
  permissions: Permission[];
  createdAt: string;
}

// One row per (user, outlet): "at this outlet, this user's effective
// permissions come from this branch role instead of their shop-wide role."
// Restrict-only — can never grant more than the user's shop-wide role
// already permits (enforced server-side by intersection, not by this
// shape or the UI).
export interface BranchRoleAssignment {
  id: number;
  userId: number;
  outletId: number;
  branchRoleId: number;
  user: { id: number; name: string; email: string | null; role: UserRole };
  outlet: { id: number; name: string };
  branchrole: { id: number; name: string; permissions: Permission[] };
}

export interface Outlet {
  id: number;
  shopId: number;
  name: string;
  nameAr: string | null;
  email: string | null;
  whatsapp: string | null;
  // Top-level enable/disable switch, independent of the hours-derived
  // isOpen status.
  active: boolean;
  region?: Region | null;
  area: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  // Per-branch schedule, independent of Shop's — null means no schedule set
  // yet (server treats that as always-open, not always-closed).
  businessHours: Partial<BusinessHours> | null;
  closedOverride: boolean;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryRadiusKm: number | null;
  createdAt: string;
  // Server-computed from businessHours + closedOverride + Shop.timezone —
  // not a stored field, always reflects "now" at read time.
  isOpen: boolean;
}

export type TrademarkFormat = "brand" | "legal";
export type ProductDisplayOrientation = "grid" | "list";
export type ShopLanguage = "en" | "ar";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type BusinessHours = Record<Weekday, { open: string; close: string; closed: boolean }>;

export interface Shop {
  id: number;
  name: string;
  subdomain: string;
  // See ShopDomainConfig below for the full picture — this is just the
  // stored raw column, kept here since GET /shop returns the whole row.
  domainType: "subdomain" | "custom";
  customDomain: string | null;
  // GET /shop returns the whole row; storefrontUrlFor only trusts a custom
  // domain once this is "verified". CustomDomainStatus is declared further down.
  customDomainStatus: CustomDomainStatus | null;
  // Gates storefront visibility + the platform sitemap — see the "Publish
  // your store" action on this page (Settings > Business Information) and
  // backend PublicService.assertPublished.
  published: boolean;
  currency: string;
  displayName: string | null;
  legalName: string | null;
  trademarkFormat: TrademarkFormat;
  logoUrl: string | null;
  email: string | null;
  whatsappCountryCode: string | null;
  whatsappNumber: string | null;
  description: string | null;
  country: string | null;
  address: string | null;
  timezone: string;
  notifyWhatsapp: boolean;
  notifyCustomersWhatsapp: boolean;
  notifyEmail: boolean;
  notifyAbandonedCart: boolean;
  abandonedCartWindowMinutes: number;
  notifyLowStockDigest: boolean;
  notifyDailySalesSummary: boolean;
  notifyWeeklyDigest: boolean;
  autoDeductIngredientStock: boolean;
  giftOptionsEnabled: boolean;
  occasionRemindersEnabled: boolean;
  // Arabic for shoppers (Settings > Storefront > Arabic).
  arabicEnabled: boolean;
  arabicFirst: boolean;
  invoiceBilingual: boolean;

  // Store Configuration — functional
  businessType: string | null;
  defaultLanguage: ShopLanguage;
  defaultDeliveryFee: string;
  taxDisplayText: string | null;
  trn?: string | null;
  productDisplayOrientation: ProductDisplayOrientation;
  productImageZoomEnabled: boolean;
  showCollectionMenu: boolean;
  allowPreOrders: boolean;
  customerConfirmationRequired: boolean;
  externalDeliveryEnabled: boolean;
  asapDeliveryEnabled: boolean;
  deliveryCalendarEnabled: boolean;
  // JSON string, see BusinessHours for the parsed shape.
  businessHours: string | null;
  whatsappFloatingButtonEnabled: boolean;
  birthdayDiscountEnabled: boolean;

  // Which admin product-form experience this shop's merchants get — set on
  // the Account Setup wizard's Review step, editable in Settings > Business
  // Information. Only controls the product form's starting state — see
  // Product.showVariants/showAttributes/showFaqs for the actual per-product
  // opt-in this replaced (the old shop-wide productVariantsEnabled/
  // productAttributesEnabled/productFaqsEnabled toggles).
  productEditorMode: "simple" | "advanced";
  customerSurveyEnabled: boolean;
  // The buyer sees the delivery photo (order page and delivered email).
  sendDeliveryPhotoToCustomer: boolean;
  // Off = no delivery time is promised, whatever the three estimatedDeliveryTime fields hold.
  showDeliveryTime: boolean;
  disableStoreCart: boolean;
  cartDisabledMode: "buy_now" | "contact_to_order";

  // Store Configuration — placeholder preference (no feature behind it yet)
  dynamicThemeBuilderEnabled: boolean;

  // Online Presence — platform -> URL, only toggled-on platforms have a key.
  // No storefront exists yet to render these into.
  socialLinks: Partial<Record<SocialPlatform, string>> | null;

  // --- Delivery & Pickup: business-level, shared across every outlet ---
  deliveryPaymentCardOnline: boolean;
  deliveryPaymentCashOnDelivery: boolean;
  deliveryPaymentCardOnDelivery: boolean;
  pickupPaymentCardOnline: boolean;
  pickupPaymentCashOnPickup: boolean;
  pickupPaymentCardOnPickup: boolean;
  // Independent of businessHours (store hours) and of each other.
  deliveryHours: Partial<BusinessHours> | null;
  pickupHours: Partial<BusinessHours> | null;
  deliveryTimeSlotGapMinutes: number;
  deliveryPreparationTimeMinutes: number;
  deliveryPreparationPlusDeliveryTimeMinutes: number;
  estimatedDeliveryTimeFrom: number;
  estimatedDeliveryTimeTo: number;
  estimatedDeliveryTimeUnit: "minutes" | "hours" | "days";
  // #13 — "HH:MM" same-day cutoff (shop timezone), or null when off.
  sameDayCutoffTime: string | null;
  pickupTimeSlotGapMinutes: number;
  pickupPreparationTimeMinutes: number;
  pickupPreparationPlusTimeMinutes: number;

  // --- Order Setting ---
  allowSameDayOrders: boolean;
  allowNextDayOrders: boolean;
  taxRate: string;
  taxInclusive: boolean;
  // Whether the delivery fee is taxable. false is the behaviour the backend has
  // always had; the per-line computation that reads it ships separately.
  taxOnDelivery: boolean;
}

// Backs the Publish toggle's disabled/tooltip state — see
// backend ShopService.getPublishReadiness, the single source of truth this
// mirrors (also enforced server-side on the PATCH /shop transition itself,
// so this is a UX nicety on top of a real check, not the only guard).
export interface PublishReadiness {
  ready: boolean;
  missing: string[];
}

// Custom-domain DNS-TXT ownership state — see docs/plans/custom-domain-resolver.md
// Phase 2 (backend CustomDomainVerificationService).
export type CustomDomainStatus = "pending" | "verifying" | "verified" | "failed";

// GET/PATCH /shop/domain's response shape — see backend ShopService.getDomainConfig.
export interface ShopDomainConfig {
  type: "subdomain" | "custom";
  subdomain: string;
  customDomain: string | null;
  // null for a subdomain-only shop; otherwise the ownership-verification state.
  status: CustomDomainStatus | null;
  // The TXT record the merchant adds to prove control. Present while a
  // custom-domain claim exists and is not yet verified (so also on "failed").
  verification: { recordName: string; recordValue: string } | null;
  storefrontUrl: string;
}

// POST /shop/domain/verify — runs the DNS-TXT check for the current claim now,
// rather than waiting for the backend's periodic sweep.
export interface VerifyDomainResult {
  status: CustomDomainStatus | null;
  verified: boolean;
  message?: string;
}

export const FONT_CHOICES = ["inter", "poppins", "playfair-display", "roboto"] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];

export interface BannerImage {
  id?: number;
  url: string;
  linkUrl?: string | null;
  order: number;
}

export interface ThemeSettings {
  shopId: number;
  brandColor: string | null;
  secondaryColor: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  faviconUrl: string | null;
  // Rendered in the storefront footer's brand column (see
  // storefront/components/Footer.tsx).
  footerLogoUrl: string | null;
  // Merchant-written blurb for the footer's brand column.
  footerDescription: string | null;
  heroText: string | null;
  fontFamily: FontChoice | null;
  // Announcement-bar messages, rendered above the storefront header.
  notificationText: string[] | null;
  // Off by default even with saved text — see the field's own schema
  // comment (backend/prisma/schema.prisma).
  announcementBarEnabled: boolean;
  // Static (joined with "•") vs. a continuously scrolling marquee.
  announcementBarScrolling: boolean;
  // Real multi-image homepage slideshow — see BannerImage above. Ordered.
  images: BannerImage[];
  // Storefront-facing contact number(s) — distinct from shop.whatsappNumber.
  contactNumbers: string[] | null;
  // Record<ThemeColorKey, hex> — see THEME_COLOR_FIELDS below for the full
  // key list, grouping, and which ones the storefront actually applies.
  colors: Record<string, string> | null;
  // Layout tab — see HOMEPAGE_LAYOUTS below.
  homepageLayout: HomepageLayout;
  // Phase C — what the storefront Home tab renders. Always a real value,
  // same rule as homepageLayout.
  homeTabMode: HomeTabMode;
  // Theme Customizer v2 — see the enum exports below. Always a real value,
  // same rule as homepageLayout.
  topBarLayout: TopBarLayout;
  iconStyle: IconStyle;
  buttonRadius: ButtonRadius;
  buttonFill: ButtonFill;
  pdpLayout: PdpLayout;
  cartLayout: CartLayout;
  checkoutLayout: CheckoutLayout;
  footerLayout: FooterLayout;
  headerDensity: Density;
  footerDensity: Density;
  // Home tab "collections" mode's own grid settings — always a real value,
  // same rule as homepageLayout above.
  collectionsGridColumns: number;
  collectionsGridGap: string;
  collectionsGridShowTitle: boolean;
  collectionsGridImageAspectRatio: string;
  // Null only for a shop that's never saved any theme field yet (no row
  // exists) — used for the Theme library page's "last saved" timestamp.
  updatedAt: string | null;
}

// --- New visual theme builder (Theme library + /theme/[id]/builder) ---
// Deliberately a separate model from ThemeSettings above (a real `theme`
// table, not `themesettings`) — mirrors backend/src/themes/theme-config.
// types.ts by hand, same no-shared-package convention as everything else
// in this file. See that file's own header comment for why Header/Footer
// are separate global-chrome slots, not members of `sections[]`.

export type ThemeSectionType =
  | "announcement_bar"
  | "hero"
  | "featured_collections"
  | "product_grid"
  | "testimonials"
  | "rich_text"
  | "image_text"
  | "newsletter"
  | "brands"
  // Tabbed product carousel — pill toggles swap the product set client-side
  // (theme-builder-expansion Phase 2). Mirrors backend
  // theme-config.types.ts. settings.tabs: { id, label, collectionId }[].
  | "product_tabs"
  // Trust / social-proof strip (Phase 6) — trust_item + rating_badge blocks.
  | "trust_bar";

export const SECTION_TYPES: ThemeSectionType[] = [
  "announcement_bar",
  "hero",
  "featured_collections",
  "product_grid",
  "testimonials",
  "rich_text",
  "image_text",
  "newsletter",
  "brands",
  "product_tabs",
  "trust_bar",
];

export const SECTION_TYPE_LABELS: Record<ThemeSectionType, string> = {
  // NOT "Announcement bar": that name belongs to the one persistent bar above the header, which has
  // its own row at the top of the Sections tab. This section is a strip placed in the homepage body.
  announcement_bar: "Announcement strip",
  hero: "Hero",
  featured_collections: "Featured Collections",
  product_grid: "Product Grid",
  testimonials: "Testimonials",
  rich_text: "Rich Text",
  image_text: "Image + Text",
  newsletter: "Newsletter Signup",
  brands: "Brands",
  product_tabs: "Tabbed Products",
  trust_bar: "Trust Bar",
};

export type ScrollAnimation = "none" | "fade-in" | "slide-up" | "slide-left" | "slide-right";
// Phase A (motion foundation) — section-entrance vocabulary extension, additive
// to the legacy ScrollAnimation values. Mirrors backend theme-config.types.ts.
// Post-G0 batch — mirrors backend theme-config.types.ts.
export type SectionEntrance = ScrollAnimation | "scale-in" | "blur-in" | "mask-reveal" | "rotate-in";
export type SectionVisibility = "desktop" | "mobile" | "both";

// Phase B1 (design-token foundation) — mirrors backend theme-config.types.ts.
export type RadiusPreset = "sharp" | "subtle" | "rounded" | "soft" | "pill";
export interface RadiusSettings {
  preset?: RadiusPreset;
  applyToButtons?: boolean;
}
// Phase B2 — the density scale. Mirrors backend theme-config.types.ts.
export type DensityPreset = "compact" | "cozy" | "comfortable" | "spacious";
export interface DensitySettings {
  preset?: DensityPreset;
}
export type CardStyle =
  | "minimal"
  | "bordered"
  | "shadowed"
  | "elevated"
  | "outlined-hover"
  | "filled"
  | "polaroid"
  | "overlay";
export type ImageAspect = "square" | "portrait" | "landscape" | "tall";
export type TypographyPairing =
  | "modern-sans"
  | "editorial-serif"
  | "warm-humanist"
  | "grotesque"
  | "classic"
  | "bold-display"
  | "handwritten-accent";
export type TypeScale = "compact" | "default" | "spacious" | "dramatic";

// Phase A — the global motion model (docs/plans/theme-templates-and-motion.md
// §2). Mirrors backend theme-config.types.ts's MotionSettings. OPTIONAL and
// inert when `intensity` is unset — the only true no-op (`intensity: 'standard'`
// is a deliberate near-today baseline, not byte-identical). The admin Motion
// panel (MotionSettings.tsx) exposes intensity/speed/easing/scrollMotion/
// hoverMotion/smoothScroll; the rest are typed for a stable shape but have no
// consumer until Phase E/F.
export interface MotionSettings {
  intensity?: "none" | "subtle" | "standard" | "expressive";
  speed?: number;
  easing?: "standard" | "gentle" | "snappy" | "overshoot" | "linear";
  scrollMotion?: boolean;
  hoverMotion?: boolean;
  smoothScroll?: boolean;
  scrollProgressBar?: boolean;
  snapSections?: boolean;
  decorativeParallax?: boolean;
  customCursor?: boolean;
}

export interface SectionMotionSettings {
  entrance?: SectionEntrance;
  stagger?: boolean;
  animateOnce?: boolean;
  trigger?: "scroll" | "load";
}

// REWORK NOTE (Shopify-parity rework): from-scratch replacement of the flat
// PR #31 shape (ThemeElement -> ThemeBlock, now recursive; GlobalThemeSettings
// expanded from 8 flat fields to 18 nested categories). Mirrors
// backend/src/themes/theme-config.types.ts by hand.
export interface ThemeBlock {
  id: string;
  type: string;
  visible: boolean;
  order: number;
  settings: Record<string, unknown>;
  blocks?: ThemeBlock[];
}

export interface SectionSettings {
  typography?: Record<string, unknown>;
  spacing?: { top?: number; bottom?: number; left?: number; right?: number };
  background?: Record<string, unknown>;
  schemeId?: string;
  scrollAnimation?: ScrollAnimation;
  motion?: SectionMotionSettings;
  imageAspect?: ImageAspect;
  visibility?: SectionVisibility;
  // §8.7 item 5 — newsletter section only.
  successAnimation?: boolean;
  [key: string]: unknown;
}

export interface ThemeSection {
  id: string;
  type: ThemeSectionType;
  visible: boolean;
  order: number;
  settings: SectionSettings;
  blocks: ThemeBlock[];
}

// theme-builder-expansion Phase 3 (TBE1) — mirrors backend
// theme-config.types.ts's HeaderRow. An OPTIONAL grouping over the flat
// blocks[]; `header.settings.rows` absent ⇒ storefront renders today's
// single 3-zone grid unchanged. No structural change.
export interface HeaderRow {
  id: string;
  blockIds: string[];
  align?: "left" | "center" | "right" | "between" | "zones";
  background?: string;
}

// C1/C2 batch — mirrors backend theme-config.types.ts's MobileNavMode.
export type MobileNavMode = "scroll" | "drawer" | "bottom-bar" | "fullscreen";

// §8.7 item 2 — mirrors backend theme-config.types.ts's HeaderScrollBehavior.
export type HeaderScrollBehavior = "static" | "sticky" | "shrink" | "hide-on-scroll" | "reveal-on-hero";

// Phase 5 (TBE3) — persistent chrome announcement bar, at
// `header.settings.announcementBar`. Distinct from the homepage-body
// `announcement_bar` section. Mirrors backend theme-config.types.ts.
export interface AnnouncementBarConfig {
  enabled: boolean;
  messages: string[];
  scrolling?: boolean;
  speed?: "fast" | "medium" | "slow"; // rotation interval of a non-marquee bar
  // Marquee scroll speed in px/second (10..200). null / absent = 40.
  marqueeSpeed?: number | null;
  // Set by the Sections tab's Announcement bar panel: authoritative, Off = no bar at all.
  managed?: boolean;
  dismissible?: boolean;
  background?: string;
  textColor?: string;
}

export interface HeaderFooterConfig {
  settings: Record<string, unknown>;
  blocks: ThemeBlock[];
}

// --- Theme Settings: 18 categories, matching Shopify Horizon's real
// settings_schema.json, with a deliberate Dawn-style multi-scheme color
// system layered in per the confirmed spec. Mirrors backend's
// theme-config.types.ts field-for-field. ---

export interface LogoSettings {
  defaultLogoUrl?: string;
  inverseLogoUrl?: string;
  desktopHeight: number;
  mobileHeight: number;
  faviconUrl?: string;
}

export interface ColorScheme {
  id: string;
  name: string;
  background: string;
  backgroundGradient?: string;
  text: string;
  button: string;
  buttonLabel: string;
  secondaryButtonLabel: string;
  border?: string;
  shadow?: string;
}

export type TextLineHeight = "tight" | "normal" | "loose";
export type TextLetterSpacing = "tight" | "normal" | "wide";
export type TextCase = "default" | "uppercase";
export type FontRole = "heading" | "accent";

export interface ParagraphTextPreset {
  size: number;
  lineHeight: TextLineHeight;
}

export interface HeadingTextPreset {
  font: FontRole;
  size: number;
  lineHeight: TextLineHeight;
  letterSpacing: TextLetterSpacing;
  case: TextCase;
}

export interface TypographySettings {
  bodyFont: string;
  subheadingFont: string;
  headingFont: string;
  accentFont: string;
  paragraph: ParagraphTextPreset;
  h1: HeadingTextPreset;
  h2: HeadingTextPreset;
  h3: HeadingTextPreset;
  h4: HeadingTextPreset;
  h5: HeadingTextPreset;
  h6: HeadingTextPreset;
  // Phase B1 — optional. `pairing` sources the 4 font roles from a named
  // bundle; `scale` overrides `--text-h*-size` from a per-scale table (the
  // per-heading Size fields grey out while it's set); `baseFontSize` drives
  // `--text-paragraph-size`.
  pairing?: TypographyPairing;
  scale?: TypeScale;
  baseFontSize?: 14 | 15 | 16 | 17;
}

export interface PageLayoutSettings {
  width: "narrow" | "normal" | "wide";
}

export interface AnimationSettings {
  pageTransition: boolean;
  productCardTransition: boolean;
  addToCart: boolean;
  // Post-G0 batch — mirrors backend theme-config.types.ts.
  cardHoverEffect: "none" | "zoom" | "rise" | "swap" | "desaturate" | "quick-add-slide" | "overlay" | "shadow" | "tilt";
  // Post-G0 batch — see backend theme-config.types.ts.
  imageLoad?: "none" | "fade";
  // §8.13.C item 16 — fly-to-cart. Optional opt-in; absent/"none" ⇒ no
  // add-to-cart animation. Fires only when `addToCart` (master switch) is on.
  addToCartStyle?: "none" | "fly";
}

export interface BadgeSettings {
  position: "top_right" | "top_left" | "bottom_right" | "bottom_left";
  cornerRadius: number;
  saleSchemeId: string;
  soldOutSchemeId: string;
  font: "body" | "accent";
  case: TextCase;
  // §8.13.C item 1 — optional shape variant; absent/"rectangle" ⇒ no-op.
  style?: "pill" | "rectangle" | "ribbon" | "tag" | "circle";
  // §8.13.C item 5 — optional; one-shot pop on badge mount.
  entranceAnimation?: boolean;
  // Stakeholder #6 — all OPTIONAL, absent ⇒ today's behaviour. newLabel:
  // per-product "NEW" badge text (default "NEW"). saleLabel: discount
  // badge template, "{percent}" is substituted with the computed % (default
  // "-{percent}%"; a placeholder-free string is used verbatim). newSchemeId:
  // colour scheme for the NEW badge (falls back to saleSchemeId).
  // ribbonColor: solid hex for the "ribbon" shape only (default "#dc2626").
  newLabel?: string;
  saleLabel?: string;
  newSchemeId?: string;
  ribbonColor?: string;
}

// hoverEffect/pressEffect (§8.7 item 1) — OPTIONAL, mirrors backend
// theme-config.types.ts. Shared by .primary and .secondary even though only
// .primary renders anywhere today.
export type ButtonHoverEffect = "none" | "sweep" | "shine" | "border-fill" | "icon-nudge";

export interface ButtonStyleSettings {
  borderThickness: number;
  cornerRadius: number;
  font: "body" | "accent";
  case: TextCase;
  hoverEffect?: ButtonHoverEffect;
  pressEffect?: boolean;
  // §8.13.C item 9 (buttons.primary only) — when true, the button
  // border-radius uses buttons.pillCornerRadius (default 9999) instead of
  // --theme-radius. Absent ⇒ today's radius. Names overlap slightly with
  // pillCornerRadius (that field holds the value, this gates its use) —
  // minor schema untidiness, not worth touching the existing field.
  pill?: boolean;
}

export interface ButtonSettings {
  primary: ButtonStyleSettings;
  secondary: ButtonStyleSettings;
  pillCornerRadius: number;
  // Shape and fill of every button in the shop. Absent (themes saved before 2027-01) means the
  // shop"s older Layout setting still decides: see storefront/lib/theme-shop.ts.
  shape?: "sharp" | "rounded" | "pill";
  fill?: "solid" | "outline";
}

export interface CartSettings {
  // The shopper can write a note in the cart. OPTIONAL, absent => off. Not `allowNote`:
  // that never did anything and is saved as true in older themes.
  orderNote?: boolean;
  allowNote: boolean;
  allowDiscounts: boolean;
  installments: boolean;
  acceleratedCheckout: boolean;
  emptyCartLink?: string;
  mediaBorderStyle: "none" | "solid";
  mediaCornerRadius: number;
  // §8.13.C item 13 — optional storefront render hints.
  itemAnimation?: boolean;
  subtotalAnimation?: "none" | "flash" | "count";
  // Absent: the shop"s older Layout setting decides.
  layout?: "full_page" | "drawer";
}

export interface DrawerSettings {
  schemeId: string;
  bordersStyle: "none" | "solid";
  dropShadow: boolean;
  // §8.13.C item 13 — cart drawer open transition; absent/'slide' ⇒ today's.
  animation?: "slide" | "slide-fade" | "scale" | "none";
}

export interface IconSettings {
  stroke: "thin" | "default" | "heavy";
  // §8.7 item 4 — optional; absent renders identically to "rounded" (lucide's
  // own default). Only wired for header + search icons on the storefront.
  corners?: "rounded" | "sharp";
  // Absent: the shop"s older Layout setting decides.
  style?: "outline" | "solid";
}

export interface InputFieldSettings {
  borderThickness: number;
  cornerRadius: number;
  textPreset: string;
  // §8.13.C item 7 — the only assigned consumer of this category.
  // 'float-label' is built (newsletter input); 'border'/'glow' reserved,
  // unbuilt. Absent/'none' ⇒ today's plain input.
  focusAnimation?: "none" | "border" | "glow" | "float-label";
}

export interface PopoverSettings {
  schemeId: string;
  cornerRadius: number;
  borders: "none" | "solid";
  dropShadow: boolean;
}

export interface PriceSettings {
  currencyCode: {
    productPages: boolean;
    productCards: boolean;
    cartItems: boolean;
    cartTotal: boolean;
  };
  // Phase B1 — see backend theme-config.types.ts.
  salePriceColor?: string;
  salePriceStyle?: "color" | "strikethrough-only";
  // The product's "compare at" price, crossed out on its card. Unset ⇒ not shown, as before it existed.
  showCompareAt?: boolean;
}

export interface ProductCardSettings {
  quickAdd: boolean;
  mobileQuickAdd: boolean;
  quickAddBackground: string;
  quickAddText: string;
  showCarousel: boolean;
  productNameFontSize: number;
  productNameFontWeight: "regular" | "medium" | "bold";
  productNameColor: string;
  showProductDescriptions: boolean;
  // Optional (older published themes lack it) — gates the whole storefront
  // wishlist feature. Toggled from ProductCardsSettings.tsx. Mirrored in
  // backend theme-config.types.ts + storefront theme-config-types.ts.
  showWishlist?: boolean;
  // Phase B1 — all optional. Unset ⇒ minimal / aspect-square / left /
  // comfortable.
  cardStyle?: CardStyle;
  imageAspect?: ImageAspect;
  textAlign?: "left" | "center";
  density?: "comfortable" | "compact";
  // §8.13.C item 4 — a one-shot animation on the wishlist heart when toggled
  // ON. Absent/"none" ⇒ today's plain colour swap. `sweep` reserved, unbuilt.
  wishlistAnimation?: "none" | "pop" | "burst" | "sweep";
}

export interface CollectionPageSettings {
  textAboveProducts: string;
  textBelowProducts: string;
  fontFamily: string;
  fontSize: number;
  textColor: string;
  loadMoreStyle: "infinite" | "pagination";
  // Bug 6 fix: merchant-only "products per row" default, replacing what
  // used to be a customer-facing column selector on the live storefront.
  columns: 2 | 3 | 4 | 5 | 6;
  // Undefined = automatic (desktopColumns <= 2 ? 1 : 2).
  mobileColumns?: 1 | 2;
  // #13 — OPTIONAL, absent ⇒ false ⇒ no line. Per-card "Earliest Delivery:
  // Today / Tomorrow" from shop.sameDayCutoffTime.
  showDeliveryEstimate?: boolean;
  // Banner height in px (120 to 900); absent = the long-standing 220px.
  bannerHeight?: number;
  bannerMobileHeight?: number;
  // Used when the collection has no banner image: no banner area, a plain title block.
  noBannerTitleAlign?: "start" | "center" | "end";
  noBannerTitleSpacingTop?: number;
  noBannerTitleSpacingBottom?: number;
}

// Governs the PDP's stock/delivery/pickup status line — see backend
// theme-config.types.ts's matching interface for the full reasoning.
export interface ProductPageSettings {
  // Option values as colour circles or photos. OPTIONAL, absent => plain buttons.
  optionStyle?: "text" | "swatch";
  showStockIndicator: boolean;
  showDeliveryIndicator: boolean;
  showPickupIndicator: boolean;
  // #13 — OPTIONAL, absent ⇒ false ⇒ no line (PDP counterpart of
  // collectionPage.showDeliveryEstimate).
  showEarliestDelivery?: boolean;
  showBnplWidget: boolean;
  inStockColor: string;
  lowStockColor: string;
  outOfStockColor: string;
  fulfillmentTextColor: string;
  // Absent: the shop"s older Layout setting decides.
  layout?: "gallery_left" | "gallery_top";
}

export interface SearchSettings {
  emptyStateCollectionId?: number;
  productCornerRadius: number;
  cardCornerRadius: number;
  titleCase: TextCase;
}

export interface SwatchSettings {
  variantImages: boolean;
  width: number;
  height: number;
  cornerRadius: number;
  borders: "none" | "solid";
  borderThickness: number;
  borderOpacity: number;
}

export interface VariantPickerSettings {
  borderThickness: number;
  cornerRadius: number;
  width: "fit" | "fill";
}

export interface CustomCssSettings {
  css: string;
}

// Phase 6 (TBE7) — persistent overlay elements. Mirrors backend
// theme-config.types.ts. Nested under globalSettings (no top-level
// allow-list change); OPTIONAL — older published themes lack the key.
export type FloatingPosition = "bottom_right" | "bottom_left";
export interface FloatingCustomButton {
  id: string;
  label: string;
  url: string;
  iconUrl?: string;
  position?: FloatingPosition;
}
export interface FloatingElementsSettings {
  whatsapp: { enabled: boolean; position?: FloatingPosition };
  customButtons: FloatingCustomButton[];
  // C1/C2 batch — closes out floatingElements.backToTop from Phase F.
  backToTop?: { enabled?: boolean };
}

export interface GlobalThemeSettings {
  logo: LogoSettings;
  colorSchemes: ColorScheme[];
  typography: TypographySettings;
  pageLayout: PageLayoutSettings;
  radius?: RadiusSettings;
  density?: DensitySettings;
  animations: AnimationSettings;
  motion?: MotionSettings;
  badges: BadgeSettings;
  buttons: ButtonSettings;
  cart: CartSettings;
  drawers: DrawerSettings;
  icons: IconSettings;
  inputFields: InputFieldSettings;
  popovers: PopoverSettings;
  prices: PriceSettings;
  productCards: ProductCardSettings;
  search: SearchSettings;
  swatches: SwatchSettings;
  variantPickers: VariantPickerSettings;
  customCss: CustomCssSettings;
  collectionPage: CollectionPageSettings;
  productPage: ProductPageSettings;
  floatingElements?: FloatingElementsSettings;
}

export interface ThemeConfig {
  globalSettings: GlobalThemeSettings;
  header: HeaderFooterConfig;
  footer: HeaderFooterConfig;
  sections: ThemeSection[];
}

// Mirrors backend/src/themes/constants.ts's BlockContainer/BLOCK_TYPES/
// BLOCK_TYPE_LABELS/CHILD_BLOCK_TYPES/MAX_BLOCK_DEPTH by hand — the "+ Add
// block" modal and the tree's depth guard both read these.
export type BlockContainer = ThemeSectionType | "header" | "footer";

export const BLOCK_TYPE_LABELS: Record<string, string> = {
  logo: "Logo",
  nav_menu: "Menu",
  search_icon: "Search",
  cart_icon: "Cart",
  account_icon: "Account",
  header_text: "Header Text",
  contact_bar_item: "Contact item",
  social_row: "Social links",
  language_switcher: "Language",
  trust_item: "Trust item",
  rating_badge: "Rating badge",
  footer_column: "Column",
  footer_social: "Social Links",
  footer_copyright: "Copyright",
  announcement: "Announcement",
  heading: "Heading",
  subheading: "Subheading",
  cta: "CTA Button",
  collection_header: "Header",
  collection_title: "Collection title",
  view_all_button: "View all button",
  product_card: "Product card",
  product_media: "Media",
  product_title: "Product title",
  product_price: "Price",
  // §8.13.C item 18 — optional card metadata sub-blocks.
  product_vendor: "Vendor",
  product_stock: "Stock status",
  testimonial: "Testimonial",
  text: "Text",
  image: "Image",
  email_form: "Email form",
};

export const BLOCK_TYPES: Record<BlockContainer, string[]> = {
  header: [
    "logo",
    "nav_menu",
    "search_icon",
    "cart_icon",
    "account_icon",
    "header_text",
    "image",
    "contact_bar_item",
    "social_row",
    "language_switcher",
  ],
  footer: ["footer_column", "footer_social", "footer_copyright", "image"],
  announcement_bar: ["announcement"],
  hero: ["heading", "subheading", "cta", "image"],
  featured_collections: ["collection_header", "product_card"],
  product_grid: ["product_card"],
  // Manual `testimonial` blocks are no longer addable: the section shows real,
  // merchant-approved reviews. Old blocks in saved themes are tolerated, ignored
  // at render and never deleted.
  testimonials: ["heading"],
  rich_text: ["text", "image"],
  image_text: ["image", "text"],
  newsletter: ["heading", "text", "email_form"],
  brands: [],
  product_tabs: [],
  trust_bar: ["heading", "trust_item", "rating_badge"],
};

export const CHILD_BLOCK_TYPES: Record<string, string[]> = {
  collection_header: ["collection_title", "view_all_button"],
  product_card: ["product_media", "product_title", "product_price", "product_vendor", "product_stock"],
};

export const MAX_BLOCK_DEPTH = 4;

// parentType null looks up the container's own top-level catalog
// (BLOCK_TYPES); a real block type looks up what can nest inside it
// (CHILD_BLOCK_TYPES) — a type absent from CHILD_BLOCK_TYPES is a leaf.
export function allowedBlockTypesFor(container: BlockContainer, parentType: string | null): string[] {
  if (parentType) return CHILD_BLOCK_TYPES[parentType] ?? [];
  return BLOCK_TYPES[container] ?? [];
}

// GET /themes list item — deliberately lighter than the full Theme shape
// below (no config body), matching every other list-vs-detail split in this
// codebase.
export interface ThemeListItem {
  id: number;
  name: string;
  isPublished: boolean;
  publishedAt: string | null;
  updatedAt: string;
  // Live, but the draft has moved on since. MySQL sends 0 / 1.
  hasUnpublishedChanges?: boolean | number;
}

export interface Theme extends ThemeListItem {
  config: ThemeConfig;
  publishedConfig: ThemeConfig | null;
  // Goes up by one with every save; sent back so two windows cannot overwrite each other.
  revision: number;
}

/** One time this theme was published. */
export interface ThemeVersionItem {
  id: number;
  publishedAt: string;
  publishedByName: string | null;
}

// Phase G0 — mirrors backend/src/themes/templates.ts's TemplateMeta. Preview
// metadata only for the library picker; the full ThemeConfig never leaves the
// server except as a created row.
export interface ThemeTemplateMeta {
  key: string;
  name: string;
  blurb: string;
  previewColors: { bg: string; text: string; button: string };
}

// Mirrors backend/src/theme/constants.ts's HOMEPAGE_LAYOUTS by hand. 'custom'
// exists in the type (forward-compatible with a future full drag-and-drop
// builder slotting in as a fourth option) but is deliberately absent from
// SELECTABLE_HOMEPAGE_LAYOUTS/HOMEPAGE_LAYOUT_OPTIONS below — nothing in the
// admin UI can pick it yet, matching the backend DTO's validator.
export const HOMEPAGE_LAYOUTS = ["classic", "slideshow", "featured_grid", "grid_first", "custom"] as const;
export type HomepageLayout = (typeof HOMEPAGE_LAYOUTS)[number];

// Phase C — mirrors backend/src/theme/constants.ts's HOME_TAB_MODES.
export const HOME_TAB_MODES = ["templates", "collections"] as const;
export type HomeTabMode = (typeof HOME_TAB_MODES)[number];
export const HOME_TAB_MODE_OPTIONS: { value: HomeTabMode; label: string }[] = [
  { value: "templates", label: "Templates" },
  { value: "collections", label: "Collections grid" },
];

export interface HomepageLayoutOption {
  key: Exclude<HomepageLayout, "custom">;
  label: string;
  description: string;
}

export const HOMEPAGE_LAYOUT_OPTIONS: HomepageLayoutOption[] = [
  {
    key: "classic",
    label: "Classic",
    description: "A single hero banner above your product grid, simple and familiar.",
  },
  {
    key: "slideshow",
    label: "Slideshow",
    description: "A rotating hero that cycles through your banner and top products.",
  },
  {
    key: "featured_grid",
    label: "Featured Grid",
    description: "Collection tiles up front, so shoppers can jump straight to what they want.",
  },
  {
    key: "grid_first",
    label: "Grid First",
    description: "Skip the hero; products start right below the header.",
  },
];

// Theme Customizer v2 — mirrors backend/src/theme/constants.ts by hand (same
// tradeoff as HOMEPAGE_LAYOUTS above). Each *_OPTIONS array feeds the preset
// picker cards on the Layout tab; see app/theme/edit/advanced/page.tsx.
export const TOP_BAR_LAYOUTS = ["logo_left", "logo_center", "minimal"] as const;
export type TopBarLayout = (typeof TOP_BAR_LAYOUTS)[number];
export const TOP_BAR_LAYOUT_OPTIONS: { key: TopBarLayout; label: string; description: string }[] = [
  { key: "logo_left", label: "Logo left", description: "Logo on the left, icons on the right, the current default." },
  { key: "logo_center", label: "Logo centered", description: "Logo centered, icons split to either side." },
  { key: "minimal", label: "Minimal", description: "Logo and cart only, everything else tucked into a menu." },
];

export const ICON_STYLES = ["outline", "solid"] as const;
export type IconStyle = (typeof ICON_STYLES)[number];
export const ICON_STYLE_OPTIONS: { key: IconStyle; label: string; description: string }[] = [
  { key: "outline", label: "Outline", description: "Light, stroke-based icons, the current default." },
  { key: "solid", label: "Solid", description: "Bolder, filled icons." },
];

export const BUTTON_RADII = ["sharp", "rounded", "pill"] as const;
export type ButtonRadius = (typeof BUTTON_RADII)[number];
export const BUTTON_RADIUS_OPTIONS: { key: ButtonRadius; label: string }[] = [
  { key: "sharp", label: "Sharp" },
  { key: "rounded", label: "Rounded" },
  { key: "pill", label: "Pill" },
];

export const BUTTON_FILLS = ["solid", "outline"] as const;
export type ButtonFill = (typeof BUTTON_FILLS)[number];
export const BUTTON_FILL_OPTIONS: { key: ButtonFill; label: string }[] = [
  { key: "solid", label: "Solid" },
  { key: "outline", label: "Outline" },
];

export const PDP_LAYOUTS = ["gallery_left", "gallery_top"] as const;
export type PdpLayout = (typeof PDP_LAYOUTS)[number];
export const PDP_LAYOUT_OPTIONS: { key: PdpLayout; label: string; description: string }[] = [
  { key: "gallery_left", label: "Gallery left", description: "Images on the left, details on the right, the current default." },
  { key: "gallery_top", label: "Gallery top", description: "Full-width image gallery, details below." },
];

export const CART_LAYOUTS = ["full_page", "drawer"] as const;
export type CartLayout = (typeof CART_LAYOUTS)[number];
export const CART_LAYOUT_OPTIONS: { key: CartLayout; label: string; description: string }[] = [
  { key: "full_page", label: "Full page", description: "The cart icon opens a dedicated page, the current default." },
  { key: "drawer", label: "Slide-out drawer", description: "The cart icon opens a panel over the current page instead." },
];

// OBSOLETE: the storefront checkout is one page with two columns and there is no
// setting for it any more. The stored column is still read (and kept as it is) so an
// older theme row stays valid; nothing renders or edits it.
export const CHECKOUT_LAYOUTS = ["single_page", "step_by_step"] as const;
export type CheckoutLayout = (typeof CHECKOUT_LAYOUTS)[number];
export const FOOTER_LAYOUTS = ["columns", "centered"] as const;
export type FooterLayout = (typeof FOOTER_LAYOUTS)[number];
export const FOOTER_LAYOUT_OPTIONS: { key: FooterLayout; label: string; description: string }[] = [
  { key: "columns", label: "Columns", description: "Brand, links, and contact side by side, the current default." },
  { key: "centered", label: "Centered", description: "A single simplified column, centered, a lighter alternative." },
];

// Shared by both headerDensity and footerDensity — same three sizes, two
// independent columns (see schema.prisma's comment on themesettings).
export const DENSITY_OPTIONS = ["compact", "regular", "spacious"] as const;
export type Density = (typeof DENSITY_OPTIONS)[number];
export const HEADER_DENSITY_OPTIONS: { key: Density; label: string; description: string }[] = [
  { key: "compact", label: "Compact", description: "A slimmer header, less vertical padding." },
  { key: "regular", label: "Regular", description: "The current default." },
  { key: "spacious", label: "Spacious", description: "A taller header, more breathing room." },
];
export const FOOTER_DENSITY_OPTIONS: { key: Density; label: string; description: string }[] = [
  { key: "compact", label: "Compact", description: "A slimmer footer, less vertical padding." },
  { key: "regular", label: "Regular", description: "The current default." },
  { key: "spacious", label: "Spacious", description: "A taller footer, more breathing room." },
];

// Mirrors backend/src/theme/constants.ts's THEME_COLOR_GROUPS/THEME_COLOR_FIELDS
// by hand (no shared package between admin/backend/storefront — same
// tradeoff as FONT_CHOICES/color-contrast.ts elsewhere in this codebase).
// `wired` drives the "not yet visible on your storefront" hint shown next to
// unwired fields on the Appearance Color tab — see app/theme/appearance-color/page.tsx.
export const THEME_COLOR_GROUPS = [
  { key: "ui_button_colors", label: "UI/Button Colors" },
  { key: "background_header_colors", label: "Background/Header Colors" },
  { key: "product_collection_colors", label: "Product/Collection Colors" },
] as const;
export type ThemeColorGroupKey = (typeof THEME_COLOR_GROUPS)[number]["key"];

export interface ThemeColorFieldDef {
  key: string;
  label: string;
  group: ThemeColorGroupKey;
  wired: boolean;
}

// Sensible fallbacks (Requital teal-derived / matches the storefront's
// current unstyled appearance) so an unset color never renders as broken —
// same rule as brandColor/secondaryColor. Only used to pre-fill the color
// picker's displayed value here in admin; the storefront applies its own
// identical copy of these defaults (see storefront/lib/theme-colors.ts).
export const THEME_COLOR_DEFAULTS: Record<string, string> = {
  // Storefront now defaults this to the CSS keyword `currentColor` (hover
  // tint derived from the element's own text color, not a fixed hue — see
  // storefront/lib/theme-colors.ts). A <input type="color"> can't display
  // `currentColor`, so this hex stays only as the picker's starting swatch;
  // it takes effect on the storefront only if the merchant actually saves it.
  mouseOverColor: "#057a7a",
  mouseSelectionColor: "#b2e0e0",
  buttonColor: "#069494",
  addToCartTextColor: "#ffffff",
  addToCartButtonColor: "#069494",
  strokeColor: "#e4e4e7",
  homepageInfoBackgroundColor: "#ffffff",
  pageBackgroundColor: "#ffffff",
  headerBackgroundColor: "#ffffff",
  headerTextColor: "#171717",
  footerBackgroundColor: "#18181b",
  footerTextColor: "#f4f4f5",
  featuredBackgroundColor: "#f4f4f5",
  productNameColor: "#171717",
  priceMainColor: "#71717a",
  priceSecondaryColor: "#a1a1aa",
  collectionSliderArrowColor: "#069494",
  collectionSliderArrowActiveColor: "#057a7a",
  featuredProductTextColor: "#171717",
  brandBackgroundColor: "#f4f4f5",
  homeSliderBackgroundColor: "#f4f4f5",
  homeSliderColor: "#171717",
};

export const THEME_COLOR_FIELDS: ThemeColorFieldDef[] = [
  { key: "mouseOverColor", label: "Mouse Over Color", group: "ui_button_colors", wired: true },
  { key: "mouseSelectionColor", label: "Mouse Selection Color", group: "ui_button_colors", wired: true },
  { key: "buttonColor", label: "Button Color", group: "ui_button_colors", wired: true },
  { key: "addToCartTextColor", label: "Add to Cart Text", group: "ui_button_colors", wired: true },
  { key: "addToCartButtonColor", label: "Add to Cart Button Color", group: "ui_button_colors", wired: true },
  { key: "strokeColor", label: "Stroke Color", group: "ui_button_colors", wired: true },
  { key: "homepageInfoBackgroundColor", label: "Homepage Info Background Color", group: "background_header_colors", wired: true },
  { key: "pageBackgroundColor", label: "Page Background Color", group: "background_header_colors", wired: true },
  { key: "headerBackgroundColor", label: "Header Background Color", group: "background_header_colors", wired: true },
  { key: "headerTextColor", label: "Header Text Color", group: "background_header_colors", wired: true },
  { key: "footerBackgroundColor", label: "Footer Background Color", group: "background_header_colors", wired: true },
  { key: "footerTextColor", label: "Footer Text Color", group: "background_header_colors", wired: true },
  { key: "featuredBackgroundColor", label: "Featured Background Color", group: "background_header_colors", wired: true },
  { key: "productNameColor", label: "Product Name Color", group: "product_collection_colors", wired: true },
  { key: "priceMainColor", label: "Price Main Color", group: "product_collection_colors", wired: true },
  { key: "priceSecondaryColor", label: "Price Secondary Color", group: "product_collection_colors", wired: true },
  { key: "collectionSliderArrowColor", label: "Collection Slider Arrow Color (mobile view)", group: "product_collection_colors", wired: true },
  { key: "collectionSliderArrowActiveColor", label: "Collection Slider Arrow Active Color (mobile view)", group: "product_collection_colors", wired: true },
  { key: "featuredProductTextColor", label: "Featured Product Text Color", group: "product_collection_colors", wired: true },
  { key: "brandBackgroundColor", label: "Brand Background Color", group: "product_collection_colors", wired: true },
  { key: "homeSliderBackgroundColor", label: "Home Slider Background Color", group: "product_collection_colors", wired: true },
  { key: "homeSliderColor", label: "Home Slider Color", group: "product_collection_colors", wired: true },
];

export interface SeoSettings {
  shopId: number;
  metaTitle: string | null;
  metaDescription: string | null;
  // Falls back to Theme's banner/logo on the storefront when unset — see
  // backend PublicService.getShop.
  ogImage: string | null;
  keywords: string | null;
  /** AI services are asked to stay out of the shop. */
  aiReadersBlocked: boolean;
}

export interface DeliveryZone {
  id: number;
  outletId: number;
  name: string;
  fee: string;
  minOrderAmount: string;
  isActive: boolean;
  lat: string | null;
  lng: string | null;
  radiusKm: string | null;
  createdAt: string;
  // The regions this zone covers, and when a merchant last confirmed them.
  // NULL until reviewed; a shop matches zones by region only once every active
  // zone has been confirmed.
  regions?: Region[];
  mappingConfirmedAt?: string | null;
}

export interface ZoneMappingProposalItem {
  zoneId: number;
  name: string;
  isActive: boolean;
  confirmed: boolean;
  hasPlacedCircle: boolean;
  currentRegions: Region[];
  // What the zone does today under the old name rule, in a sentence.
  current: string;
  proposal: {
    regionIds: number[];
    reason: "exact-name" | "token-split" | "contains-name" | "none";
    // True only when the zone's name IS a region name (or a list of them).
    confident: boolean;
    explanation: string;
  };
}

export interface ZoneMappingProposal {
  mode: "legacy" | "regions";
  unconfirmedActiveZones: number;
  zones: ZoneMappingProposalItem[];
}

export const SOCIAL_PLATFORMS = [
  "instagram",
  "facebook",
  "tiktok",
  "telegram",
  "snapchat",
  "x",
  "threads",
  "youtube",
  // Added so Bio Links' SOCIAL_ICON option for Pinterest has somewhere to
  // actually be configured — mirrors backend/src/shop/constants.ts
  // SOCIAL_PLATFORM_DOMAINS, which already includes it.
  "pinterest",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

interface PeriodMetric {
  current: number;
  previous: number;
  changePct: number | null;
}

// Sales in a currency that is not the shop's own. Shown beside the total, never added in.
export interface OtherCurrency {
  currency: string;
  revenue: number;
  orders: number;
}

export interface DashboardSummary {
  period: { from: string; to: string };
  otherCurrencies?: OtherCurrency[];
  revenue: PeriodMetric;
  avgBasketValue: PeriodMetric;
  totalOrders: number;
  customerGrowth: PeriodMetric;
  // Average of answered post-purchase surveys of orders placed in the period
  // (one decimal), or null with count 0 when there are none.
  experienceRating: { average: number | null; count: number };
  ordersByStage: {
    placed: number;
    accepted: number;
    preparing: number;
    shipped: number;
    delivered: number;
  };
  // One entry when a specific outlet is in view (100%); the full per-branch
  // breakdown when an admin is viewing all outlets aggregated.
  outlets: { outletId: number; name: string; orderCount: number; percentage: number }[];
  channels: { channel: string; count: number; percentage: number }[];
}

export interface DailyRevenuePoint {
  date: string;
  revenue: number;
}

export interface TopProduct {
  productId: number;
  name: string;
  thumbnail: string | null;
  revenue: number;
  unitsSold: number;
}

// Mirrors backend/src/payments/provider-credentials.ts by hand (no shared
// package between admin and backend — same tradeoff as every other mirrored
// constant in this codebase, e.g. theme/constants.ts). Cash on Delivery
// ('cod') isn't in this list — it has no credentials and isn't part of
// PaymentProviderRegistry, just a visibility toggle on existing shop
// booleans — but it IS one of the rows PaymentSettingsResponse returns.
export const PAYMENT_GATEWAY_PROVIDERS = ["nomod", "stripe", "paypal", "tabby", "tamara"] as const;
export type PaymentGatewayProvider = (typeof PAYMENT_GATEWAY_PROVIDERS)[number];

// "Card processing" — mutually exclusive, pick one (radio, not independent
// toggles) — enforced server-side in PaymentSettingsService; this list only
// drives which UI section a provider's card renders in.
export const CARD_PROCESSOR_PROVIDERS: PaymentGatewayProvider[] = ["nomod", "stripe"];

// Providers with real backend stub plumbing (PaymentProviderRegistry entry,
// platform-level env fallback credentials) but no real checkout-session API
// call implemented yet — createCheckoutSession unconditionally throws. Never
// let a merchant select one without knowing that, since it means every real
// checkout fails at runtime with zero warning in settings. Rendered
// disabled/"Coming soon" in the Payment Providers card-processor list
// (admin/app/integrations/payments/page.tsx) rather than hidden
// entirely, so a merchant can see it's planned. Loosely typed (not
// PaymentGatewayProvider[]) since a display-only entry like "telr"/"paytabs"
// isn't a real, submittable card-processor option and shouldn't need
// PROVIDER_CREDENTIAL_FIELDS/PAYMENT_PROVIDER_LABELS entries just to render
// a disabled row.
// telr/paytabs added 2026-08-22 — two of the most common UAE payment
// gateways, with real backend stub providers and platform-level env
// fallback credentials already in place, but previously
// completely invisible in this admin UI (not even a "coming soon" row) —
// a real competitive gap for a UAE-market product. Deliberately NOT added
// to PAYMENT_GATEWAY_PROVIDERS/CARD_PROCESSOR_PROVIDERS/
// PROVIDER_CREDENTIAL_FIELDS — they're display-only, never a real
// selectable/submittable option, so nothing that maps over those needs new
// entries for them.
export const COMING_SOON_PAYMENT_PROVIDERS: string[] = ["telr", "paytabs"];

export interface CredentialFieldDef {
  key: string;
  label: string;
  // false = a plain setting shown back as typed (Nomod's base URL, partial refunds);
  // absent = a write-only secret.
  secret?: boolean;
  optional?: boolean;
}

export const PROVIDER_CREDENTIAL_FIELDS: Record<PaymentGatewayProvider, CredentialFieldDef[]> = {
  nomod: [
    { key: "apiKey", label: "API Key" },
    { key: "webhookSecret", label: "Webhook Signing Secret (whsec_...)" },
    { key: "baseUrl", label: "API base URL (leave blank for https://api.nomod.com)", secret: false, optional: true },
    { key: "allowPartialRefunds", label: "Allow partial refunds through Nomod", secret: false, optional: true },
  ],
  stripe: [
    { key: "secretKey", label: "Secret Key" },
    { key: "webhookSecret", label: "Webhook Secret" },
  ],
  paypal: [
    { key: "clientId", label: "Client ID" },
    { key: "clientSecret", label: "Client Secret" },
    { key: "webhookId", label: "Webhook ID" },
  ],
  tabby: [
    // Public values (Tabby's own docs: the banner "only needs your Public Key
    // and merchant code"), so shown as typed. They drive the "pay in 4" banner
    // (backend PaymentSettingsService.resolveTabbyPromo).
    { key: "publicKey", label: "Public Key", secret: false },
    { key: "secretKey", label: "Secret Key" },
    { key: "webhookSecret", label: "Webhook Secret" },
    { key: "merchantCode", label: "Merchant Code", secret: false },
    // "true" | "false"; absent = on.
    { key: "promoOnProduct", label: "Show Tabby banner on product pages", secret: false },
    { key: "promoOnCart", label: "Show Tabby banner on the cart page", secret: false },
  ],
  tamara: [
    // Not used by the real checkout integration (that only needs apiToken,
    // server-side) — feeds the PDP's Tamara installment-promo widget only.
    { key: "publicKey", label: "Public Key" },
    { key: "apiUrl", label: "API URL" },
    { key: "apiToken", label: "API Token" },
    { key: "notificationToken", label: "Notification Token" },
  ],
};

export const PAYMENT_PROVIDER_LABELS: Record<string, string> = {
  nomod: "Nomod",
  stripe: "Stripe",
  paypal: "PayPal",
  tabby: "Tabby",
  tamara: "Tamara",
  cod: "Cash on Delivery",
  telr: "Telr",
  paytabs: "PayTabs",
};

// Response shape for both GET /payment-settings and PATCH /payment-settings/:provider.
export interface PaymentProviderSettings {
  provider: string;
  enabled: boolean;
  isCardProcessor: boolean;
  hasCredentials: boolean;
  // Masked, e.g. { secretKey: "••••1234" } — never the real value. See
  // PaymentSettingsService.maskCredentials on the backend.
  maskedCredentials: Record<string, string> | null;
  // false when the platform has not granted the provider to this shop (Nomod).
  available?: boolean;
  // Plain (non-secret) settings as saved, never a secret.
  publicValues?: Record<string, string>;
  // Nomod: the shop's own webhook path; the admin prefixes the API origin.
  webhookPath?: string | null;
  // Nomod and Stripe: 'rejected' while the provider refuses the saved keys (card
  // payments are paused), with when that was first seen. Null = unknown or fine.
  credentialStatus?: "rejected" | null;
  credentialStatusAt?: string | null;
  // Only on the answer to a save that changed this provider's keys: the automatic
  // Test connection run right after.
  connectionTest?: { ok: boolean; rejected: boolean; message: string };
}

export interface NomodPendingCheckout {
  id: number;
  orderId: number;
  shopOrderNumber: number;
  status: string;
  reviewReason: string | null;
  disputed: boolean;
  amount: string;
  currency: string;
  createdAt: string;
  lastCheckedAt: string | null;
}

// --- WhatsApp Cloud API credentials — mirrors backend/src/whatsapp/whatsapp-credential-fields.ts by hand. ---

export const WHATSAPP_CREDENTIAL_FIELDS: CredentialFieldDef[] = [
  { key: "phoneNumberId", label: "Phone Number ID" },
  { key: "accessToken", label: "Access Token" },
];

// Response shape for GET/PATCH /whatsapp-settings.
export interface WhatsAppSettings {
  hasCredentials: boolean;
  maskedCredentials: Record<string, string> | null;
  // Only on the answer to a save: the automatic Test connection.
  connectionTest?: WhatsAppConnectionTest;
}

// Meta's own message and trace id for a failed Graph API call. Never a token.
export interface MetaErrorDetails {
  metaMessage: string | null;
  fbtraceId: string | null;
  code: number | null;
  subcode: number | null;
  status: number;
}

// "Send order confirmation on WhatsApp": the switch, the templates and the exact
// template the merchant creates in WhatsApp Manager (with this shop's own URL).
export interface WhatsAppOrderConfirmationSettings {
  enabled: boolean;
  templateName: string | null;
  templateLanguage: string | null;
  templateNameAr: string | null;
  templateLanguageAr: string | null;
  defaults: { templateName: string; templateLanguage: string };
  shopLanguage: string | null;
  customerNotificationsOn: boolean;
  template: {
    category: string;
    header: string;
    body: string;
    buttonText: string;
    buttonUrl: string;
    buttonUrlExample: string;
  };
}

export type WhatsAppConnectionTest =
  | { ok: true; displayPhoneNumber: string | null; verifiedName: string | null }
  | { ok: false; reason: string; message: string; details: MetaErrorDetails | null };

// --- Slider delivery — mirrors backend/src/delivery-providers/. ---

export const SLIDER_VEHICLE_TYPES = ["bike", "car", "any"] as const;
export type SliderVehicleType = (typeof SLIDER_VEHICLE_TYPES)[number];

// Slider is a platform partnership, not bring-your-own-keys — Requital
// holds the one API key (env vars, never touched by this frontend); a shop
// only ever sees whether it's enabled and its own Slider account status.
// See backend SliderSettingsService's own doc comment for the corrected
// credential model (fixed 2026-08-26 from a wrong first version that stored
// a per-shop encrypted key).
export type SliderStatus = "connected" | "awaiting_setup" | "not_enabled";

export interface SliderSettings {
  enabled: boolean;
  accountId: string | null;
  status: SliderStatus;
}

// --- Webhook diagnostics — mirrors backend/src/webhook-log/. Read-only,
// no URL/token exposed here (those are platform-level, see docs/reference/delivery.md). ---
export interface WebhookEvent {
  id: number;
  shopId: number;
  source: string;
  eventType: string;
  // ignored / parked: a Slider report that was stale or after the end, or a
  // status Requital does not know (shown on the order, never guessed).
  result: "success" | "duplicate" | "rejected" | "failed" | "ignored" | "parked";
  createdAt: string;
}

export interface SliderQuoteVehicle {
  vehicleType: string;
  deliveryFee: number;
  isAvailable: boolean;
  unavailableReason: string | null;
}

export interface SliderQuote {
  distanceKm: number;
  durationMinutes: number;
  vehicles: SliderQuoteVehicle[];
}

// --- Affiliate (referral marketing) — mirrors backend/src/affiliate/constants.ts by hand. ---

export const AFFILIATE_STATUSES = ["active", "inactive", "blocked"] as const;
export type AffiliateStatus = (typeof AFFILIATE_STATUSES)[number];

export const AFFILIATE_CODE_STATUSES = ["approved", "pending", "blocked"] as const;
export type AffiliateCodeStatus = (typeof AFFILIATE_CODE_STATUSES)[number];

export const COMMISSION_TYPES = ["percentage", "fixed"] as const;
export type CommissionType = (typeof COMMISSION_TYPES)[number];

// Only ever moves out of 'pending' — see AffiliateService.syncOrderStatus.
export const AFFILIATE_ORDER_STATUSES = ["pending", "approved", "blocked"] as const;
export type AffiliateOrderStatus = (typeof AFFILIATE_ORDER_STATUSES)[number];

export interface AffiliateSummary {
  totalCode: number;
  totalAffiliate: number;
  activeAffiliate: number;
  pendingOrders: number;
  approvedOrderRevenue: number;
  currency: string;
  otherCurrencies?: OtherCurrency[];
  codeStatus: { approved: number; pending: number; blocked: number };
}

export interface AffiliateListItem {
  id: number;
  name: string;
  mobile: string;
  status: AffiliateStatus;
  createdAt: string;
  codesCount: number;
  ordersCount: number;
}

export interface AffiliateCodeListItem {
  id: number;
  code: string;
  affiliateId: number;
  affiliateName: string;
  promotionFor: string;
  url: string;
  status: AffiliateCodeStatus;
  commissionType: CommissionType;
  commissionValue: number;
  validFrom: string | null;
  validUntil: string | null;
  ordersCount: number;
  createdAt: string;
}

export interface AffiliateOrderListItem {
  id: number;
  orderId: number;
  // The per-shop number the merchant sees. Never show orderId.
  shopOrderNumber: number;
  // The order's own captured currency.
  currency: string;
  customerName: string;
  orderTotal: number;
  code: string;
  affiliateName: string;
  commissionAmount: number;
  status: AffiliateOrderStatus;
  createdAt: string;
}

export interface PaginatedAffiliates {
  data: AffiliateListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedAffiliateCodes {
  data: AffiliateCodeListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedAffiliateOrders {
  data: AffiliateOrderListItem[];
  page: number;
  pageSize: number;
  total: number;
}

// --- Bio Links — mirrors backend/src/bio-links/bio-link-constants.ts by hand. ---

export const BIO_LINK_TYPES = ["EXTERNAL_URL", "PRODUCT", "COLLECTION", "TEMPLATE", "SOCIAL_ICON"] as const;
export type BioLinkType = (typeof BIO_LINK_TYPES)[number];

export const BIO_LINK_TYPE_LABELS: Record<BioLinkType, string> = {
  EXTERNAL_URL: "External URL",
  PRODUCT: "Product",
  COLLECTION: "Collection",
  TEMPLATE: "Template",
  SOCIAL_ICON: "Social Icon",
};

// Deliberately a different set than SOCIAL_PLATFORMS (Online Presence) —
// see the backend constants file for why.
export const BIO_LINK_SOCIAL_PLATFORMS = [
  "instagram",
  "facebook",
  "x",
  "tiktok",
  "whatsapp",
  "youtube",
  "snapchat",
  "pinterest",
] as const;
export type BioLinkSocialPlatform = (typeof BIO_LINK_SOCIAL_PLATFORMS)[number];

export const BIO_LINK_SOCIAL_PLATFORM_LABELS: Record<BioLinkSocialPlatform, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X (Twitter)",
  tiktok: "TikTok",
  whatsapp: "WhatsApp",
  youtube: "YouTube",
  snapchat: "Snapchat",
  pinterest: "Pinterest",
};

export interface BioLink {
  id: number;
  type: BioLinkType;
  label: string;
  url: string | null;
  productId: number | null;
  productName: string | null;
  collectionId: number | null;
  collectionName: string | null;
  templateId: number | null;
  templateTitle: string | null;
  socialPlatform: BioLinkSocialPlatform | null;
  order: number;
  active: boolean;
  clickCount: number;
  createdAt: string;
}

// Raw overrides only — no fallback-to-Theme resolution here, same as the
// backend response (see BioLinksService.getPageConfig). The admin form just
// edits these fields directly; it doesn't need to know what they'd fall
// back to (that's a storefront-only concern).
export interface BioPageConfig {
  logoUrl: string | null;
  backgroundUrl: string | null;
  description: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
}

// --- Discounts / Promo Codes — mirrors backend/src/discounts/discount-constants.ts by hand. ---

export const DISCOUNT_TYPES = ["PERCENTAGE", "FIXED_AMOUNT", "FREE_SHIPPING"] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];
export const DISCOUNT_TYPE_LABELS: Record<DiscountType, string> = {
  PERCENTAGE: "Percentage",
  FIXED_AMOUNT: "Fixed amount",
  FREE_SHIPPING: "Free shipping",
};

export const DISCOUNT_APPLIES_TO = ["ALL_PRODUCTS", "SPECIFIC_PRODUCTS", "SPECIFIC_COLLECTIONS"] as const;
export type DiscountAppliesTo = (typeof DISCOUNT_APPLIES_TO)[number];
export const DISCOUNT_APPLIES_TO_LABELS: Record<DiscountAppliesTo, string> = {
  ALL_PRODUCTS: "All products",
  SPECIFIC_PRODUCTS: "Specific products",
  SPECIFIC_COLLECTIONS: "Specific collections",
};

// Whether the discount requires the customer to type a code, or applies
// automatically to every matching cart with no code entry.
export const DISCOUNT_KINDS = ["code", "auto"] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

export interface Discount {
  id: number;
  code: string | null;
  discountType: DiscountKind;
  type: DiscountType;
  value: string | null;
  minPurchaseAmount: string | null;
  appliesTo: DiscountAppliesTo;
  products: { id: number; name: string }[];
  collections: { id: number; name: string }[];
  usageLimit: number | null;
  usageLimitPerCustomer: number | null;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
  // false = never on top of another discount.
  combinable: boolean;
  timesUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscountInput {
  combinable?: boolean;
  code?: string;
  discountType?: DiscountKind;
  type: DiscountType;
  value?: number;
  minPurchaseAmount?: number;
  appliesTo?: DiscountAppliesTo;
  productIds?: number[];
  collectionIds?: number[];
  usageLimit?: number;
  usageLimitPerCustomer?: number;
  startsAt?: string;
  endsAt?: string;
  active?: boolean;
}

export interface ValidateDiscountResult {
  valid: boolean;
  reason?: string;
  message?: string;
  discountId?: number;
  code?: string;
  type?: DiscountType;
  discountAmount?: number;
  freeShipping?: boolean;
}

// --- Draft Orders (custom orders) — mirrors backend/src/draft-orders/ by hand. ---

// OPEN: being built. INVOICE_SENT: payment link sent (no order yet).
// AWAITING_PAYMENT: the customer pressed Pay; a pending card order exists.
// COMPLETED: converted (paid by link, COD, or marked paid). CANCELLED.
export const DRAFT_ORDER_STATUSES = ["OPEN", "INVOICE_SENT", "AWAITING_PAYMENT", "COMPLETED", "CANCELLED"] as const;
export type DraftOrderStatus = (typeof DRAFT_ORDER_STATUSES)[number];
export const DRAFT_ORDER_STATUS_LABELS: Record<DraftOrderStatus, string> = {
  OPEN: "Open",
  INVOICE_SENT: "Link sent",
  AWAITING_PAYMENT: "Awaiting payment",
  COMPLETED: "Converted",
  CANCELLED: "Cancelled",
};

// The list filters (backend DRAFT_ORDER_FILTERS).
export const DRAFT_ORDER_FILTERS = [
  { value: "", label: "All" },
  { value: "open", label: "Open" },
  { value: "link_sent", label: "Link sent" },
  { value: "converted", label: "Paid / converted" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export const MANUAL_PAYMENT_METHODS = ["cash", "bank_transfer", "card_terminal", "other"] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];
export const MANUAL_PAYMENT_METHOD_LABELS: Record<ManualPaymentMethod, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  card_terminal: "Card terminal",
  other: "Other",
};

export const ADMIN_ORDER_SOURCE_LABELS: Record<string, string> = {
  payment_link: "Payment link",
  cod: "Cash on delivery",
  marked_paid: "Marked paid",
};

// The backend's priced bill (DraftPricingService). Money is a decimal string;
// deliveryFee/taxAmount/total are null while delivery cannot be priced.
export interface DraftBill {
  currency: string;
  taxInclusive: boolean;
  lines: {
    productId: number;
    variantId: number | null;
    name: string;
    variantLabel: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    taxRate: number | null;
    custom: boolean;
    priceOverridden: boolean;
    priceReason: string | null;
  }[];
  subtotal: string;
  discount: { amount: string; source: "code" | "manual" | null; code: string | null; reason: string | null };
  deliveryFee: string | null;
  deliveryFeeSource: "zone" | "override" | "pickup" | null;
  deliveryZone: string | null;
  deliveryError: string | null;
  taxAmount: string | null;
  total: string | null;
  stockWarnings: { productId: number; variantId: number | null; name: string; requested: number; available: number }[];
}

export interface DraftOrderItem {
  id: number;
  // null for a custom item
  productId: number | null;
  productName: string;
  thumbnail: string | null;
  variantId: number | null;
  variantLabel: string | null;
  quantity: number;
  price: string;
  isCustom: boolean;
  taxable: boolean | null;
  priceOverrideReason: string | null;
}

export interface DraftOrder {
  id: number;
  status: DraftOrderStatus;
  outletId: number;
  outlet: { id: number; name: string };
  currency: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerAddress: string | null;
  regionId: number | null;
  region?: Region | null;
  area: string | null;
  orderType: "delivery" | "pickup";
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
  receiverMessage: string | null;
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  // Why this gift cannot be paid by whoever receives it; null when cash is fine.
  cashProblem?: string | null;
  discountCode: string | null;
  orderDiscountType: "percent" | "fixed" | null;
  orderDiscountValue: string | null;
  orderDiscountReason: string | null;
  deliveryFeeOverride: string | null;
  deliveryFeeOverrideReason: string | null;
  notes: string | null;
  customerNote: string | null;
  items: DraftOrderItem[];
  bill: DraftBill | null;
  billError: string | null;
  billLocked: boolean;
  subtotal: number;
  discountAmount: number;
  total: number | null;
  payLink: { url: string; sentAt: string | null; expiresAt: string | null; lockedAt: string | null } | null;
  cardAvailable: boolean;
  convertedOrderId: number | null;
  convertedOrder: {
    id: number;
    shopOrderNumber: number;
    status: string;
    paymentStatus: string;
    total: string;
    trackingToken: string;
  } | null;
  orders: {
    id: number;
    shopOrderNumber: number;
    status: string;
    paymentStatus: string;
    total: string;
    currency: string;
    adminSource: string | null;
    createdAt: string;
  }[];
  createdBy: { id: number; name: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DraftOrderListItem {
  id: number;
  status: DraftOrderStatus;
  customerName: string;
  customerPhone: string;
  outlet: { id: number; name: string };
  currency: string;
  itemCount: number;
  subtotal: number;
  discountAmount: number;
  total: number | null;
  hasPayLink: boolean;
  convertedOrderId: number | null;
  createdBy: { id: number; name: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedDraftOrders {
  data: DraftOrderListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface DraftOrderItemInput {
  productId?: number;
  variantId?: number;
  quantity: number;
  price?: number;
  priceReason?: string;
  customName?: string;
  taxable?: boolean;
}

export interface DraftOrderInput {
  outletId: number;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  customerAddress?: string;
  regionId?: number;
  area?: string;
  orderType?: "delivery" | "pickup";
  deliveryDate?: string;
  deliveryTimeSlot?: string;
  // null clears a receiver who was there before.
  receiverName?: string | null;
  receiverPhone?: string | null;
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
  receiverMessage?: string;
  discountCode?: string | null;
  orderDiscountType?: "percent" | "fixed" | null;
  orderDiscountValue?: number;
  orderDiscountReason?: string;
  deliveryFeeOverride?: number | null;
  deliveryFeeOverrideReason?: string;
  notes?: string;
  customerNote?: string;
  items?: DraftOrderItemInput[];
}

export const ADJUSTMENT_REASONS = ["received", "damaged", "recount", "other"] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReason, string> = {
  received: "Received shipment",
  damaged: "Damaged",
  recount: "Recount correction",
  other: "Other",
};

export type StockMovementType =
  | "ADJUSTMENT"
  | "TRANSFER"
  | "RETURN"
  | "IMPORT"
  | "RECEIVED"
  | "CONSUMED"
  | "PURCHASE_RECEIPT"
  | "PURCHASE_REVERSAL";

// Exactly one of productId/ingredientId is ever set on a given row — see
// backend/prisma/schema.prisma's comment on the stockmovement model.
export interface StockMovement {
  id: number;
  productId: number | null;
  productName: string | null;
  variantId: number | null;
  variantLabel: string | null;
  ingredientId: number | null;
  ingredientName: string | null;
  ingredientUnit: string | null;
  type: StockMovementType;
  reason: AdjustmentReason | null;
  delta: number;
  outletId: number;
  outletName: string;
  toOutletId: number | null;
  toOutletName: string | null;
  note: string | null;
  actorName: string;
  createdAt: string;
}

// Deliberately a much lighter shape than Product — no sku-for-sale/
// variants/SEO/publishing fields exist on this model at all (see backend
// schema.prisma's comment on `ingredient`). image/description/costPerUnit/
// supplier/collection bring it closer to Product's own level of detail
// without copying fields that genuinely don't apply (no price, no SEO).
export interface Ingredient {
  id: number;
  name: string;
  unit: string;
  trackInventory: boolean;
  image: string | null;
  description: string | null;
  costPerUnit: string | null;
  supplier: string | null;
  categoryId: number | null;
  categoryName: string | null;
  createdAt: string;
  // Only populated when the request specified an outletId (list/detail
  // fetch scoped to one outlet) — null otherwise, same convention as
  // Product's own per-outlet stock fields.
  stockQuantity: number | null;
  lowStockThreshold: number | null;
}

// Flat — no parent/tree, unlike Collection (see backend
// ingredientcategory's schema comment for why).
export interface IngredientCategory {
  id: number;
  name: string;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: number | null;
  // An order's own number, a product's name. Null when it is gone or has no name.
  entityName?: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  // null when a delivery-run driver acted (the name is then "driver <name>").
  actorId: number | null;
  actorName: string;
  createdAt: string;
}

export interface PaginatedAuditLog {
  data: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
}

// Phase 5 job queue — mirrors backend/src/jobs/jobs.service.ts's `job` shape
// (dead-letter rows only; this admin view never shows pending/processing
// jobs, just what's actually broken and needs a human).
export interface FailedJob {
  id: number;
  shopId: number;
  type: string;
  // Who a message was for and its subject. Never its text.
  payload: { to?: string | null; subject?: string };
  // False once its one-time link was removed: it has to be sent anew from where it came.
  retryable?: boolean;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedStockMovements {
  data: StockMovement[];
  total: number;
  page: number;
  pageSize: number;
}

// --- Templates — mirrors backend/src/templates/template-constants.ts by hand. ---

export const TEMPLATE_TYPES = ["MANUAL", "RULE_BASED", "COLLECTION_GROUP"] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export const TEMPLATE_TYPE_LABELS: Record<TemplateType, string> = {
  MANUAL: "Manual (pick products yourself)",
  RULE_BASED: "Rule-based (auto-updates)",
  COLLECTION_GROUP: "Collection group (storefront homepage section)",
};

// Every field ANDed together — see backend TemplatesService.resolveProductIds.
export interface TemplateRules {
  collectionId?: number;
  tagName?: string;
  minPrice?: number;
  maxPrice?: number;
  createdWithinDays?: number;
}

export interface Template {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  image: string | null;
  type: TemplateType;
  rules: TemplateRules | null;
  isActive: boolean;
  displayOrder: number;
  productCount: number;
  createdAt: string;
  // Only present on the single-template detail fetch.
  productIds?: number[];
  // Only present on the single-template detail fetch, COLLECTION_GROUP only.
  collections?: { collectionId: number; sortOrder: number }[];
}

// --- Menu (Phase C) — the storefront top bar's merchant-configured nav. ---

export const MENU_ITEM_TYPES = ["LINK", "DROPDOWN", "MEGA"] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

export const MENU_COLUMN_LINK_TYPES = ["COLLECTION", "PRODUCT", "CUSTOM"] as const;
export type MenuColumnLinkType = (typeof MENU_COLUMN_LINK_TYPES)[number];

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

// Per-nav-item button styling — applies to every type (LINK/DROPDOWN/MEGA),
// it styles the top-level nav trigger itself, not the flyout content.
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
  displayOrder: number;
  style: MenuItemStyle | null;
  // LINK only.
  collectionId: number | null;
  collection: { id: number; name: string; slug: string } | null;
  // DROPDOWN only.
  collections: MenuItemCollectionRef[];
  // MEGA only.
  columns: MenuColumn[];
}

export interface AbandonedCart {
  id: number;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  items: { name: string; variantLabel: string | null; quantity: number }[];
  cartValue: string;
  currency: string;
  // They went to pay online and did not finish. `open` = the payment page may still be open.
  unpaid: { method: string | null; total: string; currency: string; at: string; open: boolean } | null;
  whatsappOpenedAt: string | null;
  capturedAt: string;
  recoveryEmailSentAt: string | null;
  recoveredOrderId: number | null;
  // The per-shop number the merchant sees. Never show recoveredOrderId.
  recoveredOrderNumber: number | null;
}

export type GiftCardStatus = "active" | "redeemed" | "expired" | "disabled";

export interface GiftCard {
  id: number;
  code: string;
  initialValue: string;
  remainingBalance: string;
  // The currency the card was issued in (giftcard.currency); NULL on legacy rows.
  currency?: string | null;
  status: GiftCardStatus;
  expiresAt: string | null;
  purchasedByCustomerId: number | null;
  purchasedByCustomer: { id: number; name: string } | null;
  purchaseOrderId: number | null;
  createdAt: string;
  updatedAt: string;
}

// Mirrors backend/src/policy-pages/policy-page-constants.ts by hand.
export const POLICY_PAGE_TYPES = ["TERMS", "PRIVACY", "REFUND", "PAYMENT", "SHIPPING"] as const;
export type PolicyPageType = (typeof POLICY_PAGE_TYPES)[number];

export const POLICY_PAGE_LABELS: Record<PolicyPageType, string> = {
  TERMS: "Terms & Conditions",
  PRIVACY: "Privacy Policy",
  REFUND: "Refund & Return Policy",
  PAYMENT: "Payment Policy",
  SHIPPING: "Shipping & Delivery Policy",
};

export type MarginDimension = "product" | "collection" | "channel" | "outlet" | "order";

export interface MarginSummary {
  revenue: number;
  cost: number;
  margin: number;
  // Null when nothing costed was sold in the range: 0% and "nothing to
  // measure" are different answers and must not look the same.
  marginPercent: number | null;
  linesCosted: number;
  otherCurrencies?: OtherCurrency[];
  // Order lines with no captured cost. Either the order predates the
  // unitCost migration (never recoverable) or the product has no cost set
  // (the merchant can fix it).
  linesWithoutCost: number;
}

export interface MarginRow {
  key: string | number | null;
  label: string;
  currency: string | null;
  revenue: number;
  cost: number;
  margin: number;
  marginPercent: number | null;
  linesWithoutCost: number;
}

export interface PrepTimeBucket {
  outletId: number;
  outletName: string;
  // 0 = Sunday, resolved in the shop's own timezone (not the browser's).
  dayOfWeek: number;
  orderCount: number;
  medianMinutes: number;
  averageMinutes: number;
  p90Minutes: number;
  // Null when no order in that bucket ever passed through "preparing".
  handsOnMedianMinutes: number | null;
}

export interface PrepTimeReport {
  configured: {
    deliveryPreparationTimeMinutes: number;
    pickupPreparationTimeMinutes: number;
  };
  timezone: string;
  // Orders matching the filters at all, vs. orders that had both a confirmed
  // and an out_for_delivery transition recorded. A wide gap is the signal
  // that the sample is not the whole business.
  ordersConsidered: number;
  ordersMeasured: number;
  buckets: PrepTimeBucket[];
}

export interface PolicyPage {
  // Null until the page is written.
  id?: number | null;
  type: PolicyPageType;
  content: string | null;
  // Search engine listing; null = the page name and its own text.
  metaTitle?: string | null;
  metaDescription?: string | null;
  updatedAt: string | null;
}

// ANL-9: the live "today" snapshot. Served from `order` directly, never the
// nightly rollup tables - today has no rollup row until tomorrow morning.
// GET /dashboard/home. A part is null when this person may not see it, or when the shop
// does not use it (ready: only with rider accounts).
export interface HomeAnswer {
  timezone: string;
  currency: string;
  // `count` leaves out `late`: marketplace orders whose time to accept has passed.
  toAccept: { count: number; oldestAt: string | null; acceptBy?: string | null; late?: number } | null;
  ready: { count: number; ridersOnline: number } | null;
  low: { count: number; first: { name: string; left: number } | null } | null;
  sales: {
    revenue: number;
    otherCurrencies?: OtherCurrency[];
    orders: number;
    average: number | null;
    delivered: number;
    byHour: number[];
    // Percent against the same hours of the same weekday last week; null = nothing to compare.
    change: number | null;
  } | null;
}

export interface TodaySnapshot {
  date: string;
  timezone: string;
  orders: number;
  cancelledOrders: number;
  revenue: number;
  otherCurrencies?: OtherCurrency[];
  ordersByStatus: Record<string, number>;
  slots: { slot: string; orders: number }[];
  unslotted: number;
}

// ANL-8 inventory analytics. Movement comes from the nightly rollups; stock is
// live, so the two halves are deliberately different ages - `rolledUpThrough`
// is how the page says so rather than implying the whole row is current.
export interface InventoryMovementRow {
  productId: number;
  name: string;
  unitsSold: number;
  stockOnHand: number | null;
  sellThroughPercent: number | null;
  daysOfCover: number | null;
  daysSinceLastSale: number | null;
  isDeadStock: boolean;
}

export interface InventoryMovementReport {
  windowDays: number;
  deadStockAfterDays: number;
  rolledUpThrough: string | null;
  rows: InventoryMovementRow[];
  deadStock: InventoryMovementRow[];
}

// A first-level administrative region of the shop's country (an emirate, a
// province, a governorate). Options come from GET /regions, never a hardcoded
// list: they differ per country.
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

// ---- Suppliers (INV-1) ----
// currency NULL means unknown, never AED. Money arrives as a trimmed string.
export const SUPPLIER_CURRENCIES = ["AED", "SAR", "KWD", "QAR", "BHD", "OMR", "USD"] as const;

export interface Supplier {
  id: number;
  name: string;
  status: "active" | "archived";
  paymentTerms: string | null;
  leadTimeDays: number | null;
  currency: string | null;
  minimumOrderAmount: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierListItem extends Supplier {
  itemCount: number;
  primaryContactName: string | null;
  primaryContactEmail: string | null;
  primaryContactPhone: string | null;
}

export interface SupplierContact {
  id: number;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
}

export interface SupplierItem {
  id: number;
  ingredientId: number;
  ingredientName: string;
  ingredientUnit: string;
  supplierSku: string | null;
  unitCost: string | null;
  currency: string | null;
  minOrderQty: number | null;
  leadTimeDays: number | null;
}

export interface SupplierDetail extends Supplier {
  contacts: SupplierContact[];
  items: SupplierItem[];
}

export interface SupplierInput {
  name?: string;
  status?: "active" | "archived";
  paymentTerms?: string | null;
  leadTimeDays?: number | null;
  currency?: string | null;
  minimumOrderAmount?: number | null;
  notes?: string | null;
}

export interface SupplierContactInput {
  name?: string;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  isPrimary?: boolean;
}

export interface SupplierItemInput {
  supplierSku?: string | null;
  unitCost?: number | null;
  currency?: string | null;
  minOrderQty?: number | null;
  leadTimeDays?: number | null;
}

export interface SupplierSuggestion {
  name: string;
  source: string;
  uses: number;
}

// ---- Purchase orders (INV-2) ----
// Money arrives as trimmed strings and always travels with its own currency; a
// PO is single-currency, so amounts on one PO are never mixed with another's.
export type PurchaseOrderStatus = "draft" | "sent" | "partially_received" | "received" | "cancelled";

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

export interface PurchaseOrderLine {
  id: number;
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
}

export interface PurchaseOrderReceipt {
  id: number;
  deliveryNoteRef: string | null;
  note: string | null;
  currency: string;
  total: string;
  receivedAt: string;
  lines: { id: number; poLineId: number; quantity: number; unitCost: string; lineTotal: string }[];
}

export interface PurchaseOrderListItem {
  id: number;
  poNumber: string;
  status: PurchaseOrderStatus;
  supplierId: number;
  supplierName: string;
  outletId: number;
  outletName: string;
  currency: string;
  total: string;
  expectedAt: string | null;
  unitsOrdered: number;
  unitsReceived: number;
  // Only with the fuller buying: an order above the shop's limit.
  approval?: "needed" | "approved" | "refused" | null;
  createdAt: string;
}

export interface PurchaseOrderDetail {
  id: number;
  poNumber: string;
  status: PurchaseOrderStatus;
  supplierId: number;
  outletId: number;
  currency: string;
  subtotal: string;
  total: string;
  expectedAt: string | null;
  notes: string | null;
  createdAt: string;
  sentAt: string | null;
  cancelledAt: string | null;
  receivedAt: string | null;
  supplier: { id: number; name: string; status: string; currency: string | null } | null;
  outlet: { id: number; name: string } | null;
  lines: PurchaseOrderLine[];
  receipts: PurchaseOrderReceipt[];
}

export interface PurchaseOrderLineInput {
  ingredientId?: number;
  productId?: number;
  variantId?: number;
  quantity: number;
  unitCost?: number;
  supplierSku?: string;
  description?: string;
}

export interface PurchaseOrderInput {
  supplierId: number;
  outletId?: number;
  currency?: string;
  expectedAt?: string;
  notes?: string;
  lines: PurchaseOrderLineInput[];
}

export interface ReceivePurchaseOrderInput {
  lines: { lineId: number; quantity: number; unitCost?: number }[];
  deliveryNoteRef?: string;
  note?: string;
  idempotencyKey?: string;
}

export interface ScanPurchaseOrderResult {
  line: {
    id: number;
    description: string;
    supplierSku: string | null;
    quantityOrdered: number;
    quantityReceived: number;
    unitCost: string;
    currency: string;
  };
  quantity: number;
  outstandingAfter: number;
}

// INV-5 (backend/src/purchase-orders/reorder.service.ts).
export interface ReorderPointInput {
  ingredientId: number;
  outletId: number;
  reorderPoint: number | null;
  reorderQuantity: number | null;
}

export interface ReorderLowStockRow {
  outletId: number;
  outletName: string;
  ingredientId: number;
  name: string;
  unit: string;
  stock: number;
  onOrder: number;
  position: number;
  covered: boolean;
  reorderPoint: number;
  reorderQuantity: number | null;
}

export interface ReorderSuggestionLine {
  ingredientId: number;
  name: string;
  unit: string;
  quantity: number;
  unitCost: string;
  lineTotal: number;
  priceComparable: boolean;
  alternatives: number;
  stock: number;
  onOrder: number;
  reorderPoint: number;
}

export interface ReorderSuggestionGroup {
  outletId: number;
  supplierId: number;
  supplierName: string;
  currency: string;
  subtotal: number;
  belowMinimumOrderAmount: boolean;
  lines: ReorderSuggestionLine[];
}

export type ReorderNoSupplierReason = "no_supplier" | "unpriced_supplier_item" | "no_reorder_quantity";

export interface ReorderSuggestions {
  groups: ReorderSuggestionGroup[];
  noSupplier: { outletId: number; ingredientId: number; name: string; reason: ReorderNoSupplierReason }[];
}

// ONB-4: URL redirect map + 404 report (backend/src/url-redirects).
export interface UrlRedirect {
  id: number;
  fromPath: string;
  toTarget: string;
  statusCode: 301 | 302;
  active: boolean;
  hitCount: number;
  lastHitAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Present on a create/update response when the target page was not found.
  warning?: string | null;
}
export interface UrlRedirectSettings {
  autoRedirectOldUrls: boolean;
}
export interface UrlRedirectInput {
  fromPath: string;
  toTarget: string;
  statusCode?: 301 | 302;
  active?: boolean;
}
export interface UrlRedirectList {
  data: UrlRedirect[];
  page: number;
  pageSize: number;
  total: number;
  limit: number;
}
export interface RedirectImportRow {
  rowNumber: number;
  from: string;
  to: string;
  status: number;
  action: "create" | "update" | "skip" | "invalid" | "loop";
  errors: string[];
  // The target page was not found: saved anyway, but worth checking.
  warnings: string[];
}
export interface RedirectImportReport {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  invalid: number;
  loops: number;
  warnings: number;
  errors: number;
  rows: RedirectImportRow[];
  truncated: boolean;
}
export interface NotFoundLogEntry {
  id: number;
  path: string;
  hitCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastReferrer: string | null;
  hasRedirect: boolean;
}
export interface NotFoundLogList {
  data: NotFoundLogEntry[];
  page: number;
  pageSize: number;
  total: number;
}

// ONB-1: Shopify product import report (backend/src/products/product-shopify-import.service.ts).
export interface ShopifyFieldChange {
  field: string;
  from: string | null;
  to: string | null;
}
export interface ShopifyProductReport {
  handle: string;
  rowNumber: number;
  name: string;
  action: "create" | "update" | "skip" | "error";
  reason: string | null;
  changes: ShopifyFieldChange[];
  variantChanges: (ShopifyFieldChange & { sku: string })[];
  variants: { total: number; toCreate: number; toUpdate: number; notMatched: number };
  images: { total: number; toAdd: number; urls: string[] };
  stockUpdates: number;
  warnings: string[];
  errors: string[];
}
export type ProductImportSource = "shopify" | "salla" | "zid";
export interface ShopifyImportReport {
  source: ProductImportSource;
  currency: string;
  currencyNote: string;
  outletId: number | null;
  collectionId: number | null;
  onExisting: "update" | "skip";
  totals: {
    products: number;
    create: number;
    update: number;
    skip: number;
    error: number;
    variants: number;
    images: number;
    stockUpdates: number;
  };
  products: ShopifyProductReport[];
  truncated: boolean;
  warnings: string[];
  unsupportedColumns: string[];
  imageCopy?: { requested: boolean; willQueue: number; overCap: number };
}
export interface ShopifyImportOptions {
  source?: ProductImportSource;
  copyImages?: boolean;
  collectionId?: number;
  outletId?: number;
  onExisting: "update" | "skip";
}


// ---- SHP-5 driver dispatch -------------------------------------------------

export interface Driver {
  id: number;
  outletId: number;
  name: string;
  phone: string;
  active: boolean;
  // Set when this driver logs in with their own account (edited on the Team page).
  userId?: number | null;
}

export type DeliveryRunStatus = "draft" | "dispatched" | "in_progress" | "completed" | "cancelled";
export type ProofRequirement = "photo_or_otp" | "photo" | "otp" | "none";

export const RUN_STATUS_LABELS: Record<DeliveryRunStatus, string> = {
  draft: "Draft",
  dispatched: "Dispatched",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const PROOF_REQUIREMENT_LABELS: Record<ProofRequirement, string> = {
  photo_or_otp: "Photo or customer code",
  photo: "Photo only",
  otp: "Customer code only",
  none: "No proof",
};

export interface DeliveryRunListItem {
  id: number;
  outletId: number;
  driverId: number;
  driverName: string;
  status: DeliveryRunStatus;
  runDate: string | null;
  notes: string | null;
  proofRequirement: ProofRequirement;
  createdAt: string;
  stopCount: number;
  deliveredCount: number;
  failedCount: number;
  discrepancyCount: number;
}

export interface RunCashTotal {
  currency: string;
  expected: string;
  collected: string;
  difference: string;
  pending: string;
  discrepancies: number;
}

// The driver's delivery photo as shown on an order. customerSees is what the
// buyer's own link does right now; hidden = staff hid it on this order.
export interface OrderDeliveryPhoto {
  runId: number;
  stopId: number;
  takenAt: string | null;
  driverName: string | null;
  stopStatus: "pending" | "delivered" | "failed";
  hidden: boolean;
  shopSends: boolean;
  customerSees: boolean;
}

export interface DeliveryRunStop {
  id: number;
  position: number;
  status: "pending" | "delivered" | "failed";
  failureReason: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  proofType: string | null;
  // The photo is private: opened via /delivery-runs/:id/stops/:stopId/proof-photo.
  hasProofPhoto: boolean;
  cod: boolean;
  codExpected: string | null;
  cashCollectedAmount: string | null;
  cashCurrency: string | null;
  cashDiscrepancy: boolean;
  order: {
    id: number;
    shopOrderNumber: number;
    customerName: string;
    customerPhone: string;
    // The receiver, when the order has one; contact* is who to call: the receiver,
    // else the customer.
    receiverName?: string | null;
    receiverPhone?: string | null;
    contactName?: string;
    contactPhone?: string;
    contactIsReceiver?: boolean;
    giftNote?: string | null;
    customerAddress: string;
    area: string | null;
    regionName: string | null;
    deliveryNotes: string | null;
    deliveryTimeSlot: string | null;
    status: string;
    paymentMethod: string | null;
    total: string;
    currency: string;
  };
}

export interface DeliveryRunDetail {
  id: number;
  outletId: number;
  status: DeliveryRunStatus;
  runDate: string | null;
  notes: string | null;
  proofRequirement: ProofRequirement;
  driver: { id: number; name: string; phone: string; active: boolean } | null;
  stops: DeliveryRunStop[];
  link: { expiresAt: string; lastUsedAt: string | null } | null;
  cash: RunCashTotal[];
  // Only on the dispatch response: the one time the secret URL is shown.
  issuedLink?: { url: string; expiresAt: string } | null;
}

export interface ReadyOrder {
  id: number;
  shopOrderNumber: number;
  customerName: string;
  customerAddress: string;
  area: string | null;
  regionName: string | null;
  deliveryTimeSlot: string | null;
  status: string;
  paymentMethod: string | null;
  total: string;
  currency: string;
}

// ONB-1: collections and customers import (preview/confirm, same stateless pair).
export interface CollectionImportRow {
  rowNumber: number;
  name: string;
  action: "create" | "update" | "skip" | "error";
  reason: string | null;
  changes: { field: string; from: string | null; to: string | null }[];
  warnings: string[];
  errors: string[];
  depth: number | null;
}
export interface CollectionImportReport {
  source: "collections";
  onExisting: "update" | "skip";
  totals: { rows: number; create: number; update: number; skip: number; error: number };
  rows: CollectionImportRow[];
  truncated: boolean;
  warnings: string[];
  unsupportedColumns: string[];
}
export interface CustomerImportRow {
  rowNumber: number;
  name: string;
  phoneMasked: string | null;
  action: "create" | "update" | "skip" | "conflict" | "error";
  reason: string | null;
  changes: string[];
  warnings: string[];
  errors: string[];
}
export interface CustomerImportReport {
  source: "customers";
  onExisting: "update" | "skip";
  totals: { rows: number; create: number; update: number; skip: number; conflict: number; error: number };
  rows: CustomerImportRow[];
  truncated: boolean;
  warnings: string[];
  unsupportedColumns: string[];
  note: string;
}

// CUS-2 / CUS-3 / CUS-11
export interface CustomerTag {
  id: number;
  name: string;
  color: string | null;
}

export interface CustomerTagWithCount extends CustomerTag {
  customerCount: number;
}

export interface CustomerNote {
  id: number;
  authorUserId: number | null;
  authorName: string;
  body: string;
  createdAt: string;
}

export type ConsentChannel = "email" | "whatsapp" | "sms";
export type ConsentStatus = "granted" | "withdrawn";

export interface CustomerConsentState {
  channel: ConsentChannel;
  // null = UNKNOWN (nobody ever recorded an answer). Never "false".
  status: ConsentStatus | null;
  source: string | null;
  wordingVersion: string | null;
  updatedAt: string | null;
}

export interface CustomerConsentEvent {
  id: number;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: string;
  wordingVersion: string | null;
  wordingText: string | null;
  note: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface CustomerConsent {
  channels: CustomerConsentState[];
  newsletter: { subscribed: boolean; since: string | null; source: string | null };
  history: CustomerConsentEvent[];
}

// CUS-1
export interface CustomerSegment {
  id: number;
  name: string;
  rules: unknown;
  createdAt: string;
  updatedAt: string;
}

// CUS-6
export interface StoreCreditBalance {
  currency: string;
  balance: string;
  balanceMinor: number;
  entries: number;
}

export interface StoreCreditEntry {
  id: number;
  currency: string;
  // Signed: spends and deductions are negative.
  amount: string;
  type:
    | "grant"
    | "deduct"
    | "spend"
    | "spend_reversal"
    | "spend_release"
    | "return_refund";
  reason: string | null;
  orderId: number | null;
  // The per-shop number the merchant sees. Never show orderId.
  orderNumber: number | null;
  returnId: number | null;
  actorName: string | null;
  createdAt: string;
}

export interface StoreCreditOverview {
  balances: StoreCreditBalance[];
  entries: StoreCreditEntry[];
  replay?: boolean;
}

// CUS-10
export interface CustomerMergePreview {
  customers: { id: number; name: string; phone: string; email: string | null; registered: boolean }[];
  willMove: { orders: number; draftOrders: number; storeCreditEntries: number; notes: number };
}

export interface CustomerMergeRecord {
  id: number;
  duplicateCustomerId: number;
  duplicateName: string | null;
  duplicatePhone: string | null;
  duplicateEmail: string | null;
  moved: Record<string, number>;
  actorName: string | null;
  createdAt: string;
}

// ---- Marketplace sales channels (E4). Mirrors backend/src/channels. ----
// Secrets are write-only: the API says only whether they are set.

export interface ChannelAvailability {
  // The platform flag for this shop (it gates creating and enabling only).
  enabled: boolean;
  // A connection that exists keeps receiving orders even when the flag is off.
  hasConnections: boolean;
}

export interface ChannelProviderInfo {
  name: string;
  displayName: string;
  credentialFields: { key: string; label: string }[];
  capabilities: {
    acceptReject: boolean;
    platformWebhookSecret: boolean;
    provesLocationOwnership: boolean;
  } & Record<string, boolean>;
}

export interface ChannelConnection {
  id: number;
  outletId: number;
  provider: string;
  externalLocationId: string | null;
  externalBrandId: string | null;
  externalSiteId: string | null;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  enabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  // Already redacted by the API.
  lastError: string | null;
  // Set only by Requital staff; read-only for merchants.
  locationVerified: boolean;
  // When the merchant last asked Requital staff to verify (null = never).
  verificationRequestedAt: string | null;
  // Opt-in, off by default: Requital confirms accepted scheduled orders itself.
  autoConfirmScheduled: boolean;
  apiSuite?: string | null;
  createdAt: string;
}

// One of this shop's marketplace item mappings (GET /channels/mappings).
export interface ChannelItemMapping {
  id: number;
  provider: string;
  externalItemId: string;
  externalName: string | null;
  productName: string;
}

export interface ChannelConnectionInput {
  outletId: number;
  provider: string;
  externalLocationId?: string;
  externalBrandId?: string;
  externalSiteId?: string;
  credentials?: Record<string, string>;
  webhookSecret?: string;
  // "retail" = Deliveroo Retail Platform Suite (Picking + Catalogue APIs).
  apiSuite?: "retail";
}

export interface ChannelConnectionUpdate {
  externalLocationId?: string | null;
  externalBrandId?: string | null;
  externalSiteId?: string | null;
  credentials?: Record<string, string>;
  webhookSecret?: string;
  autoConfirmScheduled?: boolean;
}

export type ChannelOrderState =
  | "needs_mapping"
  | "pending_acceptance"
  | "accepted"
  | "rejected"
  | "cancelled_upstream"
  | "cleared_late";

export interface ClearLateResult {
  cleared: number;
  // The marketplace answered: accepted there (the order carries on) or closed there.
  acceptedThere: number;
  closedThere: number;
  // The marketplace could not be asked, so the order was left alone.
  unchecked: number;
  left: number;
}

export interface ChannelOrder {
  id: number;
  outletId: number;
  provider: string;
  externalOrderId: string;
  displayId: string | null;
  state: ChannelOrderState;
  externalStatus: string;
  acceptBy: string | null;
  scheduledFor: string | null;
  // Scheduled orders: the marketplace's confirm deadline (which payload field it
  // comes from is unverified), when it was confirmed, and when a person marked
  // the order ready for collection.
  confirmBy: string | null;
  confirmedAt: string | null;
  readyAt: string | null;
  // What this order's own location can do. Absent on an older API.
  canMarkReady?: boolean;
  canConfirmScheduled?: boolean;
  // marketplace_courier = the marketplace's own rider collects it.
  handover?: string | null;
  orderId: number | null;
  shopOrderNumber: number | null;
  orderStatus: string | null;
  currency: string;
  total: string | null;
  // Admins only; null for everyone else and when the marketplace did not say.
  commissionAmount: string | null;
  priceMismatch: { externalItemId?: string; payloadMinor: number; catalogMinor: number }[] | null;
  // Only while the order waits for item mappings. No customer details.
  waitingItems: { externalItemId: string; name: string; quantity: number }[] | null;
  // What the items cost, when that is more than the marketplace says was paid.
  // Absent on an older API.
  totalBelowItems?: string | null;
  lastError: string | null;
  alerted: boolean;
  receivedAt: string;
}

export interface ChannelOrderList {
  data: ChannelOrder[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ChannelUnmappedItem {
  id: number;
  provider: string;
  externalItemId: string;
  externalName: string | null;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  waitingOrders: {
    channelOrderId: number;
    displayId: string | null;
    externalOrderId: string;
    acceptBy: string | null;
  }[];
}

// PLT-1 billing, read only. Mirrors backend/src/billing/billing.service.ts.
// Everything unknown is null (a legacy plan has no currency, interval or period).
export interface BillingFeature {
  key: string;
  description: string;
  entitled: boolean;
}

export interface BillingSubscription {
  /** False when the shop has no subscription row (every feature is available). */
  hasSubscription: boolean;
  status: "trialing" | "active" | "past_due" | "suspended" | "cancelled" | null;
  source: "legacy" | "stripe" | "comp" | null;
  plan: {
    code: string;
    name: string;
    kind: "legacy" | "standard" | "comp";
    orderSoftCeiling: number | null;
  } | null;
  currency: string | null;
  billingInterval: "month" | "year" | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  features: BillingFeature[];
}

export interface BillingUsage {
  /** Calendar month in the shop's timezone, "YYYY-MM". */
  periodKey: string;
  used: number;
  /** Orders per month on the plan; null = no ceiling. */
  ceiling: number | null;
  percent: number | null;
  /** Messaging level only: 0, 80, 100 or 120. Nothing is ever blocked. */
  level: 0 | 80 | 100 | 120;
}

// GET/PUT /shop/sending-domain (backend SendingDomainsService). Records are the
// public DNS values the merchant publishes; nothing secret is ever returned.
export type SendingDomainStatus = "pending" | "verifying" | "verified" | "failed";
export interface SendingDomainRecord {
  type: string;
  name: string;
  value: string;
  priority?: number;
  label?: string;
}
export interface SendingDomain {
  domain: string;
  status: SendingDomainStatus;
  fromAddress: string;
  records: SendingDomainRecord[];
  lastError: string | null;
  verifiedAt: string | null;
}
export interface VerifySendingDomainResult {
  status: SendingDomainStatus | null;
  verified: boolean;
  message?: string;
}

// ---- Loyalty (CUS-5) ----
export interface LoyaltyProgram {
  enabled: boolean;
  earnRate: string;
  earnBase: "net_paid" | "items_after_discount";
  redeemEnabled: boolean;
  redeemPointsPerUnit: string;
  redeemMinPoints: number;
  redeemStepPoints: number;
  redeemMaxPoints: number | null;
}

// `available: false` = the platform has not granted loyalty to this shop.
export type LoyaltyProgramView =
  | { available: false }
  | { available: true; currency: string | null; phoneVerificationOn: boolean; program: LoyaltyProgram };

export interface LoyaltyEntry {
  id: number;
  type: "earn" | "clawback" | "adjust" | "redeem";
  points: number;
  shortfall: number;
  reason: string | null;
  orderId: number | null;
  orderNumber: number | null;
  returnId: number | null;
  actorName: string | null;
  createdAt: string;
}

export type CustomerLoyaltyOverview =
  | { available: false }
  | { available: true; programEnabled: boolean; balance: number; shortfallTotal: number; entries: LoyaltyEntry[] };

// ---- Email campaigns (MKT-1). ----
export type CampaignStatus = "draft" | "sending" | "sent" | "cancelled" | "failed";

export interface CampaignCounts {
  pending: number;
  sent: number;
  skipped: number;
  failed: number;
}

export interface Campaign {
  id: number;
  name: string;
  subject: string;
  // Sanitised by the server. Only present on the single-campaign read.
  bodyHtml?: string;
  segmentId: number | null;
  status: CampaignStatus;
  audienceCount: number | null;
  failureReason: string | null;
  sendingStartedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  counts: CampaignCounts;
  // Tags the server dropped from the body on save (create/update only).
  removedTags?: string[];
}

export interface CampaignStatusInfo {
  enabled: boolean;
  sendingDomainVerified: boolean;
  fromAddress: string | null;
  dailyCap: number;
  sentLast24Hours: number;
}

// Shopify integration (backend src/shopify). The store view never carries a token.
export type ShopifyConnectionStatus = "connected" | "needs_reauth" | "disconnected";

export interface ShopifyStore {
  shopDomain: string;
  shopName: string | null;
  status: ShopifyConnectionStatus;
  scopes: string[];
  connectedAt: string | null;
  disconnectedAt: string | null;
  lastSyncAt: string | null;
  notifyCustomerOnFulfil: boolean;
  backfill: {
    // null = never run
    status: "running" | "done" | "failed" | null;
    imported: number;
    skipped: number;
    failed: number;
    startedAt: string | null;
    finishedAt: string | null;
    error: string | null;
  };
}

export interface ShopifyStatus {
  // the platform turned Shopify on for this shop
  enabled: boolean;
  // the platform app is configured (false = "Coming soon")
  available: boolean;
  requiredScopes?: string[];
  // admin only
  store: ShopifyStore | null;
  // Where to install the app (App Store listing) and, for a known store, the app
  // inside that store's Shopify admin. Either can be null when not configured.
  install?: { appStoreUrl: string | null; adminAppUrl: string | null };
}

export interface ShopifyWritebackState {
  kind: "fulfill" | "cancel";
  status: "pending" | "synced" | "failed";
  attempts: number;
  lastError: string | null;
  syncedAt: string | null;
  updatedAt: string;
}

export interface ShopifyOrderInfo {
  orderName: string | null;
  shopifyOrderId: string;
  adminUrl: string | null;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  gatewayNames: string | null;
  noteAttributes: { name: string; value: string }[];
  updatedInShopifyAt: string | null;
  cancelledInShopifyAt: string | null;
  // Set when Shopify asked for this customer's data to be deleted (customers/redact
  // or shop/redact): the order is kept, its personal data is gone. Absent on older API.
  customerDataRemovedAt?: string | null;
  writebacks: ShopifyWritebackState[];
}

// One staff (or Shopify app) access to customer personal data. Never holds the
// data itself: which record or export, by whom, when, from where.
export interface CustomerDataAccessEntry {
  id: number;
  actorType: "staff" | "shopify_app";
  userId: number | null;
  actorName: string | null;
  impersonatedByPlatformAdminId: number | null;
  externalUserId: string | null;
  resourceType: "order" | "customer" | "export" | "shopify_app_orders";
  resourceId: number | null;
  detail: string | null;
  ip: string | null;
  accessedAt: string;
}

export interface PaginatedCustomerDataAccess {
  data: CustomerDataAccessEntry[];
  page: number;
  pageSize: number;
  total: number;
}

// Udora (Flowwow seller API), GET /udora. Never carries a credential.
export interface UdoraLink {
  id: number;
  udoraShopId: number;
  udoraShopName: string | null;
  // null = Udora's own shop name is used.
  displayName: string | null;
  name: string;
  currency: string | null;
  outletId: number;
  outletName: string | null;
  writeBackEnabled: boolean;
  lastSyncAt: string | null;
  // When the last poll ran, successful or not (null = not yet recorded).
  lastAttemptAt?: string | null;
  lastError: string | null;
}

export interface UdoraConnection {
  id: number;
  credentialStatus: "rejected" | null;
  credentialStatusAt: string | null;
  throttledUntil: string | null;
  hasWebhookSecret: boolean;
  webhookPath: string | null;
  lastWebhookAt: string | null;
  // Newest successful poll across the connection's linked shops.
  lastSyncAt?: string | null;
  lastError: string | null;
  holdingShopCount: number | null;
  connectedAt: string | null;
  links: UdoraLink[];
}

export interface UdoraView {
  available: boolean;
  connections: UdoraConnection[];
}

export interface UdoraShopChoice {
  shopId: number;
  name: string;
  status: string;
  currency: string | null;
  linkedHere: boolean;
  linkedElsewhere: boolean;
}

export interface UdoraFilterShop {
  udoraShopId: number;
  name: string;
}

export interface UdoraTestResult {
  ok: boolean;
  message: string;
  reachable: boolean;
  shopsVisible: number | null;
  missingShops: string[];
}

export interface UdoraPreviewOrder {
  id: number;
  status: { code: number | null; label: string };
  outcome: "would_import" | "already_imported" | "would_skip_cancelled" | "would_skip_history" | "would_park";
  wouldBeStatus: string | null;
  createdRaw: number | null;
  createdUnit: "seconds" | "milliseconds" | null;
  createdAt: string | null;
  deliveryFromRaw: number | null;
  deliveryFromUnit: "seconds" | "milliseconds" | null;
  deliveryFrom: string | null;
  deliveryTo: string | null;
  deliveryDate: string | null;
  deliverySlot: string | null;
  deliveryType: string | null;
  timeType: string | null;
  items: {
    name: string;
    externalItemId: string;
    count: number;
    cost: string;
    price: string | null;
    discountPercent: number | null;
    currency: string;
    linkedToProduct: boolean;
  }[];
  total: string | null;
  currency: string | null;
  addressLines: string[];
  postcard: boolean;
  customerPhone: string | null;
  recipientPhone: string | null;
  warnings: string[];
}

export interface UdoraPreview {
  udoraShop: { id: number; name: string; visibleToToken: boolean; currency: string | null };
  shopCurrency: string | null;
  shopTimezone: string;
  days: { date: string; listed: number }[];
  listedTotal: number;
  timestampUnits: ("seconds" | "milliseconds" | "unknown")[];
  orders: UdoraPreviewOrder[];
  warnings: string[];
  callsMade: number;
}

export type UdoraWritebackKind = "accept" | "refuse" | "courier_left" | "pack" | "finish" | "photo_before" | "photo_after";

export interface UdoraOrderPanel {
  udoraOrderId: number;
  udoraShopId: number;
  // The linked Udora shop's display name (null when it is not linked any more).
  udoraShopName: string | null;
  // Write-back off (or unlinked): accepted and worked in Udora; Requital follows.
  managedInUdora: boolean;
  status: { code: number | null; label: string };
  deliveryType: { code: number | null; label: string | null };
  timeType: { code: number | null; label: string | null };
  deliveryFrom: string | null;
  deliveryTo: string | null;
  courierInfo: string | null;
  recipientNamePending: string | null;
  photoBeforeUrl: string | null;
  photoAfterUrl: string | null;
  cancelledOnUdoraAt: string | null;
  finishedOnUdoraAt: string | null;
  writeBackEnabled: boolean;
  refuseReasons: { code: number; label: string }[];
  writebacks: { kind: UdoraWritebackKind; status: "pending" | "synced" | "failed"; lastError: string | null; syncedAt: string | null; updatedAt: string }[];
  hasDriverProofPhoto: boolean;
}

// Integrations > Google Merchant Center: the shop's product feed.
export interface MerchantFeedStatus {
  feedUrl: string;
  tokenRequired: boolean;
  published: boolean;
  currency: string;
  itemCount: number;
  lastGeneratedAt: string;
  excluded: { productId: number; name: string; reason: string }[];
}

export interface MerchantFeedValidation {
  itemCount: number;
  lastGeneratedAt: string;
  ok: boolean;
  problems: { id: string; problems: string[] }[];
  shopProblems: string[];
}

// ---- noon.com marketplace (FBPI) ----
export interface NoonWarehouse {
  warehouseCode: string;
  name: string | null;
  countryCode: string | null;
  outletId: number | null;
  outletName: string | null;
}
export interface NoonStatus {
  platformEnabled: boolean;
  featureEnabled: boolean;
  connected: boolean;
  enabled: boolean;
  keyIdLast4: string | null;
  projectCode: string | null;
  countries: string[];
  // 'connected' | 'credentials_rejected' | 'rate_limited' | null (never tested)
  status: string | null;
  statusAt: string | null;
  lastError: string | null;
  throttledUntil: string | null;
  webhookConfigured: boolean;
  priceMarkup: Record<string, number>;
  stockBuffer: number;
  lastPriceSyncAt: string | null;
  lastStockSyncAt: string | null;
  lastStockReconcileAt: string | null;
  lastOrderAt: string | null;
  warehouses: NoonWarehouse[];
}
export type NoonTestResult =
  | { ok: true; warehouses: number; status: NoonStatus }
  | { ok: false; message: string; status: NoonStatus };
export interface NoonListingItem {
  variantId: number | null;
  partnerSku: string;
  enabled: boolean;
  categoryCode: string | null;
  brand: string | null;
  barcode: string | null;
  attributes: Record<string, string>;
  skuParent: string | null;
  reviewStatus: string | null;
  rejectionReasons: string[];
  lastPushedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}
export interface NoonListingInput {
  enabled: boolean;
  categoryCode?: string | null;
  brand?: string | null;
  attributes?: Record<string, string>;
  items: { variantId: number | null; partnerSku: string; barcode?: string | null }[];
}
export interface NoonProductRow {
  productId: number;
  name: string;
  variantId: number | null;
  partnerSku: string;
  enabled: boolean;
  reviewStatus: string | null;
  rejectionReasons: string[];
  lastPushedAt: string | null;
  lastError: string | null;
}
export interface NoonRecentOrder {
  orderNr: string;
  orderId: number | null;
  shopOrderNumber: number | null;
  orderStatus: string | null;
  state: string;
  lastError: string | null;
  estimatedShipBy: string | null;
  createdAt: string;
}
export interface NoonLogRow {
  kind: string;
  ok: boolean;
  itemCount: number | null;
  httpStatus: number | null;
  detail: string | null;
  createdAt: string;
}
export interface NoonShipment {
  integrationShipmentNr: string;
  courier: string | null;
  awbNr: string | null;
  status: string;
  invoiceNr: string | null;
  invoiceUploadedAt: string | null;
  lastError: string | null;
  createdAt: string;
}
export interface NoonOrderPanel {
  orderNr: string;
  warehouseCode: string | null;
  countryCode: string | null;
  estimatedShipBy: string | null;
  items: { mpItemNr: string; partnerSku: string; mpStatus: string; integrationStatus: string }[];
  cancelRequestedAt: string | null;
  cancelSentAt: string | null;
  cancelError: string | null;
  shipments: NoonShipment[];
}

// ---- Deliveroo Retail Platform Suite (GET /deliveroo/overview etc.) ----
export type DeliverooEnvironment = "sandbox" | "production";

export interface DeliverooWebhookPaths {
  picking: string;
  orders: string;
  riders: string;
  menu: string;
  catalogue: string;
}

// Something Deliveroo refused or could not use, with the product when known.
export interface DeliverooProblem {
  productId: number | null;
  name: string | null;
  message: string;
}

export interface DeliverooSkippedItem {
  productId: number | null;
  name: string;
  reason: string;
}

export interface DeliverooCover {
  path: string;
  isDefault: boolean;
}

export interface DeliverooSite {
  id: number;
  outletId: number;
  outletName: string;
  locationId: string | null;
  brandId: string | null;
  siteId: string | null;
  apiSuite: string | null;
  enabled: boolean;
  verified: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  catalogue: {
    itemCount: number | null;
    lastUploadStatus: string | null;
    lastUploadAt: string | null;
    lastListingsAt: string | null;
    lastAvailabilityAt: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
    problems: DeliverooProblem[];
    skipped: { total: number; items: DeliverooSkippedItem[] };
  } | null;
}

export interface DeliverooDelivery {
  source: string;
  eventType: string | null;
  status: string;
  receivedAt: string;
  processedAt: string | null;
  orderRef: string | null;
}

export type DeliverooOverview =
  | { available: false }
  | {
      available: true;
      environment: DeliverooEnvironment | null;
      liveEnvironment: DeliverooEnvironment;
      platform: { hasCredentials: boolean; hasWebhookSecret: boolean } | null;
      webhookPaths: DeliverooWebhookPaths | null;
      cover: DeliverooCover;
      connections: DeliverooSite[];
      deliveries: DeliverooDelivery[];
    };

export interface DeliverooSyncResult {
  uploaded: boolean;
  availability: boolean;
  pending: boolean;
  skipped: number;
  message: string | null;
}

export interface DeliverooOrderInfo {
  externalOrderId: string;
  displayId: string | null;
  status: string | null;
  environment: string;
  remakeParentId: string | null;
  startPickingAt: string | null;
  startPickingError: string | null;
  startPickingRetrying: boolean;
  rider: { status: string; firstName: string | null; updatedAt: string | null } | null;
  // The earliest rider still on the way.
  riderEta: string | null;
  // Every rider left with the order; Deliveroo then accepts it by itself.
  riderCollectedAt: string | null;
  // The rider comes while the shop is still picking.
  justInTime: boolean;
  prepareFor: string | null;
  moreTimeMinutes: number | null;
  items: { id: string; name: string; quantity: number; picked: boolean; codes?: string[] }[];
  // Deliveroo confirmed a change this order does not show yet, and why.
  itemsPending: boolean;
  itemsError: string | null;
  canAmend: boolean;
  canAskMoreTime: boolean;
}

export interface DeliverooSubstitution {
  substitutionId: string;
  name: string;
  priceMinor: number | null;
}

// ---- Integration readiness (GET /integrations/readiness) ----
export interface IntegrationReadiness {
  key: "noon" | "deliveroo" | "talabat" | "udora" | "shopify" | "slider";
  name: string;
  ready: boolean;
  missing: string[];
  /** The one sentence telling the merchant which piece is missing (null when ready). */
  message: string | null;
}

// Arabic for shoppers: what the owner can write, group by group.
export type TranslationGroup =
  | "products" | "collections" | "options" | "details" | "menu" | "areas" | "pages" | "groups" | "shop";
export type TranslatedType = "product" | "collection" | "policypage" | "template";

export interface TranslationSummary {
  enabled: boolean;
  first: boolean;
  // Whether Requital has approved the Arabic it wrote itself, and whether this shop may
  // turn Arabic on (approved, or let in early for a test).
  approved: boolean;
  mayTurnOn: boolean;
  groups: { key: TranslationGroup; label: string; total: number; missing: number; outdated: number }[];
}

export interface TranslationItem {
  key: string;
  group: TranslationGroup;
  where: string;
  label: string;
  en: string;
  ar: string;
  long: boolean;
  html: boolean;
  optional: boolean;
  // The English was changed after this Arabic was written.
  outdated: boolean;
}

export interface TranslationList {
  data: TranslationItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface TranslationImportReport {
  toSave: number;
  empty: number;
  same: number;
  unknown: number;
  changedEnglish: number;
  tooLong: string[];
}
