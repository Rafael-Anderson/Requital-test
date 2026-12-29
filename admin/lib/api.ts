import type {
  BillingBanner,
  BillingCardInfo,
  BillingChangePreview,
  BillingDetails,
  BillingDetailsInput,
  BillingOverview,
} from "./billing";
import { buzz, isApp, stowSession, withSession } from "./native";
import { smallerProductPhoto } from "./smaller-photo";
import { ORDERS_CHANGED } from "./order-view";
import { withUnpaidCheck, withUnpaidCheckBulk } from "./unpaid-check";
import { saveFile } from "./save-file";
import type { FullnessAnswer, LimitProblem, LimitValues, OrderLimits, SpecialDayInput, Way } from "./order-limits";
import type { RiderCash, RiderHistoryItem, RiderMe, RiderOffers, RiderOrder } from "./rider";
import type { RiderBoard, LiveOffer, RiderOnTheWay, RiderSettings, RiderSettingsAnswer, RiderState, SendMode } from "./riders";
import type { AlertChoices, AlertSettings, AlertTopic } from "./alerts";
import type { KitchenBoard, KitchenTicket, PosStation, PosCatalogue,
  PosCodes,
  PosGuests,
  PosBookingDay, PosDay, PosMethod, PosWay, PosWays, PosGiftCard, PosRefunded, PosMethodLine, PosPerson, PosPlan, PosQuestion, PosQuestionInput,
  PosPriceListFull,
  PosPriceListInput, PosSale, PosSaleRow, PosSettings, PosShiftReport, PosStart, PosStep, PosTab, PosTill, PracticeKind, PracticeState } from "./pos-types";
import { practising } from "./practice";
import type { OrderListSort, OrderSource } from "./order-sources";
import type {
  UdoraFilterShop,
  UdoraOrderPanel,
  UdoraPreview,
  UdoraShopChoice,
  UdoraTestResult,
  UdoraView,
  NoonStatus,
  NoonTestResult,
  NoonListingItem,
  NoonListingInput,
  NoonProductRow,
  NoonRecentOrder,
  NoonLogRow,
  NoonOrderPanel,
  DeliverooCover,
  DeliverooOverview,
  IntegrationReadiness,
  DeliverooSyncResult,
  DeliverooOrderInfo,
  DeliverooSubstitution,
  UdoraWritebackKind,
  Campaign,
  CampaignStatusInfo,
  OrderDeliveryPhoto,
  DeliveryRunDetail,
  DeliveryRunListItem,
  DeliveryRunStatus,
  Driver,
  ProofRequirement,
  ReadyOrder,
  AbandonedCart,
  AdjustmentReason,
  CustomDomainStatus,
  AffiliateCodeListItem,
  AffiliateListItem,
  AffiliateOrderListItem,
  AffiliateSummary,
  PaginatedAffiliateCodes,
  PaginatedAffiliateOrders,
  PaginatedAffiliates,
  RegionsResponse,
  ZoneMappingProposal,
  AuthUser,
  StaffSession,
  TwoFactorStatus,
  BranchRole,
  BranchRoleAssignment,
  Permission,
  BioLink,
  BioLinkSocialPlatform,
  BioLinkType,
  BioPageConfig,
  BusinessHours,
  Collection,
  CollectionRule,
  CollectionRulePreview,
  Brand,
  BrandInput,
  TaxClass,
  PurchaseOrderDetail,
  PurchaseOrderInput,
  PurchaseOrderLineInput,
  PurchaseOrderListItem,
  ReceivePurchaseOrderInput,
  ReorderLowStockRow,
  ReorderPointInput,
  ReorderSuggestions,
  ScanPurchaseOrderResult,
  SupplierContactInput,
  SupplierDetail,
  SupplierInput,
  SupplierItemInput,
  SupplierListItem,
  SupplierSuggestion,
  UrlRedirect,
  UrlRedirectInput,
  UrlRedirectSettings,
  UrlRedirectList,
  TranslatedType,
  TranslationImportReport,
  TranslationItem,
  TranslationList,
  TranslationSummary,
  RedirectImportReport,
  NotFoundLogList,
  ShopifyImportOptions,
  ShopifyImportReport,
  CollectionImportReport,
  CustomerImportReport,
  TaxClassInput,
  MetafieldDefinition,
  MetafieldDefinitionInput,
  MetafieldEntry,
  MetafieldOwnerType,
  MetafieldValidation,
  Template,
  TemplateRules,
  TemplateType,
  Discount,
  DiscountInput,
  DraftOrder,
  DraftOrderInput,
  DraftBill,
  PaginatedDraftOrders,
  ManualPaymentMethod,
  ValidateDiscountResult,
  CustomerDetail,
  CustomerTag,
  CustomerTagWithCount,
  CustomerNote,
  CustomerConsent,
  CustomerSegment,
  StoreCreditOverview,
  LoyaltyProgram,
  LoyaltyProgramView,
  CustomerLoyaltyOverview,
  CustomerMergePreview,
  CustomerMergeRecord,
  ConsentChannel,
  ConsentStatus,
  DailyRevenuePoint,
  DashboardSummary,
  DeliveryZone,
  ExternalDelivery,
  GeneralReportSummary,
  GiftCard,
  GiftCardStatus,
  ImportConfirmResult,
  ImportPreviewResult,
  Ingredient,
  CreditNote,
  CreditNoteReason,
  Invoice,
  InvoiceType,
  IngredientCategory,
  MenuItem,
  MenuItemType,
  MenuItemStyle,
  MenuColumnLinkType,
  MonthlyReportFilters,
  MoneyBack,
  Order,
  Outlet,
  OrderHistoryEntry,
  OrderNote,
  OrderReturn,
  OrderStatus,
  PaginatedCustomers,
  PaginatedExternalDeliveries,
  PaginatedGeneralReportOrders,
  PaginatedNewsletterSubscribers,
  PaginatedReviews,
  MarginDimension,
  MarginRow,
  MarginSummary,
  PrepTimeReport,
  PaginatedOrders,
  PaginatedProductSales,
  PaymentProviderSettings,
  NomodPendingCheckout,
  PolicyPage,
  PolicyPageType,
  Product,
  ProductInput,
  ProductVariant,
  UpdateVariantInput,
  PublishReadiness,
  ReadyList,
  ReportsFilters,
  ScanCommitItem,
  ScanCommitResult,
  ScanPreviewResult,
  ScanSettings,
  ScanAiUsage,
  SeoSettings,
  SliderSettings,
  SliderTracking,
  SliderQuote,
  WebhookEvent,
  WhatsAppSettings,
  MerchantFeedStatus,
  MerchantFeedValidation,
  WhatsAppOrderConfirmationSettings,
  WhatsAppConnectionTest,
  AnalyticsSettings,
  AnalyticsSettingsUpdate,
  AttributionModel,
  AttributionReport,
  PaginatedAuditLog,
  PaginatedProducts,
  PaginatedStockMovements,
  FailedJob,
  Shop,
  ShopDomainConfig,
  SendingDomain,
  VerifySendingDomainResult,
  BillingSubscription,
  BillingUsage,
  VerifyDomainResult,
  StockMovementType,
  ThemeSettings,
  Theme,
  ThemeListItem,
  ThemeTemplateMeta,
  ThemeVersionItem,
  ThemeConfig,


  InventoryMovementReport,
  HomeAnswer,
  TodaySnapshot,
  TopProduct,
  UserRole,
  ChannelAvailability,
  ChannelConnection,
  ChannelConnectionInput,
  ChannelConnectionUpdate,
  ChannelItemMapping,
  ChannelOrder,
  ClearLateResult,
  ChannelOrderList,
  ChannelOrderState,
  ChannelProviderInfo,
  ChannelUnmappedItem,
  ShopifyOrderInfo,
  ShopifyStatus,
  ShopifyStore,
  PaginatedCustomerDataAccess,
  ShopBasics,
  TeamMember,
} from "./types";

// Exported so pages can build backend-hosted URLs the merchant needs to see
// verbatim (e.g. the Payment Gateways page's per-shop Stripe webhook URL) —
// not just for this file's own fetch calls.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";
// Public storefront origin — mirrors backend PublicService's own
// STOREFRONT_URL fallback (http://localhost:3002) so admin's internal
// storefront navigation (order/payment links, none of which are exposed to
// the merchant as "your store's address") points at the same place the
// backend already builds those against. NOT used by storefrontUrlFor below —
// see its own comment for why that one resolves differently.
export const STOREFRONT_URL = process.env.NEXT_PUBLIC_STOREFRONT_URL ?? "http://localhost:3002";
// Mirrors backend ShopService's own STOREFRONT_ROOT_DOMAIN fallback
// ('requital.io') — the domain a shop's own subdomain hangs off of.
const STOREFRONT_ROOT_DOMAIN = process.env.NEXT_PUBLIC_STOREFRONT_ROOT_DOMAIN ?? "requital.io";

// The merchant-facing "your store's public address" — shown on Business
// Information's "Your store is live at", the outlet QR code (printed for
// customers), TopBar's "View store" link and the theme builder's preview
// iframe. Mirrors the backend's resolveCanonicalOrigin: a custom domain
// counts only once its DNS-TXT ownership check has passed
// (customDomainStatus === 'verified'). Anything else (pending/verifying/
// failed, or a missing status) resolves to the shop's own
// {subdomain}.requital.io, because an unverified claimed domain is not served
// by us and may point at someone else's site. The Settings > Domain page does
// NOT use this: it shows the claimed domain beside its status badge straight
// from GET /shop/domain.
export function storefrontUrlFor(shop: {
  subdomain: string;
  domainType: "subdomain" | "custom";
  customDomain: string | null;
  customDomainStatus?: CustomDomainStatus | null;
}) {
  if (shop.domainType === "custom" && shop.customDomain && shop.customDomainStatus === "verified") {
    return `https://${shop.customDomain}`;
  }
  return `https://${shop.subdomain}.${STOREFRONT_ROOT_DOMAIN}`;
}
// Uploaded images are stored as paths relative to the backend
// (/uploads/products/..., /uploads/collections/...), but the admin app runs
// on its own origin/port — a bare relative <img src> resolves against the
// admin origin and 404s. Absolute URLs (seed data uses some) and blob:
// object-URLs (fresh local previews) are left untouched.
export function resolveImageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.startsWith("/") ? `${API_URL}${path}` : path;
}

// The smaller copy of a shop photo the API keeps next to it (backend/src/storage/photo-sizes.ts,
// which also knows the widths: any other is a 404). Null: there is none, use the photo itself.
export type SmallPhotoWidth = 128 | 256 | 384;
export function smallPhotoUrl(path: string | null | undefined, width: SmallPhotoWidth): string | null {
  const url = resolveImageUrl(path);
  if (!url?.startsWith(`${API_URL}/uploads/`) || !/^[^?#]+\.(jpe?g|png|webp)$/i.test(url)) return null;
  return `${url}.w${width}.webp`;
}

// Photos only staff may open (backend storage/private-uploads.ts). The browser sends
// the sign-in with them; after 15 quiet minutes it has run out and the photo fails.
// Any call to the API renews it, one call however many photos are waiting.
let renewing: Promise<boolean> | null = null;
export function renewForStaffPhoto(url: string): Promise<boolean> | null {
  if (!url.startsWith(`${API_URL}/uploads/ingredients/`)) return null;
  renewing ??= me()
    .then(() => true, () => false)
    .finally(() => setTimeout(() => (renewing = null), 5000));
  return renewing;
}

// Session-cookie migration (security audit finding #1), phase 2 — the
// staff access/refresh tokens are httpOnly cookies now, set by the backend
// on login/signup/refresh and never readable here. `credentials: "include"`
// (in apiFetch below) is what makes the browser send/accept them
// automatically; there is no client-side token left to get/set/clear.
//
// CSRF token distribution — held in memory, never localStorage (that would
// reintroduce the exact XSS-exposure problem this whole migration exists to
// close). Originally read via `document.cookie` off a non-httpOnly CSRF
// cookie; that only ever worked in local dev, where every app shares the
// bare `localhost` hostname (cookies aren't port-scoped) — in any real
// deployment admin.requital.io can never read a cookie set by
// api.requital.io via document.cookie, cookies don't cross hostnames
// regardless of the httpOnly attribute. The backend now instead echoes the
// token on the X-CSRF-Token *response* header of every request that mints
// or refreshes one (login/signup/refresh/accept-invite, and me() below) —
// see backend common/csrf.ts's own CSRF_RESPONSE_HEADER comment, and
// lib/platform-api.ts's identical mechanism for the platform tier.
let staffCsrfToken: string | null = null;

// Exported for the one call site that can't go through apiFetch itself —
// useThemeEditor.ts's beforeunload/pagehide flush, a raw fetch(keepalive)
// call that still needs the CSRF header attached by hand.
export function getStaffCsrfToken(): string | null {
  return staffCsrfToken;
}

// clearTokens() used to be what told AuthProvider's `user` state the
// session just died on a 401 (both the access token and its refresh
// attempt rejected). There's no local token to clear anymore, but the same
// signal is still needed — RequireAuth's `if (!user) redirect to /login`
// logic still depends on `user` flipping to null immediately, not staying
// stale-truthy until a manual reload happens to re-run AuthProvider's mount
// check. AuthProvider subscribes to this directly now.
let unauthorizedListeners: Array<() => void> = [];
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.push(listener);
  return () => {
    unauthorizedListeners = unauthorizedListeners.filter((l) => l !== listener);
  };
}
function notifyUnauthorized() {
  unauthorizedListeners.forEach((listener) => listener());
}

let billingLockedListeners: Array<() => void> = [];
/** Runs when the API says the shop went offline for its plan while somebody was working. */
export function onBillingLocked(listener: () => void): () => void {
  billingLockedListeners.push(listener);
  return () => {
    billingLockedListeners = billingLockedListeners.filter((l) => l !== listener);
  };
}

// Carries the HTTP status alongside the message so callers can distinguish
// e.g. a 404 "not found" from a genuine failure without string-matching
// error text.
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    // Stable machine-readable reason some endpoints add (for example
    // "mfa_locked", "mfa_enrollment_required"). Absent on most errors.
    public code?: string,
    // Per-field messages some endpoints add (payment credentials), keyed by field.
    public fieldErrors?: Record<string, string>,
    // Extra context some endpoints add: a stable `reason` and provider
    // `details` (WhatsApp: Meta's message and fbtrace_id, never a token).
    public reason?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// The access token is short-lived (15min) by design — this is the shared
// in-flight refresh so N requests that all 401 around the same moment
// trigger exactly one POST /auth/refresh (and one rotation), not N racing
// attempts to redeem the same refresh token, which would trip the backend's
// reuse-detection and log the whole session out over a false alarm. No
// tokens to return anymore — cookies are set directly by the response, so
// this just resolves once that's done.
let refreshPromise: Promise<void> | null = null;

// The answer could not be had, which says nothing about whether the person is signed in:
// no connection, a server that is restarting, or too many questions at once. The app
// waits for a better moment; a browser keeps going to the login screen as it always did.
const undecided = (err: unknown) => isApp() && !(err instanceof ApiError && (err.status === 401 || err.status === 403));

// The refresh call failed: signed out, unless the app cannot know yet.
function refreshFailed(err: unknown) {
  if (undecided(err)) throw err;
  notifyUnauthorized();
}

let noAnswerListeners: Array<() => void> = [];
/** Runs when a request got no answer at all. */
export function onNoAnswer(listener: () => void): () => void {
  noAnswerListeners.push(listener);
  return () => {
    noAnswerListeners = noAnswerListeners.filter((l) => l !== listener);
  };
}
const send = (url: string, init: RequestInit) =>
  fetch(url, init).catch((err: unknown) => {
    if (!(err instanceof DOMException && err.name === "AbortError")) noAnswerListeners.forEach((l) => l());
    throw err;
  });

async function refreshAccessToken(): Promise<void> {
  if (!refreshPromise) {
    // The (still-present, if not yet expired) access cookie is what makes
    // this a CSRF-checked request server-side (see backend's
    // skipIfNoAccessCookie) even though the access token itself may be
    // dead — same double-submit header every other non-GET call attaches.
    const renew = () =>
      send(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "X-CSRF-Token": staffCsrfToken ?? "",
        },
      });
    refreshPromise = withSession(renew)
      .then((res) => {
        const freshCsrfToken = res.headers.get("X-CSRF-Token");
        if (freshCsrfToken) staffCsrfToken = freshCsrfToken;
        if (!res.ok) throw new ApiError("Refresh failed", res.status);
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function apiFetch<T>(path: string, init?: RequestInit, isRetry = false): Promise<T> {
  // FormData sets its own multipart boundary in the Content-Type header —
  // forcing application/json here would break the upload endpoint.
  const isFormData = init?.body instanceof FormData;
  const method = (init?.method ?? "GET").toUpperCase();
  const csrfToken = method !== "GET" && method !== "HEAD" ? staffCsrfToken : null;
  const res = await send(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...init?.headers,
    },
  });
  const freshCsrfToken = res.headers.get("X-CSRF-Token");
  if (freshCsrfToken) {
    staffCsrfToken = freshCsrfToken;
    // It comes with a new session (login, invite), so there may be a token to lock away.
    if (isApp()) await stowSession();
  }
  if (!res.ok) {
    // A 401 on anything other than the refresh call itself means the access
    // token expired mid-session (expected — it only lives 15min) — try a
    // silent refresh and retry this request exactly once before giving up.
    // Only after the refresh attempt *also* fails do we notify listeners and
    // let the next render's auth check redirect to /login.
    if (res.status === 401 && !isRetry && path !== "/auth/refresh") {
      try {
        await refreshAccessToken();
        return apiFetch<T>(path, init, true);
      } catch (err) {
        refreshFailed(err);
      }
    } else if (res.status === 401) {
      notifyUnauthorized();
    }
    const body = await res.json().catch(() => null);
    // This page has no CSRF token yet, or an old one (the app was opened with no signal,
    // another tab renewed the session): GET /auth/me hands out a fresh one. No answer to
    // that is no answer to this either, so it is thrown as it is.
    if (res.status === 403 && body?.message === "invalid csrf token" && !isRetry) {
      await apiFetch<unknown>("/auth/me");
      return apiFetch<T>(path, init, true);
    }
    if (body?.code === "billing_locked") billingLockedListeners.forEach((l) => l());
    throw new ApiError(
      body?.message ?? `Request failed (${res.status})`,
      res.status,
      body?.code,
      body?.fieldErrors && typeof body.fieldErrors === "object" ? body.fieldErrors : undefined,
      typeof body?.reason === "string" ? body.reason : undefined,
      body?.details && typeof body.details === "object" ? body.details : undefined,
    );
  }
  if (res.status === 204) return undefined as T;
  // A 200 with an empty body (no Content-Length, or 0) isn't valid JSON —
  // res.json() throws "Unexpected end of JSON input" on it. Read as text
  // first and only parse if there's actually something there.
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// Twin of apiFetch above for the one endpoint that returns text/html rather
// than JSON (the invoice HTML preview) — same cookie/401-refresh-retry
// contract, just without the JSON parse apiFetch always does on its
// response body.
export async function apiFetchRaw(path: string, isRetry = false): Promise<Response> {
  const res = await send(`${API_URL}${path}`, { credentials: "include" });
  if (!res.ok) {
    if (res.status === 401 && !isRetry) {
      try {
        await refreshAccessToken();
        return apiFetchRaw(path, true);
      } catch (err) {
        refreshFailed(err);
      }
    } else if (res.status === 401) {
      notifyUnauthorized();
    }
    throw new ApiError(`Request failed (${res.status})`, res.status);
  }
  return res;
}

async function apiFetchText(path: string): Promise<string> {
  return (await apiFetchRaw(path)).text();
}

// ANL-11: pulls a report from the server's streaming CSV endpoint and hands it
// to the browser as a download. Same cookie / 401-refresh-retry contract as
// apiFetch and apiFetchText above.
//
// The server streams; this buffers the whole response into a Blob before
// saving, which is the trade for keeping auth handling identical to every
// other call. The point of the server endpoint is that the FILE contains every
// row rather than whichever page was on screen - the old in-page exporters
// could only ever serialise the rows React had already loaded. Streaming still
// matters on the server side, where a 50k-row export must not be built as one
// string in memory.
// The phone's home screen in one answer (GET /dashboard/home).
export function getHome(outletId?: number) {
  return apiFetch<HomeAnswer>(`/dashboard/home${outletId ? `?outletId=${outletId}` : ""}`);
}

export function getTodaySnapshot(outletId?: number) {
  const query = outletId ? `?outletId=${outletId}` : "";
  return apiFetch<TodaySnapshot>(`/dashboard/today${query}`);
}

export function getInventoryMovement(params: {
  days?: number;
  deadStockDays?: number;
  outletId?: number;
} = {}) {
  const query = new URLSearchParams();
  if (params.days) query.set("days", String(params.days));
  if (params.deadStockDays) query.set("deadStockDays", String(params.deadStockDays));
  if (params.outletId) query.set("outletId", String(params.outletId));
  const qs = query.toString();
  return apiFetch<InventoryMovementReport>(`/reports/inventory/movement${qs ? `?${qs}` : ""}`);
}

export async function downloadExport(
  kind: string,
  params: Record<string, string | number | undefined> = {},
  isRetry = false,
): Promise<void> {
  const query = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  const res = await fetch(
    `${API_URL}/exports/${encodeURIComponent(kind)}${query ? `?${query}` : ""}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    if (res.status === 401 && !isRetry) {
      try {
        await refreshAccessToken();
        return downloadExport(kind, params, true);
      } catch (err) {
        refreshFailed(err);
      }
    } else if (res.status === 401) {
      notifyUnauthorized();
    }
    throw new ApiError(`Export failed (${res.status})`, res.status);
  }

  // Prefer the server's own filename (it carries the report name and date) and
  // fall back only if the header is missing.
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? `${kind}-${new Date().toISOString().slice(0, 10)}.csv`;

  const blob = await res.blob();
  await saveFile(blob, filename);
}

// Password step. When the account has two-factor on, there is NO session yet:
// the response is a short-lived pending token for loginMfa() instead.
export interface LoginShop {
  shopId: number;
  name: string;
  role: UserRole;
}

// `identifier` is an email or a phone. A phone with accounts at several shops
// answers `chooseShop`; send the same details again with the chosen shopId.
export function login(identifier: string, password: string, shopId?: number) {
  return apiFetch<
    { user: AuthUser } | { mfaRequired: true; mfaToken: string } | { chooseShop: true; shops: LoginShop[] }
  >("/auth/login", {
    method: "POST",
    body: JSON.stringify({ identifier, password, ...(shopId ? { shopId } : {}) }),
  });
}

export function loginMfa(mfaToken: string, code: string) {
  return apiFetch<{ user: AuthUser }>("/auth/login/mfa", {
    method: "POST",
    body: JSON.stringify({ mfaToken, code }),
  });
}

// STF-3: own second factor + the shop-wide requirement.
export async function getTwoFactorStatus(): Promise<TwoFactorStatus> {
  const s = await apiFetch<Omit<TwoFactorStatus, "required"> & { shopRequired: boolean }>("/auth/2fa");
  return { enabled: s.enabled, pendingEnrollment: s.pendingEnrollment, recoveryCodesRemaining: s.recoveryCodesRemaining, required: s.shopRequired };
}

export function startTwoFactorEnrollment(currentPassword: string) {
  return apiFetch<{ secret: string; otpauthUri: string }>("/auth/2fa/enroll/start", {
    method: "POST",
    body: JSON.stringify({ currentPassword }),
  });
}

export function confirmTwoFactorEnrollment(code: string) {
  return apiFetch<{ recoveryCodes: string[] }>("/auth/2fa/enroll/confirm", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

export function disableTwoFactor(code: string) {
  return apiFetch<{ success: boolean }>("/auth/2fa/disable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

export function regenerateRecoveryCodes(currentPassword: string, code: string) {
  return apiFetch<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", {
    method: "POST",
    body: JSON.stringify({ currentPassword, code }),
  });
}

export function setShopTwoFactorPolicy(required: boolean, code?: string) {
  return apiFetch<{ shopRequired: boolean }>("/auth/2fa/shop-policy", {
    method: "PUT",
    body: JSON.stringify(code ? { required, code } : { required }),
  });
}

export function resetUserTwoFactor(userId: number) {
  return apiFetch<{ success: boolean }>(`/auth/2fa/users/${userId}/reset`, { method: "POST" });
}

export function signup(data: {
  name: string;
  email: string;
  password: string;
  shopName: string;
  subdomain: string;
  phone?: string;
  country?: string;
}) {
  return apiFetch<{ user: AuthUser; devVerificationLink?: string }>("/auth/signup", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// httpOnly cookies can't be cleared by client JS — this is a real network
// call now, not a synchronous local-storage removal (see auth-context.tsx's
// own logout, which awaits this before assuming the session is gone).
// Best-effort: caught by the caller so a network failure here doesn't block
// logging out locally.
// The path sits under the refresh cookie's own (/auth/refresh), or the browser would not
// send that cookie and the server could not end the session.
export function logout() {
  return withSession(() => apiFetch<{ success: boolean }>("/auth/refresh/logout", { method: "POST" })).catch(
    () => undefined,
  );
}

export function me() {
  return apiFetch<AuthUser>("/auth/me");
}

export function listShopUsers() {
  return apiFetch<TeamMember[]>("/auth/users");
}

export interface RiderFields {
  outletIds?: number[];
  regionIds?: number[];
  zoneIds?: number[];
}

export function createBranchUser(data: {
  name: string;
  email?: string;
  phone?: string;
  role: UserRole;
  outletId?: number;
  // "link" returns inviteLink to copy or send by WhatsApp instead of emailing.
  delivery?: "email" | "link";
  canDeliver?: boolean;
  // An existing driver this person is: keeps their history.
  driverId?: number;
} & RiderFields) {
  return apiFetch<AuthUser & { devInviteLink?: string; inviteLink?: string }>(
    "/auth/branch-users",
    { method: "POST", body: JSON.stringify(data) },
  );
}

export function acceptInvite(data: { token: string; password: string }) {
  return apiFetch<{ user: AuthUser }>("/auth/accept-invite", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function changePassword(data: { currentPassword: string; newPassword: string }) {
  return apiFetch<{ success: boolean }>("/auth/change-password", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// STF-4: active sessions. `userId` (admin only) lists a colleague's sessions.
// The shop's customer-data access log (admin only).
export function listCustomerDataAccess(page: number, pageSize: number) {
  return apiFetch<PaginatedCustomerDataAccess>(`/customer-data-access?page=${page}&pageSize=${pageSize}`);
}

export function listSessions(userId?: number) {
  return apiFetch<StaffSession[]>(`/auth/sessions${userId ? `?userId=${userId}` : ""}`);
}

export function revokeSession(id: string) {
  return apiFetch<{ success: boolean }>(`/auth/sessions/${id}`, { method: "DELETE" });
}

export function revokeOtherSessions() {
  return apiFetch<{ success: boolean; revoked: number }>("/auth/sessions", { method: "DELETE" });
}

export function forgotPassword(identifier: string) {
  return apiFetch<{ success: boolean; devResetLink?: string }>("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ identifier }),
  });
}

export function resetPassword(data: { token: string; newPassword: string }) {
  return apiFetch<{ success: boolean }>("/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function verifyEmail(token: string) {
  return apiFetch<{ success: boolean }>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function resendVerification() {
  return apiFetch<{ success: boolean; alreadyVerified: boolean; devVerificationLink?: string }>(
    "/auth/resend-verification",
    { method: "POST" },
  );
}

export function updateStaffUser(
  id: number,
  data: {
    name?: string;
    email?: string;
    phone?: string | null;
    role?: UserRole;
    outletId?: number;
    canDeliver?: boolean;
  } & RiderFields,
) {
  return apiFetch<AuthUser>(`/auth/users/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

const teamPost = <T>(path: string, body: object = {}) =>
  apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) });

export function switchStaffUser(id: number, on: boolean) {
  return teamPost<{ success: boolean }>(`/auth/users/${id}/switch-${on ? "on" : "off"}`);
}

export function signOutStaffUser(id: number) {
  return teamPost<{ success: boolean }>(`/auth/users/${id}/sign-out`);
}

export function inviteStaffUser(id: number, delivery: "email" | "link") {
  return teamPost<{ success: boolean; inviteLink?: string; devInviteLink?: string }>(`/auth/users/${id}/invite`, { delivery });
}

export function resetStaffPassword(id: number, delivery: "email" | "link") {
  return teamPost<{ success: boolean; link?: string }>(`/auth/users/${id}/reset-password`, { delivery });
}

export function transferOwnership(userId: number, currentPassword: string) {
  return teamPost<{ success: boolean }>("/auth/ownership", { userId, currentPassword });
}

export function deleteStaffUser(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/auth/users/${id}`, { method: "DELETE" });
}

export function listBranchRoles() {
  return apiFetch<BranchRole[]>("/shop/branch-roles");
}

export function createBranchRole(data: { name: string; permissions: Permission[] }) {
  return apiFetch<BranchRole>("/shop/branch-roles", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateBranchRole(id: number, data: { name?: string; permissions?: Permission[] }) {
  return apiFetch<BranchRole>(`/shop/branch-roles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteBranchRole(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/shop/branch-roles/${id}`, { method: "DELETE" });
}

export function listBranchRoleAssignments() {
  return apiFetch<BranchRoleAssignment[]>("/shop/branch-roles/assignments");
}

export function assignBranchRole(data: { userId: number; outletId: number; branchRoleId: number }) {
  return apiFetch<BranchRoleAssignment>("/shop/branch-roles/assignments", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function unassignBranchRole(userId: number, outletId: number) {
  return apiFetch<{ userId: number; outletId: number; deleted: boolean }>(
    `/shop/branch-roles/assignments/${userId}/${outletId}`,
    { method: "DELETE" },
  );
}

export function getRegions() {
  return apiFetch<RegionsResponse>("/regions");
}

export function listOutlets() {
  return apiFetch<Outlet[]>("/outlets");
}

export function getOutlet(id: number) {
  return apiFetch<Outlet>(`/outlets/${id}`);
}

export interface OutletInput {
  name: string;
  nameAr?: string;
  email?: string;
  whatsapp?: string;
  active?: boolean;
  regionId?: number;
  area?: string;
  phone?: string;
  latitude?: number;
  longitude?: number;
  businessHours?: Partial<BusinessHours>;
  closedOverride?: boolean;
  pickupEnabled?: boolean;
  deliveryEnabled?: boolean;
  deliveryRadiusKm?: number;
}

export function createOutlet(data: OutletInput) {
  return apiFetch<Outlet>("/outlets", { method: "POST", body: JSON.stringify(data) });
}

export function updateOutlet(id: number, data: Partial<OutletInput>) {
  return apiFetch<Outlet>(`/outlets/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteOutlet(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/outlets/${id}`, { method: "DELETE" });
}

// Narrower than updateOutlet — backs the Orders > Branch Status tab, which
// only needs to flip the two accepting-orders toggles and is reachable by
// branch/order_manager, not just admin (see PATCH /outlets/:id/status).
export function updateOutletStatus(
  id: number,
  data: Partial<{ pickupEnabled: boolean; deliveryEnabled: boolean }>,
) {
  return apiFetch<Outlet>(`/outlets/${id}/status`, { method: "PATCH", body: JSON.stringify(data) });
}

export interface DeliveryZoneInput {
  name: string;
  fee: number;
  minOrderAmount?: number;
  isActive?: boolean;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  regionIds?: number[];
}

export function getZoneMappingProposal(outletId: number) {
  return apiFetch<ZoneMappingProposal>(`/outlets/${outletId}/delivery-zones/mapping-proposal`);
}

// Saves the zone's region set AND marks it reviewed.
export function setZoneMapping(outletId: number, zoneId: number, regionIds: number[]) {
  return apiFetch<DeliveryZone>(`/outlets/${outletId}/delivery-zones/${zoneId}/mapping`, {
    method: "PUT",
    body: JSON.stringify({ regionIds }),
  });
}

export function listDeliveryZones(outletId: number) {
  return apiFetch<DeliveryZone[]>(`/outlets/${outletId}/delivery-zones`);
}

export function createDeliveryZone(outletId: number, data: DeliveryZoneInput) {
  return apiFetch<DeliveryZone>(`/outlets/${outletId}/delivery-zones`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateDeliveryZone(outletId: number, zoneId: number, data: Partial<DeliveryZoneInput>) {
  return apiFetch<DeliveryZone>(`/outlets/${outletId}/delivery-zones/${zoneId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteDeliveryZone(outletId: number, zoneId: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/outlets/${outletId}/delivery-zones/${zoneId}`, {
    method: "DELETE",
  });
}

export function renameProductImages(productId: number) {
  return apiFetch<{ renamed: number }>(`/products/${productId}/rename-images`, { method: "POST" });
}

export function listProductTags() {
  return apiFetch<{ name: string; productCount: number }[]>(`/products/tags`);
}

export function checkProductSlug(slug: string, excludeId?: number) {
  const q = new URLSearchParams({ slug });
  if (excludeId) q.set("excludeId", String(excludeId));
  return apiFetch<{ slug: string; available: boolean; suggestion: string | null }>(`/products/slug-check?${q}`);
}

export function getShop() {
  return apiFetch<Shop>("/shop");
}

// Open to every staff role (the full row above is admin and Store manager only).
// One page asks for this from several places at once (top bar, currency, shop
// mode), and everyone at a counter shares one IP limit, so callers within a few
// seconds share one answer. Dropped on a failure, a settings save or a new login.
const BASICS_SHARED_MS = 5_000;
let basics: { at: number; answer: Promise<ShopBasics> } | null = null;

export function forgetShopBasics() {
  basics = null;
}

export function getShopBasics(): Promise<ShopBasics> {
  if (basics && Date.now() - basics.at < BASICS_SHARED_MS) return basics.answer;
  const entry = { at: Date.now(), answer: apiFetch<ShopBasics>("/shop/basics") };
  basics = entry;
  entry.answer.catch(() => {
    if (basics === entry) basics = null;
  });
  return entry.answer;
}

// ---- the shop's own riders: "Send to a rider" (docs/reference/order-offers.md)
export function getRiderState(orderId: number) {
  return apiFetch<RiderState>(`/order-offers/order/${orderId}`);
}
export function listLiveOffers() {
  return apiFetch<LiveOffer[]>("/order-offers");
}
export function sendToRider(data: {
  orderId: number;
  mode: SendMode;
  driverIds?: number[];
  acceptSeconds?: number;
  replace?: boolean;
  overLimit?: boolean;
}) {
  return apiFetch<RiderState>("/order-offers", { method: "POST", body: JSON.stringify(data) });
}
export function riderOrderAction(orderId: number, action: "cancel" | "take-back" | "ready") {
  return felt(apiFetch<RiderState>(`/order-offers/order/${orderId}/${action}`, { method: "POST" }));
}
// ---- the rider's own side. Every one of these can be sent again safely.
// A phone on the road can hang on a dead connection: give up and let the caller retry.
const within = (ms: number) => (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined);
const act = <T>(path: string, body: object = {}) =>
  apiFetch<T>(`/rider/${path}`, { method: "POST", body: JSON.stringify(body), signal: within(20_000) });
export const rider = {
  me: () => apiFetch<RiderMe>("/rider/me", { signal: within(15_000) }),
  setOnline: (online: boolean) => apiFetch<{ isOnline: boolean }>("/rider/online", { method: "PUT", body: JSON.stringify({ online }), signal: within(15_000) }),
  offers: () => apiFetch<RiderOffers>("/rider/offers", { signal: within(10_000) }),
  accept: (offerId: number) => act<{ accepted: true; stopId: number | null }>(`offers/${offerId}/accept`),
  decline: (offerId: number, reason?: string) => act<{ declined: true }>(`offers/${offerId}/decline`, { reason }),
  orders: () => apiFetch<RiderOrder[]>("/rider/orders", { signal: within(15_000) }),
  history: (page: number) => apiFetch<{ more: boolean; items: RiderHistoryItem[] }>(`/rider/history?page=${page}`),
  cash: () => apiFetch<RiderCash>("/rider/cash"),
  pickup: (id: number) => act<{ pickedUp: true }>(`orders/${id}/pickup`),
  handBack: (id: number) => act<{ handedBack: true }>(`orders/${id}/hand-back`),
  sendCode: (id: number) => act<{ sent: { email: boolean; whatsapp: boolean }; expiresInMinutes: number }>(`orders/${id}/code`),
  photo: (id: number, file: File) => {
    const form = new FormData();
    form.append("photo", file);
    return apiFetch<unknown>(`/rider/orders/${id}/photo`, { method: "POST", body: form, signal: within(90_000) });
  },
  // agoSeconds: it happened that long ago, with no signal.
  deliver: (id: number, data: { code?: string; cashCollected?: string; agoSeconds?: number }) => act<{ idempotent?: boolean; cashDiffers?: boolean }>(`orders/${id}/deliver`, data),
  fail: (id: number, reason: string, agoSeconds?: number) => act<unknown>(`orders/${id}/fail`, { reason, ...(agoSeconds ? { agoSeconds } : {}) }),
  locationOn: () => act<{ key: string; seconds: number }>("location"),
  locationOff: () => apiFetch<unknown>("/rider/location", { method: "DELETE", signal: within(15_000) }),
  pushOn: (keys: { endpoint: string; p256dh: string; auth: string }) => apiFetch<{ on: boolean }>("/rider/push", { method: "PUT", body: JSON.stringify(keys) }),
  pushOff: () => apiFetch<{ on: boolean }>("/rider/push", { method: "DELETE" }),
  pushTest: () => act<{ sent: boolean }>("push/test"),
};
// New-order notifications on the phone of whoever works on orders.
export const staffPush = {
  key: () => apiFetch<{ key: string | null }>("/push"),
  pushOn: (keys: { endpoint: string; p256dh: string; auth: string }) => apiFetch<{ on: boolean }>("/push", { method: "PUT", body: JSON.stringify(keys) }),
  pushOff: () => apiFetch<{ on: boolean }>("/push", { method: "DELETE" }),
  pushTest: () => apiFetch<{ sent: boolean }>("/push/test", { method: "POST" }),
};
// The person's own alerts, on every device they use, and this phone's address for them.
export const alerts = {
  get: () => apiFetch<AlertSettings>("/alerts", { signal: within(15_000) }),
  choose: (data: { off?: AlertTopic[]; muteMinutes?: number }) => apiFetch<AlertChoices>("/alerts", { method: "PUT", body: JSON.stringify(data) }),
  deviceOn: (device: { platform: "android" | "ios"; address: string; test?: boolean }) => apiFetch<unknown>("/alerts/device", { method: "PUT", body: JSON.stringify(device) }),
  deviceOff: () => apiFetch<unknown>("/alerts/device", { method: "DELETE" }),
  test: () => apiFetch<{ sent: boolean }>("/alerts/test", { method: "POST" }),
};
export const confirmPassword = (currentPassword: string) => apiFetch<unknown>("/auth/confirm-password", { method: "POST", body: JSON.stringify({ currentPassword }) });
export const ridersOnTheWay = (outletId?: number | null) => apiFetch<RiderOnTheWay[]>(`/order-offers/on-the-way${outletId ? `?outletId=${outletId}` : ""}`);

export function getRiderSettings(outletId?: number) {
  return apiFetch<RiderSettingsAnswer>(`/rider-settings${outletId ? `?outletId=${outletId}` : ""}`);
}
export function updateRiderSettings(data: { [K in keyof RiderSettings]?: RiderSettings[K] | null }, outletId?: number) {
  return apiFetch<RiderSettingsAnswer>(`/rider-settings${outletId ? `?outletId=${outletId}` : ""}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

// A new shop's "Get ready to open" list. Every tick is worked out by the server.
export function getReadyList() {
  return apiFetch<ReadyList>("/shop/get-ready");
}
export function hideReadyList() {
  return apiFetch<ReadyList>("/shop/get-ready/hide", { method: "POST" }).finally(forgetShopBasics);
}

export function getPublishReadiness() {
  return apiFetch<PublishReadiness>("/shop/publish-readiness");
}

export function updateShop(
  data: Partial<Omit<Shop, "id" | "subdomain" | "defaultDeliveryFee" | "taxRate">> & {
    defaultDeliveryFee?: number;
    taxRate?: number;
  },
) {
  return apiFetch<Shop>("/shop", { method: "PATCH", body: JSON.stringify(data) }).finally(forgetShopBasics);
}

// F9: Google Maps errors reported by this shop's own storefront visitors (a
// referrer or billing problem on a custom domain never shows in the admin).
export function getBillingSubscription() {
  return apiFetch<BillingSubscription>("/billing/subscription");
}

export function getBillingUsage() {
  return apiFetch<BillingUsage>("/billing/usage");
}

// Requital charging the shop (docs/reference/billing.md). Every call but the banner is a
// 404 with code "billing_off" while that is switched off.
const billingPost = <T>(path: string, data: object = {}) =>
  apiFetch<T>(`/billing/${path}`, { method: "POST", body: JSON.stringify(data) });
export const billing = {
  banner: () => apiFetch<BillingBanner>("/billing/banner"),
  overview: () => apiFetch<BillingOverview>("/billing"),
  card: () => apiFetch<{ card: BillingCardInfo | null }>("/billing/card"),
  saveDetails: (data: BillingDetailsInput) =>
    apiFetch<BillingDetails>("/billing/details", { method: "PUT", body: JSON.stringify(data) }),
  checkout: (planPriceId: number, acknowledgeLeavingLegacy: boolean) =>
    billingPost<{ url: string }>("checkout", { planPriceId, acknowledgeLeavingLegacy }),
  preview: (planPriceId: number) => billingPost<BillingChangePreview>("change/preview", { planPriceId }),
  change: (data: { planPriceId: number; prorationDate?: number; expectedTotal?: number }) =>
    billingPost<{ result: "done" } | { result: "pay"; url: string | null }>("change", data),
  undoChange: () => billingPost<{ result: "done" }>("change/undo"),
  cancel: (reason?: string) => billingPost<{ result: "done" }>("cancel", reason ? { reason } : {}),
  undoCancel: () => billingPost<{ result: "done" }>("cancel/undo"),
  pay: () => billingPost<{ url: string }>("pay"),
  changeCard: () => billingPost<{ url: string }>("card"),
  invoice: (id: number) => billingPost<{ url: string }>(`invoices/${id}/link`),
  refresh: () => billingPost<{ result: string }>("refresh"),
};

export function getShopDomain() {
  return apiFetch<ShopDomainConfig>("/shop/domain");
}

export function updateShopDomain(
  data: { type: "subdomain" } | { type: "custom"; customDomain: string },
) {
  return apiFetch<ShopDomainConfig>("/shop/domain", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// Runs the DNS-TXT ownership check for the shop's current custom-domain claim
// right now (Settings > Domain's "Verify now"). Throws ApiError with status 409
// when the domain has been verified by another account.
export function verifyShopDomain() {
  return apiFetch<VerifyDomainResult>("/shop/domain/verify", { method: "POST" });
}

export function getSendingDomain() {
  return apiFetch<{ sendingDomain: SendingDomain | null }>("/shop/sending-domain");
}

export function putSendingDomain(domain: string) {
  return apiFetch<SendingDomain>("/shop/sending-domain", {
    method: "PUT",
    body: JSON.stringify({ domain }),
  });
}

export function verifySendingDomain() {
  return apiFetch<VerifySendingDomainResult>("/shop/sending-domain/verify", { method: "POST" });
}

export function deleteSendingDomain() {
  return apiFetch<{ removed: boolean }>("/shop/sending-domain", { method: "DELETE" });
}

export function uploadShopLogo(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/shop/upload", { method: "POST", body: formData });
}

export function getTheme() {
  return apiFetch<ThemeSettings>("/theme");
}

export function updateTheme(data: Partial<Omit<ThemeSettings, "shopId" | "updatedAt">>) {
  return apiFetch<ThemeSettings>("/theme", { method: "PATCH", body: JSON.stringify(data) });
}

export function uploadThemeImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/theme/upload", { method: "POST", body: formData });
}

// --- New visual theme builder (deliberately separate `/themes` endpoints —
// see backend/src/themes/themes.controller.ts's own header comment for why
// this doesn't reuse the legacy `/theme` singular routes above). ---

// Promises an earlier template put in the live theme that nobody checked.
export interface StarterClaims {
  themeId: number | null;
  claims: { id: string; text: string; where: string }[];
}
export function getStarterClaims() {
  return apiFetch<StarterClaims>("/themes/starter-claims");
}
export function answerStarterClaim(themeId: number, part: string, answer: "remove" | "keep") {
  return apiFetch<StarterClaims>(`/themes/${themeId}/starter-claims`, {
    method: "POST",
    body: JSON.stringify({ part, answer }),
  });
}

export function listThemes() {
  return apiFetch<ThemeListItem[]>("/themes");
}

// Named getThemeBuilder, not getTheme, to avoid clobbering the legacy
// singular getTheme() above — same theme/themes naming split as the backend.
export function getThemeBuilder(id: number) {
  return apiFetch<Theme>(`/themes/${id}`);
}

export function createTheme(data: { name: string; duplicateFromId?: number; fromTemplate?: string }) {
  return apiFetch<Theme>("/themes", { method: "POST", body: JSON.stringify(data) });
}

// Phase G0 — the built-in starter templates for the library picker (preview
// metadata only; the full config only ever exists server-side).
export function listThemeTemplates() {
  return apiFetch<ThemeTemplateMeta[]>("/themes/templates");
}

// baseRevision: the copy this edit started from. When the theme has moved on since (another window),
// the server answers 409 and nothing is written.
export function updateThemeDraft(id: number, data: { name?: string; config?: ThemeConfig; baseRevision?: number }) {
  return apiFetch<Theme>(`/themes/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function publishTheme(id: number, baseRevision?: number) {
  return apiFetch<Theme>(`/themes/${id}/publish`, { method: "POST", body: JSON.stringify({ baseRevision }) });
}

/** How this theme would look with a template's design and the shop's own content. Saves nothing. */
export function previewThemeTemplate(id: number, template: string, config: ThemeConfig) {
  return apiFetch<{ config: ThemeConfig }>(`/themes/${id}/template-preview`, { method: "POST", body: JSON.stringify({ template, config }) });
}

export function listThemeVersions(id: number) {
  return apiFetch<ThemeVersionItem[]>(`/themes/${id}/versions`);
}

export function getThemeVersion(id: number, versionId: number) {
  return apiFetch<{ id: number; publishedAt: string; config: ThemeConfig }>(`/themes/${id}/versions/${versionId}`);
}

export function deleteTheme(id: number) {
  return apiFetch<{ success: boolean }>(`/themes/${id}`, { method: "DELETE" });
}

// Session-cookie migration (security audit finding #1), phase 2 —
// PreviewFrame.tsx used to embed this staff member's own real access token
// (read straight out of localStorage) in the storefront preview iframe's
// URL. It's an httpOnly cookie now and can't be read into a URL at all, so
// this mints a separate, narrow, short-lived theme_preview token instead —
// see ThemesService.issuePreviewToken's own comment for the full reasoning.
export function getThemePreviewToken(id: number) {
  return apiFetch<{ previewToken: string }>(`/themes/${id}/preview-token`, {
    method: "POST",
  });
}

// --- Menu (Phase C) — the storefront top bar's merchant-configured nav. ---

export function listMenuItems() {
  return apiFetch<MenuItem[]>("/menu-items");
}

export interface MenuColumnLinkInput {
  label: string;
  linkType: MenuColumnLinkType;
  collectionId?: number;
  productId?: number;
  customUrl?: string;
  featured?: boolean;
  sortOrder: number;
}

export interface MenuColumnInput {
  title: string;
  sortOrder: number;
  links: MenuColumnLinkInput[];
}

// "Hide links to empty collections", and which collections in the menu are empty now.
export interface MenuSettings {
  hideEmptyMenuLinks: boolean;
  emptyCollectionIds: number[];
}
export function getMenuSettings() {
  return apiFetch<MenuSettings>("/menu-items/settings");
}
export function updateMenuSettings(hideEmptyMenuLinks: boolean) {
  return apiFetch<MenuSettings>("/menu-items/settings", { method: "PATCH", body: JSON.stringify({ hideEmptyMenuLinks }) });
}

export interface MenuItemInput {
  label: string;
  type: MenuItemType;
  collectionId?: number;
  collections?: { collectionId: number; sortOrder: number }[];
  columns?: MenuColumnInput[];
  displayOrder?: number;
  style?: MenuItemStyle;
}

export function createMenuItem(data: MenuItemInput) {
  return apiFetch<MenuItem>("/menu-items", { method: "POST", body: JSON.stringify(data) });
}

export function updateMenuItem(id: number, data: Partial<MenuItemInput>) {
  return apiFetch<MenuItem>(`/menu-items/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteMenuItem(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/menu-items/${id}`, { method: "DELETE" });
}

export function reorderMenuItems(ids: number[]) {
  return apiFetch<MenuItem[]>("/menu-items/reorder", { method: "PATCH", body: JSON.stringify({ ids }) });
}

export function getSeo() {
  return apiFetch<SeoSettings>("/seo");
}

export function updateSeo(data: Partial<Omit<SeoSettings, "shopId">>) {
  return apiFetch<SeoSettings>("/seo", { method: "PATCH", body: JSON.stringify(data) });
}

export function uploadSeoImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/seo/upload", { method: "POST", body: formData });
}

export function getPolicyPages() {
  return apiFetch<PolicyPage[]>("/shop/policy-pages");
}

export function updatePolicyPage(
  type: PolicyPageType,
  content: string,
  listing?: { metaTitle: string; metaDescription: string },
) {
  return apiFetch<PolicyPage>(`/shop/policy-pages/${type}`, {
    method: "PATCH",
    body: JSON.stringify({ content, ...listing }),
  });
}

export function getPaymentSettings() {
  return apiFetch<PaymentProviderSettings[]>("/payment-settings");
}

export function updatePaymentProvider(
  provider: string,
  data: { enabled?: boolean; credentials?: Record<string, string> },
) {
  return apiFetch<PaymentProviderSettings[]>(`/payment-settings/${provider}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// Nomod (Hosted Checkout). None of these ever returns a key or a signing secret.
export function nomodWebhookUrl() {
  return apiFetch<{ webhookPath: string }>("/payment-settings/nomod/webhook-url", { method: "POST" });
}

export function nomodRotateWebhookUrl() {
  return apiFetch<{ webhookPath: string }>("/payment-settings/nomod/webhook-url/rotate", { method: "POST" });
}

export function nomodTestConnection() {
  return apiFetch<{ ok: boolean; rejected?: boolean; message: string }>("/payment-settings/nomod/test-connection", {
    method: "POST",
  });
}

export function stripeTestConnection() {
  return apiFetch<{ ok: boolean; rejected?: boolean; message: string }>("/payment-settings/stripe/test-connection", {
    method: "POST",
  });
}

export function getNomodPending(minutes = 15) {
  return apiFetch<NomodPendingCheckout[]>(`/payment-settings/nomod/pending?minutes=${minutes}`);
}

export function recheckNomodCheckout(id: number) {
  return apiFetch<{ outcome: string }>(`/payment-settings/nomod/pending/${id}/recheck`, { method: "POST" });
}

// MKT-4 analytics & pixels. The Meta token is write-only: send it to set or
// replace it (null clears it); it is never returned.
export function getAnalyticsSettings() {
  return apiFetch<AnalyticsSettings>("/analytics-settings");
}

export function updateAnalyticsSettings(data: AnalyticsSettingsUpdate) {
  return apiFetch<AnalyticsSettings>("/analytics-settings", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// MKT-14: orders and revenue by source / medium / campaign.
export function getAttributionReport(filters: ReportsFilters, model: AttributionModel) {
  const query = reportsFilterQuery(filters);
  query.set("model", model);
  return apiFetch<AttributionReport>(`/reports/attribution?${query.toString()}`);
}

export function getWhatsAppSettings() {
  return apiFetch<WhatsAppSettings>("/whatsapp-settings");
}

export function setWhatsAppCredentials(data: { phoneNumberId: string; accessToken: string }) {
  return apiFetch<WhatsAppSettings>("/whatsapp-settings", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function clearWhatsAppCredentials() {
  return apiFetch<WhatsAppSettings>("/whatsapp-settings", { method: "DELETE" });
}

// Harmless Graph API read of the saved Phone Number ID (sends no message).
export function testWhatsAppConnection() {
  return apiFetch<WhatsAppConnectionTest>("/whatsapp-settings/test-connection", { method: "POST" });
}

// Sends a real WhatsApp message via this shop's own configured credentials,
// so a merchant can verify them without waiting for a real order.
export function getWhatsAppOrderConfirmation() {
  return apiFetch<WhatsAppOrderConfirmationSettings>("/whatsapp-settings/order-confirmation");
}

export function updateWhatsAppOrderConfirmation(
  data: Partial<
    Pick<
      WhatsAppOrderConfirmationSettings,
      "enabled" | "templateName" | "templateLanguage" | "templateNameAr" | "templateLanguageAr"
    >
  >,
) {
  return apiFetch<WhatsAppOrderConfirmationSettings>("/whatsapp-settings/order-confirmation", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function sendWhatsAppTestConfirmation(phoneNumber: string, language: "en" | "ar") {
  return apiFetch<{ sent: true; templateName: string; language: string }>("/whatsapp-settings/test-confirmation", {
    method: "POST",
    body: JSON.stringify({ phoneNumber, language }),
  });
}

export function sendWhatsAppTestMessage(phoneNumber: string) {
  return apiFetch<{ sent: boolean }>("/whatsapp-settings/test", {
    method: "POST",
    body: JSON.stringify({ phoneNumber }),
  });
}

async function thenRecount<T>(work: Promise<T>): Promise<T> {
  const done = await work;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ORDERS_CHANGED));
  return done;
}

// In the phone app: a short tap under the finger once it is really done.
const felt = <T>(work: Promise<T>) =>
  work.then((done) => {
    buzz();
    return done;
  });

export interface ListOrdersParams {
  page?: number;
  pageSize?: number;
  status?: OrderStatus;
  statuses?: OrderStatus[];
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  // Admin-only ("all branches" is just omitting this); a branch account is
  // always forced to its own outlet server-side regardless of this value.
  outletId?: number;
  // Comma-joined like `statuses`; empty or absent = every source.
  sources?: OrderSource[];
  sort?: OrderListSort;
  // Linked Udora shop ids (the Source filter's Udora sub-options).
  udoraShops?: number[];
  // Delivered at or after this instant (ISO), whenever they were placed.
  deliveredSince?: string;
  // Leaves out marketplace orders whose time to accept has passed.
  acceptable?: boolean;
}

export function listOrders(params: ListOrdersParams = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    // Array.toString() comma-joins, matching the backend's ?statuses=a,b format.
    if (value && (!Array.isArray(value) || value.length)) query.set(key, String(value));
  }
  return apiFetch<PaginatedOrders>(`/orders?${query.toString()}`);
}

export function getOrder(id: number) {
  return apiFetch<Order>(`/orders/${id}`);
}

export function getOrderHistory(id: number) {
  return apiFetch<OrderHistoryEntry[]>(`/orders/${id}/history`);
}

export function updateOrderStatus(id: number, status: OrderStatus) {
  return felt(
    thenRecount(
      withUnpaidCheck(
        () =>
          apiFetch<Order>(`/orders/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status }),
          }),
        allowUnpaidOrders,
      ),
    ),
  );
}

// Go on with orders that should have been paid online. See lib/unpaid-check.ts.
export function allowUnpaidOrders(orderIds: number[], reason: string) {
  return apiFetch<{ allowed: number[] }>("/orders/unpaid-ok", {
    method: "POST",
    body: JSON.stringify({ orderIds, reason }),
  });
}

// Orders that can't legally make this jump (per the same state machine
// single-order updateStatus enforces) are skipped, not forced — see
// `results` for which ids succeeded/failed and why.
export interface GlobalSearchResult {
  products: { id: number; name: string; sku: string; price: string; thumbnail: string }[];
  orders: { id: number; shopOrderNumber: number; customerName: string; status: string; total: string }[];
  customers: { id: number; name: string; phone: string; email: string | null }[];
}

export function globalSearch(q: string) {
  return apiFetch<GlobalSearchResult>(`/search?q=${encodeURIComponent(q)}`);
}

export function bulkUpdateOrderStatus(orderIds: number[], status: OrderStatus) {
  return thenRecount(
    withUnpaidCheckBulk(
      (ids) =>
        apiFetch<BulkResult>("/orders/bulk-status", {
          method: "PATCH",
          body: JSON.stringify({ orderIds: ids, status }),
        }),
      orderIds,
      allowUnpaidOrders,
    ),
  );
}

// Full desired item list, not a patch — see UpdateOrderItemsDto on the
// backend. `discountDropped` on the response means an attached discount no
// longer qualified against the edited items/subtotal and was removed.
// `ingredientStockWarnings` lists BOM ingredient names whose outlet stock
// went negative from this edit's quantity increase — the save still
// succeeds (never blocked), this is warning-only.
export function updateOrderItems(
  id: number,
  items: { productId: number; variantId?: number; quantity: number }[],
) {
  return apiFetch<Order & { discountDropped: boolean; ingredientStockWarnings: string[] }>(`/orders/${id}/items`, {
    method: "PATCH",
    body: JSON.stringify({ items }),
  });
}

export function addOrderNote(id: number, note: string) {
  return apiFetch<OrderNote>(`/orders/${id}/notes`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

// `alsoCancelInShopify` exists only for an order a connected Shopify store sent
// (default off): Shopify cancels it too, with no refund and its default restock.
export function cancelOrder(
  id: number,
  opts: {
    alsoCancelInShopify?: boolean;
    // Udora's refusal reason, sent only while the shop's Udora write-back is on.
    udoraRefuse?: { reason: number; reasonText?: string; commentClient?: string };
  } = {},
) {
  const body: Record<string, unknown> = {};
  if (opts.alsoCancelInShopify) body.alsoCancelInShopify = true;
  if (opts.udoraRefuse) {
    body.udoraRefuseReason = opts.udoraRefuse.reason;
    if (opts.udoraRefuse.reasonText) body.udoraRefuseText = opts.udoraRefuse.reasonText;
    if (opts.udoraRefuse.commentClient) body.udoraCommentClient = opts.udoraRefuse.commentClient;
  }
  return thenRecount(apiFetch<Order>(`/orders/${id}/cancel`, {
    method: "POST",
    ...(Object.keys(body).length > 0 ? { body: JSON.stringify(body) } : {}),
  }));
}

export function collectCash(id: number) {
  return apiFetch<Order>(`/orders/${id}/collect-cash`, { method: "POST" });
}

// ---- how many orders a shop takes, and when (docs/reference/order-limits.md)
export function getOrderLimits() {
  return apiFetch<OrderLimits>("/shop/fulfilment-limits");
}
export function saveOrderLimits(data: { outletId?: number } & Record<Way, LimitValues>) {
  return apiFetch<OrderLimits>("/shop/fulfilment-limits", { method: "PUT", body: JSON.stringify(data) }).finally(forgetShopBasics);
}
export function saveSpecialDay(data: SpecialDayInput) {
  return apiFetch<OrderLimits>("/shop/fulfilment-limits/days", { method: "PUT", body: JSON.stringify(data) }).finally(forgetShopBasics);
}
export function removeSpecialDay(day: string, outletId: number | null) {
  return apiFetch<OrderLimits>(`/shop/fulfilment-limits/days/${day}${outletId ? `?outletId=${outletId}` : ""}`, { method: "DELETE" }).finally(forgetShopBasics);
}
export function getFullness(outletId: number, from?: string, days = 14) {
  return apiFetch<FullnessAnswer>(`/shop/fulfilment-limits/overview?${new URLSearchParams({ outletId: String(outletId), days: String(days), ...(from ? { from } : {}) })}`);
}
export function checkOrderLimits(input: { outletId: number; orderType: Way; day?: string; slot?: string }) {
  const query = new URLSearchParams({ outletId: String(input.outletId), orderType: input.orderType });
  if (input.day) query.set("day", input.day);
  if (input.slot) query.set("slot", input.slot);
  return apiFetch<{ problems: LimitProblem[] }>(`/shop/fulfilment-limits/check?${query}`);
}
export function moveOrder(id: number, data: { deliveryDate: string; deliveryTimeSlot: string; allowOverLimit?: boolean; tellCustomer?: boolean }) {
  return apiFetch<{ ok: true; told?: "sent" | "no_email" | "not_ours" | "failed" }>(`/orders/${id}/schedule`, { method: "PATCH", body: JSON.stringify(data) });
}
// A 409 that only asks "are you sure": staff may go over a limit.
export const isOverLimit = (err: unknown): err is ApiError => err instanceof ApiError && err.code === "over_limit";

export function updateOrderDeliveryFee(id: number, deliveryFee: number) {
  return apiFetch<Order>(`/orders/${id}/delivery-fee`, {
    method: "PATCH",
    body: JSON.stringify({ deliveryFee }),
  });
}

export function getOrderReturns(orderId: number) {
  return apiFetch<OrderReturn[]>(`/orders/${orderId}/returns`);
}

// Sends a refund the gateway refused again, with the key it was first sent with.
export function retryProviderRefund(orderId: number, returnId: number) {
  return apiFetch<OrderReturn>(`/orders/${orderId}/returns/${returnId}/retry-provider-refund`, { method: "POST" });
}

// The refund was done in the gateway's own dashboard, or in cash: record it, send nothing.
export function markRefunded(orderId: number, returnId: number, note: string) {
  return apiFetch<OrderReturn>(`/orders/${orderId}/returns/${returnId}/mark-refunded`, { method: "POST", body: JSON.stringify({ note }) });
}

// What is owed back because the order now costs less than was paid (edited or cancelled).
export function getMoneyBack(orderId: number) {
  return apiFetch<MoneyBack>(`/orders/${orderId}/money-back`);
}

export function giveMoneyBack(orderId: number, input: { amount: string; how: "gateway" | "by_hand"; note?: string }) {
  return apiFetch<MoneyBack>(`/orders/${orderId}/money-back`, { method: "POST", body: JSON.stringify(input) });
}

export function createOrderReturn(
  orderId: number,
  input: {
    items: { orderItemId: number; quantity: number }[];
    reason: OrderReturn["reason"];
    restock?: boolean;
    refundAmount?: number;
    refundTo?: "original" | "store_credit";
  },
) {
  return apiFetch<OrderReturn>(`/orders/${orderId}/returns`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listInvoicesForOrder(orderId: number) {
  return apiFetch<Invoice[]>(`/invoices?orderId=${orderId}`);
}

export function generateInvoice(orderId: number, type: InvoiceType) {
  return apiFetch<Invoice>("/invoices", {
    method: "POST",
    body: JSON.stringify({ orderId, type }),
  });
}

export function getInvoiceHtml(id: number) {
  return apiFetchText(`/invoices/${id}/pdf`);
}

export function listCreditNotesForOrder(orderId: number) {
  return apiFetch<CreditNote[]>(`/credit-notes?orderId=${orderId}`);
}

export function issueCreditNote(input: {
  orderId: number;
  reason: CreditNoteReason;
  returnId?: number;
}) {
  return apiFetch<CreditNote>("/credit-notes", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getCreditNoteHtml(id: number) {
  return apiFetchText(`/credit-notes/${id}/pdf`);
}

export function generatePaymentLink(orderId: number) {
  return apiFetch<{ url: string; token: string; expiresAt: string }>(
    `/orders/${orderId}/payment-link`,
    { method: "POST" },
  );
}

// outletId picks whose stock counts to attach to each product (see
// Product.stockQuantity) — omit it and every product comes back with null
// stock figures rather than a shop-wide number that no longer exists.
export function listProducts(outletId?: number) {
  const query = outletId ? `?outletId=${outletId}` : "";
  return apiFetch<Product[]>(`/products${query}`);
}

// One page of the shop's products (server-side pagination, shop-scoped, ordered by
// id). `search` matches name, SKU or barcode; `collectionId` the hand-assigned
// collection links. pageSize is capped at 100 by the server.
export function listProductsPage(params: {
  page: number;
  pageSize: number;
  outletId?: number;
  collectionId?: number;
  search?: string;
  tag?: string;
}) {
  const q = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
  if (params.tag?.trim()) q.set("tag", params.tag.trim());
  if (params.outletId) q.set("outletId", String(params.outletId));
  if (params.collectionId) q.set("collectionId", String(params.collectionId));
  if (params.search?.trim()) q.set("search", params.search.trim());
  return apiFetch<PaginatedProducts>(`/products?${q.toString()}`);
}

export function adjustStock(
  adjustments: { productId: number; variantId?: number; delta: number }[],
  outletId?: number,
) {
  return apiFetch<{
    products: { productId: number; stockQuantity: number }[];
    variants: { variantId: number; stockQuantity: number }[];
  }>("/products/stock/bulk-adjust", {
    method: "PATCH",
    body: JSON.stringify({ outletId, adjustments }),
  });
}

interface StockSnapshot {
  products?: { outletId: number; productId: number; stockQuantity: number }[];
  variants?: { outletId: number; variantId: number; stockQuantity: number }[];
  ingredients?: { outletId: number; ingredientId: number; stockQuantity: number }[];
}

// productId (+ optional variantId) OR ingredientId — exactly one, never
// both, enforced server-side (see ProductsService.assertStockTarget).
export function transferStock(data: {
  productId?: number;
  variantId?: number;
  ingredientId?: number;
  fromOutletId: number;
  toOutletId: number;
  quantity: number;
  note?: string;
}) {
  return apiFetch<StockSnapshot>("/products/stock/transfer", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function adjustStockWithReason(data: {
  productId?: number;
  variantId?: number;
  ingredientId?: number;
  outletId?: number;
  delta: number;
  reason: AdjustmentReason;
  note?: string;
}) {
  return apiFetch<StockSnapshot>("/products/stock/adjust", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function setLowStockThreshold(data: {
  productId?: number;
  variantId?: number;
  ingredientId?: number;
  outletId?: number;
  lowStockThreshold: number | null;
}) {
  return apiFetch<StockSnapshot>("/products/stock/threshold", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function listAuditLog(params: {
  // One kind, or several separated by commas.
  entityType?: string;
  // Whole days where the shop is, both included ("2026-02-14").
  from?: string;
  to?: string;
  actorUserId?: number;
  // A system, driver or marketplace actor has no user: filter by its label.
  actorLabel?: string;
  page?: number;
  pageSize?: number;
} = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const query = search.toString();
  return apiFetch<PaginatedAuditLog>(`/audit-log${query ? `?${query}` : ""}`);
}

export function listAuditLogActors() {
  return apiFetch<{ id: number | null; name: string }[]>("/audit-log/actors");
}

export function listFailedJobs() {
  return apiFetch<FailedJob[]>("/jobs/failed");
}

export function retryFailedJob(id: number) {
  return apiFetch<void>(`/jobs/${id}/retry`, { method: "POST" });
}

export function dismissFailedJob(id: number) {
  return apiFetch<void>(`/jobs/${id}`, { method: "DELETE" });
}

export function listStockMovements(params: {
  productId?: number;
  variantId?: number;
  ingredientId?: number;
  outletId?: number;
  type?: StockMovementType;
  page?: number;
  pageSize?: number;
} = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const query = search.toString();
  return apiFetch<PaginatedStockMovements>(`/products/stock/movements${query ? `?${query}` : ""}`);
}

export interface IngredientInput {
  name: string;
  unit: string;
  trackInventory?: boolean;
  image?: string | null;
  description?: string | null;
  costPerUnit?: number | null;
  supplier?: string | null;
  categoryId?: number | null;
}

export function listIngredients(outletId?: number, categoryId?: number) {
  const search = new URLSearchParams();
  if (outletId) search.set("outletId", String(outletId));
  if (categoryId) search.set("categoryId", String(categoryId));
  const query = search.toString();
  return apiFetch<Ingredient[]>(`/shop/ingredients${query ? `?${query}` : ""}`);
}

export function createIngredient(data: IngredientInput) {
  return apiFetch<Ingredient>("/shop/ingredients", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateIngredient(id: number, data: Partial<IngredientInput>) {
  return apiFetch<Ingredient>(`/shop/ingredients/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteIngredient(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/shop/ingredients/${id}`, {
    method: "DELETE",
  });
}

export function uploadIngredientImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/shop/ingredients/upload", {
    method: "POST",
    body: formData,
  });
}

export function listIngredientCategories() {
  return apiFetch<IngredientCategory[]>("/shop/ingredient-categories");
}

export function createIngredientCategory(name: string) {
  return apiFetch<IngredientCategory>("/shop/ingredient-categories", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function updateIngredientCategory(id: number, name: string) {
  return apiFetch<IngredientCategory>(`/shop/ingredient-categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export function deleteIngredientCategory(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/shop/ingredient-categories/${id}`, {
    method: "DELETE",
  });
}

export function previewImportIngredients(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<ImportPreviewResult>("/shop/ingredients/import/preview", { method: "POST", body: formData });
}

export function confirmImportIngredients(file: File, outletId?: number) {
  const formData = new FormData();
  formData.append("file", file);
  const query = outletId ? `?outletId=${outletId}` : "";
  return apiFetch<ImportConfirmResult>(`/shop/ingredients/import/confirm${query}`, { method: "POST", body: formData });
}

export function createProduct(data: ProductInput) {
  return apiFetch<Product>("/products", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateProduct(id: number, data: Partial<ProductInput>) {
  return apiFetch<Product>(`/products/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// Separate from updateProduct/PATCH /products/:id, which is admin-only —
// this one endpoint stays open to branch users (their outlet's day-to-day
// availability call), and its DTO server-side accepts nothing but `status`
// so a branch request can't smuggle a name/price change through it.
export function updateProductAvailability(id: number, status: string) {
  return apiFetch<Product>(`/products/${id}/availability`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

// allOutlets attaches a per-outlet stock breakdown (product- and, if
// variants exist, variant-level) instead of the single `outletId` figure —
// used by the edit form's inventory table, which needs every outlet's
// quantity at once.
export function getProduct(id: number, options: { outletId?: number; allOutlets?: boolean } = {}) {
  const params = new URLSearchParams();
  if (options.outletId) params.set("outletId", String(options.outletId));
  if (options.allOutlets) params.set("allOutlets", "true");
  const query = params.toString();
  return apiFetch<Product>(`/products/${id}${query ? `?${query}` : ""}`);
}

export function deleteProduct(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/products/${id}`, {
    method: "DELETE",
  });
}

export function bulkUpdateProductStatus(productIds: number[], status: string) {
  return apiFetch<{ updated: number; requested: number }>("/products/bulk-status", {
    method: "PATCH",
    body: JSON.stringify({ productIds, status }),
  });
}

export interface BulkResultRow {
  id?: number;
  orderId?: number;
  success: boolean;
  error?: string;
  code?: string;
}
export interface BulkResult {
  results: BulkResultRow[];
  succeeded: number;
}

export function bulkDeleteProducts(productIds: number[]) {
  return apiFetch<BulkResult>("/products/bulk-delete", {
    method: "DELETE",
    body: JSON.stringify({ productIds }),
  });
}

export interface BulkPriceResultRow {
  id: number;
  name: string;
  oldPrice: string | null;
  newPrice?: string;
  success: boolean;
  error?: string;
}
export interface BulkPriceResult {
  results: BulkPriceResultRow[];
  succeeded: number;
}

export function bulkUpdateProductPrice(data: {
  productIds: number[];
  field: "price" | "compareAtPrice";
  mode: "percentage" | "fixed";
  value: number;
}) {
  return apiFetch<BulkPriceResult>("/products/bulk-price", {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// Deep-copies everything but sku/barcode/slug (regenerated to avoid unique
// collisions) and stock (a copy always starts untracked/zero) — lands as
// status "Unavailable" (shown as "Draft") so it never goes live by accident.
export function duplicateProduct(id: number) {
  return apiFetch<Product>(`/products/${id}/duplicate`, {
    method: "POST",
  });
}

export async function uploadProductImage(file: File) {
  const formData = new FormData();
  // A photo straight from a phone is several megabytes.
  formData.append("file", isApp() ? await smallerProductPhoto(file) : file);
  return apiFetch<{ url: string }>("/products/upload", {
    method: "POST",
    body: formData,
  });
}

// Confirm re-submits the same File the merchant already picked (rather than
// a preview id) — see backend ProductsService.confirmImportProducts for why
// this pair is stateless.
export function previewImportProducts(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<ImportPreviewResult>("/products/import/preview", { method: "POST", body: formData });
}

export function confirmImportProducts(file: File, outletId?: number) {
  const formData = new FormData();
  formData.append("file", file);
  const query = outletId ? `?outletId=${outletId}` : "";
  return apiFetch<ImportConfirmResult>(`/products/import/confirm${query}`, { method: "POST", body: formData });
}

// ONB-1: the Shopify column mapper on the same stateless preview/confirm pair.
// Confirm re-uploads the file and the server re-parses and re-validates it.
function shopifyImportQuery(options: ShopifyImportOptions) {
  const qs = new URLSearchParams({ source: options.source ?? "shopify", onExisting: options.onExisting });
  if (options.copyImages) qs.set("copyImages", "true");
  if (options.collectionId) qs.set("collectionId", String(options.collectionId));
  if (options.outletId) qs.set("outletId", String(options.outletId));
  return qs.toString();
}

export function previewShopifyImport(file: File, options: ShopifyImportOptions) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<ShopifyImportReport>(`/products/import/preview?${shopifyImportQuery(options)}`, {
    method: "POST",
    body: formData,
  });
}

export function confirmShopifyImport(file: File, options: ShopifyImportOptions) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ created: number; updated: number; skipped: number; errors: number; report: ShopifyImportReport }>(
    `/products/import/confirm?${shopifyImportQuery(options)}`,
    { method: "POST", body: formData },
  );
}

// ONB-1: collections and customers import. Same stateless pair: confirm
// re-uploads the file and the server re-plans from the bytes.
function importForm(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return formData;
}
export function previewCollectionImport(file: File, onExisting: "update" | "skip") {
  return apiFetch<CollectionImportReport>(`/collections/import/preview?onExisting=${onExisting}`, {
    method: "POST",
    body: importForm(file),
  });
}
export function confirmCollectionImport(file: File, onExisting: "update" | "skip") {
  return apiFetch<{ created: number; updated: number; skipped: number; errors: number; report: CollectionImportReport }>(
    `/collections/import/confirm?onExisting=${onExisting}`,
    { method: "POST", body: importForm(file) },
  );
}
export function previewCustomerImport(file: File, onExisting: "update" | "skip") {
  return apiFetch<CustomerImportReport>(`/customers/import/preview?onExisting=${onExisting}`, {
    method: "POST",
    body: importForm(file),
  });
}
export function confirmCustomerImport(file: File, onExisting: "update" | "skip") {
  return apiFetch<{
    created: number;
    updated: number;
    skipped: number;
    conflicts: number;
    errors: number;
    report: CustomerImportReport;
  }>(`/customers/import/confirm?onExisting=${onExisting}`, { method: "POST", body: importForm(file) });
}

// Full replace of the option/value set — see backend ProductsService.updateOptions
// for the reconciliation rules that keep already-edited variants intact.
export function updateProductOptions(productId: number, options: { name: string; values: string[]; colors: string[] }[]) {
  return apiFetch<Product>(`/products/${productId}/options`, {
    method: "PUT",
    body: JSON.stringify({ options }),
  });
}

export function updateVariant(productId: number, variantId: number, data: UpdateVariantInput) {
  return apiFetch<ProductVariant>(`/products/${productId}/variants/${variantId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function listCollections() {
  return apiFetch<Collection[]>("/collections");
}

export interface CollectionInput {
  name: string;
  slug?: string;
  metaTitle?: string | null;
  metaDescription?: string | null;
  parentCollectionId?: number | null;
  displayOrder?: number;
  image?: string | null;
  // Featured Collections icon (separate from the banner `image`). null clears it.
  icon?: string | null;
  isFeatured?: boolean;
  description?: string;
  collectionType?: "manual" | "automated";
  matchMode?: "all" | "any";
  rules?: CollectionRule[];
  // null clears it (back to Newest).
  defaultSort?: string | null;
}

export function getCollection(id: number) {
  return apiFetch<Collection & { rules: CollectionRule[] }>(`/collections/${id}`);
}

export function previewCollectionRules(
  body: { matchMode: "all" | "any"; rules: CollectionRule[]; page?: number; pageSize?: number },
) {
  return apiFetch<CollectionRulePreview>("/collections/rules/preview", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function uploadCollectionImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/collections/upload", {
    method: "POST",
    body: formData,
  });
}

export function createCollection(data: CollectionInput) {
  return apiFetch<Collection>("/collections", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateCollection(id: number, data: Partial<CollectionInput>) {
  return apiFetch<Collection>(`/collections/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteCollection(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/collections/${id}`, {
    method: "DELETE",
  });
}

export function reorderCollections(ids: number[]) {
  return apiFetch<Collection[]>("/collections/reorder", {
    method: "PATCH",
    body: JSON.stringify({ ids }),
  });
}

export function listBrands() {
  return apiFetch<Brand[]>("/brands");
}

export function uploadBrandImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/brands/upload", {
    method: "POST",
    body: formData,
  });
}

export function createBrand(data: BrandInput) {
  return apiFetch<Brand>("/brands", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateBrand(id: number, data: Partial<BrandInput>) {
  return apiFetch<Brand>(`/brands/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteBrand(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/brands/${id}`, {
    method: "DELETE",
  });
}

export function listTaxClasses() {
  return apiFetch<TaxClass[]>("/tax-classes");
}

export function createTaxClass(data: TaxClassInput) {
  return apiFetch<TaxClass>("/tax-classes", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateTaxClass(id: number, data: Partial<TaxClassInput>) {
  return apiFetch<TaxClass>(`/tax-classes/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// Returns how many products were unassigned, which is the one consequence the
// list view cannot show.
export function deleteTaxClass(id: number) {
  return apiFetch<{ id: number; deleted: boolean; productsUnassigned: number }>(
    `/tax-classes/${id}`,
    { method: "DELETE" },
  );
}

export function listMetafieldDefinitions(ownerType?: MetafieldOwnerType) {
  return apiFetch<MetafieldDefinition[]>(
    `/metafield-definitions${ownerType ? `?ownerType=${ownerType}` : ""}`,
  );
}

export function createMetafieldDefinition(data: MetafieldDefinitionInput) {
  return apiFetch<MetafieldDefinition>("/metafield-definitions", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// Type, owner and key are fixed at creation, so they are not editable here.
export function updateMetafieldDefinition(
  id: number,
  data: {
    name?: string;
    validation?: MetafieldValidation;
    displayOrder?: number;
    visibleOnStorefront?: boolean;
  },
) {
  return apiFetch<MetafieldDefinition>(`/metafield-definitions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// A definition that still has values answers 409; deleteValues removes them in
// the same step.
export function deleteMetafieldDefinition(id: number, deleteValues = false) {
  return apiFetch<{ id: number; deleted: boolean; valuesDeleted: number }>(
    `/metafield-definitions/${id}${deleteValues ? "?deleteValues=true" : ""}`,
    { method: "DELETE" },
  );
}

export function getMetafields(ownerType: MetafieldOwnerType, ownerId: number) {
  return apiFetch<MetafieldEntry[]>(`/metafields/${ownerType}/${ownerId}`);
}

// A null value clears that field for the record.
export function setMetafields(
  ownerType: MetafieldOwnerType,
  ownerId: number,
  values: { definitionId: number; value: unknown }[],
) {
  return apiFetch<MetafieldEntry[]>(`/metafields/${ownerType}/${ownerId}`, {
    method: "PUT",
    body: JSON.stringify({ values }),
  });
}

export function listTemplates() {
  return apiFetch<Template[]>("/templates");
}

export function getTemplate(id: number) {
  return apiFetch<Template>(`/templates/${id}`);
}

export interface TemplateInput {
  title: string;
  slug?: string;
  description?: string;
  image?: string | null;
  type: TemplateType;
  rules?: TemplateRules;
  isActive?: boolean;
  displayOrder?: number;
}

export function uploadTemplateImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/templates/upload", {
    method: "POST",
    body: formData,
  });
}

export function createTemplate(data: TemplateInput) {
  return apiFetch<Template>("/templates", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateTemplate(id: number, data: Partial<TemplateInput>) {
  return apiFetch<Template>(`/templates/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteTemplate(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/templates/${id}`, {
    method: "DELETE",
  });
}

export function setTemplateProducts(id: number, products: { productId: number; sortOrder: number }[]) {
  return apiFetch<Template>(`/templates/${id}/products`, {
    method: "PUT",
    body: JSON.stringify({ products }),
  });
}

export function setTemplateCollections(id: number, collections: { collectionId: number; sortOrder: number }[]) {
  return apiFetch<Template>(`/templates/${id}/collections`, {
    method: "PUT",
    body: JSON.stringify({ collections }),
  });
}

export interface DashboardRangeParams {
  from?: string;
  to?: string;
  // Admin drill-down into one branch; omitted means aggregated across every
  // outlet. A branch account is always forced to its own outlet server-side.
  outletId?: number;
}

export function getDashboardSummary(params: DashboardRangeParams = {}) {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.outletId) query.set("outletId", String(params.outletId));
  return apiFetch<DashboardSummary>(`/dashboard/summary?${query.toString()}`);
}

export function getDailyRevenue(params: DashboardRangeParams = {}) {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.outletId) query.set("outletId", String(params.outletId));
  return apiFetch<DailyRevenuePoint[]>(`/dashboard/revenue-daily?${query.toString()}`);
}

export function getTopProducts(params: DashboardRangeParams & { limit?: number } = {}) {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.outletId) query.set("outletId", String(params.outletId));
  return apiFetch<TopProduct[]>(`/dashboard/top-products?${query.toString()}`);
}

export interface ListCustomersParams {
  page?: number;
  pageSize?: number;
  search?: string;
  sortBy?: "name" | "phone" | "orderCount" | "lifetimeValue" | "lastOrderDate";
  sortDir?: "asc" | "desc";
  tagId?: number;
  segmentId?: number;
}

// Admin-only endpoint server-side — see backend CustomersController.
export function listCustomers(params: ListCustomersParams = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  if (params.sortBy) query.set("sortBy", params.sortBy);
  if (params.sortDir) query.set("sortDir", params.sortDir);
  if (params.tagId) query.set("tagId", String(params.tagId));
  if (params.segmentId) query.set("segmentId", String(params.segmentId));
  return apiFetch<PaginatedCustomers>(`/customers?${query.toString()}`);
}

export interface ListNewsletterSubscribersParams {
  page?: number;
  pageSize?: number;
  search?: string;
}

// Admin + viewer server-side (see backend NewsletterController). The matching
// write is the public storefront widget, not an admin action - there is no
// create/delete here on purpose.
export function listNewsletterSubscribers(params: ListNewsletterSubscribersParams = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedNewsletterSubscribers>(`/newsletter-subscribers?${query.toString()}`);
}

// Admin-only server-side (see backend ReviewsController).
export function listReviews(params: { page?: number; pageSize?: number } = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  return apiFetch<PaginatedReviews>(`/reviews?${query.toString()}`);
}

export function setReviewFeatured(id: number, featured: boolean) {
  return apiFetch<{ id: number; featured: boolean }>(`/reviews/${id}/featured`, {
    method: "PATCH",
    body: JSON.stringify({ featured }),
  });
}

export function getCustomer(id: number) {
  return apiFetch<CustomerDetail>(`/customers/${id}`);
}

export function updateCustomer(
  id: number,
  data: Partial<{ name: string; phone: string; email: string; birthday: string }>,
) {
  return apiFetch<CustomerDetail>(`/customers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

function reportsFilterQuery(filters: ReportsFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.dateFrom) query.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) query.set("dateTo", filters.dateTo);
  if (filters.outletId) query.set("outletId", String(filters.outletId));
  if (filters.orderType) query.set("orderType", filters.orderType);
  if (filters.status) query.set("status", filters.status);
  if (filters.paymentMode) query.set("paymentMode", filters.paymentMode);
  if (filters.channel) query.set("channel", filters.channel);
  return query;
}

// Every reports endpoint is admin-only server-side — see backend ReportsController.
export function getGeneralReportSummary(filters: ReportsFilters) {
  return apiFetch<GeneralReportSummary>(`/reports/general/summary?${reportsFilterQuery(filters).toString()}`);
}

export function listGeneralReportOrders(
  filters: ReportsFilters,
  params: { page?: number; pageSize?: number; search?: string } = {},
) {
  const query = reportsFilterQuery(filters);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedGeneralReportOrders>(`/reports/general/orders?${query.toString()}`);
}

// Gross margin from the cost captured at order time (orderitem.unitCost).
// Two calls, not one: the stat cards want a single total and the table wants
// a grouping, and a page should not fetch a breakdown it is not showing.
export function getMarginSummary(filters: ReportsFilters) {
  return apiFetch<MarginSummary>(`/reports/margin/summary?${reportsFilterQuery(filters).toString()}`);
}

export function getMarginBreakdown(filters: ReportsFilters, dimension: MarginDimension) {
  const query = reportsFilterQuery(filters);
  query.set("dimension", dimension);
  return apiFetch<MarginRow[]>(`/reports/margin/breakdown?${query.toString()}`);
}

// NOV-12 prep-time truth: what orders actually took, next to the configured
// constant. Same filter bar as every other report.
export function getPrepTimeReport(filters: ReportsFilters) {
  return apiFetch<PrepTimeReport>(`/reports/prep-time?${reportsFilterQuery(filters).toString()}`);
}

export function listProductSales(
  filters: ReportsFilters,
  params: {
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: "name" | "currentPrice" | "orderCount" | "totalQuantity" | "totalSalePrice";
    sortDir?: "asc" | "desc";
  } = {},
) {
  const query = reportsFilterQuery(filters);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  if (params.sortBy) query.set("sortBy", params.sortBy);
  if (params.sortDir) query.set("sortDir", params.sortDir);
  return apiFetch<PaginatedProductSales>(`/reports/product-sales?${query.toString()}`);
}

function monthlyReportFilterQuery(filters: MonthlyReportFilters): URLSearchParams {
  const query = new URLSearchParams();
  query.set("month", filters.month);
  if (filters.outletId) query.set("outletId", String(filters.outletId));
  if (filters.orderType) query.set("orderType", filters.orderType);
  if (filters.status) query.set("status", filters.status);
  if (filters.paymentMode) query.set("paymentMode", filters.paymentMode);
  if (filters.channel) query.set("channel", filters.channel);
  return query;
}

// Monthly Report is General Report's own endpoints with `month` translated
// server-side into a date range — see backend ReportsService.resolveMonthRange.
export function getMonthlyReportSummary(filters: MonthlyReportFilters) {
  return apiFetch<GeneralReportSummary>(`/reports/monthly/summary?${monthlyReportFilterQuery(filters).toString()}`);
}

export function listMonthlyReportOrders(
  filters: MonthlyReportFilters,
  params: { page?: number; pageSize?: number; search?: string } = {},
) {
  const query = monthlyReportFilterQuery(filters);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedGeneralReportOrders>(`/reports/monthly/orders?${query.toString()}`);
}

export function listExternalDeliveryReport(
  filters: ReportsFilters,
  params: { page?: number; pageSize?: number; search?: string } = {},
) {
  const query = reportsFilterQuery(filters);
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedExternalDeliveries>(`/reports/external-delivery?${query.toString()}`);
}

// Manual courier-handoff log — for a courier with no real API integration
// (see the Slider functions below for the one that has one). Admin-only
// server-side.
export function createExternalDelivery(
  orderId: number,
  data: { carrier: string; vehicleType?: string; price: number; destination: string },
) {
  return withUnpaidCheck(
    () =>
      apiFetch<ExternalDelivery>(`/orders/${orderId}/external-delivery`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    allowUnpaidOrders,
  );
}

export function updateExternalDelivery(
  orderId: number,
  data: Partial<{ status: ExternalDelivery["status"]; carrier: string; vehicleType: string; price: number; destination: string }>,
) {
  return apiFetch<ExternalDelivery>(`/orders/${orderId}/external-delivery`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// --- Slider delivery — real courier API integration, see backend
// delivery-providers/. Settings are admin-only; quote/dispatch/cancel are
// reachable by the same roles as every other order-mutation route
// (admin/branch/order_manager). ---

// "Is Slider usable here": open to everyone who may book a rider.
export function getSliderStatus() {
  return apiFetch<Pick<SliderSettings, "status">>("/slider-settings/status");
}

export function getSliderSettings() {
  return apiFetch<SliderSettings>("/slider-settings");
}

// The only thing a merchant can change — Slider's account id is set by a
// platform admin (they have no access to Slider's own dashboard), see
// .claude/rules/delivery.md.
export function setSliderEnabled(enabled: boolean) {
  return apiFetch<SliderSettings>("/slider-settings", {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  });
}

export function getSliderQuote(orderId: number) {
  return apiFetch<SliderQuote>(`/orders/${orderId}/slider-delivery/quote`, { method: "POST" });
}

// The map pin picker for a dropoff the lookup could not find (and for the order
// modal's "Address not verified" notice).
export interface DropoffSearchResult {
  latitude: number;
  longitude: number;
  displayName: string;
}

export function searchDropoffLocation(orderId: number, q: string) {
  return apiFetch<DropoffSearchResult[]>(
    `/orders/${orderId}/slider-delivery/dropoff-search?q=${encodeURIComponent(q)}`,
  );
}

export function saveDropoffPin(orderId: number, latitude: number, longitude: number) {
  return apiFetch<{ saved: true; addressUnverified: false }>(`/orders/${orderId}/slider-delivery/dropoff-pin`, {
    method: "PUT",
    body: JSON.stringify({ latitude, longitude }),
  });
}

export function dispatchSliderDelivery(
  orderId: number,
  data: { vehicleType: "bike" | "car" | "any"; scheduleAt?: string; driverTip?: number },
) {
  return withUnpaidCheck(
    () =>
      apiFetch<Order>(`/orders/${orderId}/slider-delivery`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    allowUnpaidOrders,
  );
}

export function cancelSliderDelivery(orderId: number) {
  return apiFetch<Order>(`/orders/${orderId}/slider-delivery`, { method: "DELETE" });
}

// The Slider tracking popup. refresh asks the server to read Slider first (it
// does so at most once a minute per delivery); open marks the popup's first
// load, which the server records in the customer data access log.
export function getSliderTracking(orderId: number, opts: { refresh?: boolean; open?: boolean } = {}) {
  const q = new URLSearchParams();
  if (opts.refresh) q.set("refresh", "1");
  if (opts.open) q.set("open", "1");
  const qs = q.toString();
  return apiFetch<SliderTracking>(`/orders/${orderId}/slider-delivery/tracking${qs ? `?${qs}` : ""}`);
}

// Integrations > Incoming Webhooks — read-only diagnostics, last 20 for this shop.
export function getWebhookLog() {
  return apiFetch<WebhookEvent[]>("/webhook-log");
}

// --- Affiliate — admin-only server-side, see backend AffiliateController. ---

export function getAffiliateSummary() {
  return apiFetch<AffiliateSummary>("/affiliates/summary");
}

export function listAffiliates(params: { page?: number; pageSize?: number; search?: string } = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedAffiliates>(`/affiliates?${query.toString()}`);
}

export function createAffiliate(data: { name: string; mobile: string }) {
  return apiFetch<AffiliateListItem>("/affiliates", { method: "POST", body: JSON.stringify(data) });
}

export function updateAffiliate(id: number, data: Partial<{ name: string; mobile: string; status: string }>) {
  return apiFetch<AffiliateListItem>(`/affiliates/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function listAffiliateCodes(params: { page?: number; pageSize?: number; search?: string } = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.search) query.set("search", params.search);
  return apiFetch<PaginatedAffiliateCodes>(`/affiliates/codes?${query.toString()}`);
}

export function createAffiliateCode(data: {
  affiliateId: number;
  code: string;
  promotionFor?: string;
  commissionType: string;
  commissionValue: number;
  validFrom?: string;
  validUntil?: string;
}) {
  return apiFetch<AffiliateCodeListItem>("/affiliates/codes", { method: "POST", body: JSON.stringify(data) });
}

export function updateAffiliateCode(
  id: number,
  data: Partial<{
    promotionFor: string;
    status: string;
    commissionType: string;
    commissionValue: number;
    validFrom: string;
    validUntil: string;
  }>,
) {
  return apiFetch<AffiliateCodeListItem>(`/affiliates/codes/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function listAffiliateOrders(params: { page?: number; pageSize?: number } = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  return apiFetch<PaginatedAffiliateOrders>(`/affiliates/orders?${query.toString()}`);
}

export function updateAffiliateOrderStatus(id: number, status: "approved" | "blocked") {
  return apiFetch<AffiliateOrderListItem>(`/affiliates/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

// --- Bio Links — admin-only server-side, see backend BioLinksController. ---

export function listBioLinks() {
  return apiFetch<BioLink[]>("/shop/bio-links");
}

export interface BioLinkInput {
  type: BioLinkType;
  label?: string;
  url?: string;
  productId?: number;
  collectionId?: number;
  templateId?: number;
  socialPlatform?: BioLinkSocialPlatform;
  active?: boolean;
}

export function createBioLink(data: BioLinkInput) {
  return apiFetch<BioLink>("/shop/bio-links", { method: "POST", body: JSON.stringify(data) });
}

export function updateBioLink(id: number, data: Partial<BioLinkInput>) {
  return apiFetch<BioLink>(`/shop/bio-links/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteBioLink(id: number) {
  return apiFetch<{ success: boolean }>(`/shop/bio-links/${id}`, { method: "DELETE" });
}

export function reorderBioLinks(ids: number[]) {
  return apiFetch<BioLink[]>("/shop/bio-links/reorder", { method: "PATCH", body: JSON.stringify({ ids }) });
}

export function getBioPageConfig() {
  return apiFetch<BioPageConfig>("/shop/bio-links/page-config");
}

export function updateBioPageConfig(data: Partial<BioPageConfig>) {
  return apiFetch<BioPageConfig>("/shop/bio-links/page-config", { method: "PATCH", body: JSON.stringify(data) });
}

export function uploadBioLinkImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<{ url: string }>("/shop/bio-links/upload", { method: "POST", body: formData });
}

// --- Discounts / Promo Codes ---

export function listDiscounts() {
  return apiFetch<Discount[]>("/shop/discounts");
}

export function getDiscount(id: number) {
  return apiFetch<Discount>(`/shop/discounts/${id}`);
}

export function createDiscount(data: DiscountInput) {
  return apiFetch<Discount>("/shop/discounts", { method: "POST", body: JSON.stringify(data) });
}

export function updateDiscount(id: number, data: Partial<DiscountInput>) {
  return apiFetch<Discount>(`/shop/discounts/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteDiscount(id: number) {
  return apiFetch<{ id: number; deleted: boolean }>(`/shop/discounts/${id}`, { method: "DELETE" });
}

// --- Abandoned Cart Recovery ---

export function listAbandonedCarts() {
  return apiFetch<AbandonedCart[]>("/abandoned-carts");
}

// The ready message for one cart, checked again at this moment. Nothing is sent.
export function abandonedCartWhatsApp(id: number) {
  return apiFetch<{ phone: string; message: string }>(`/abandoned-carts/${id}/whatsapp`, { method: "POST" });
}

// --- Gift Cards ---

export function listGiftCards() {
  return apiFetch<GiftCard[]>("/gift-cards");
}

export function createGiftCard(data: { initialValue: number; expiresAt?: string }) {
  return apiFetch<GiftCard>("/gift-cards", { method: "POST", body: JSON.stringify(data) });
}

export function updateGiftCard(id: number, data: { status?: GiftCardStatus; expiresAt?: string }) {
  return apiFetch<GiftCard>(`/gift-cards/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function validateDiscount(data: {
  code: string;
  cartSubtotal: number;
  productIds?: number[];
  collectionIds?: number[];
  customerId?: number;
  // The cart's lines; the server prices them so a scoped code's amount is
  // the amount charged.
  items?: { productId: number; variantId?: number; quantity: number; priceOverride?: number }[];
}) {
  return apiFetch<ValidateDiscountResult>("/shop/discounts/validate", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// --- Draft Orders ---

export function listDraftOrders(params: { page?: number; pageSize?: number; status?: string; search?: string } = {}) {
  const q = new URLSearchParams();
  q.set("page", String(params.page ?? 1));
  q.set("pageSize", String(params.pageSize ?? 20));
  if (params.status) q.set("status", params.status);
  if (params.search?.trim()) q.set("search", params.search.trim());
  return apiFetch<PaginatedDraftOrders>(`/shop/draft-orders?${q.toString()}`);
}

export function getDraftOrder(id: number) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}`);
}

// The live bill split for an unsaved builder form (priced by the backend with
// the same code as storefront checkout).
export function previewDraftOrder(data: DraftOrderInput) {
  return apiFetch<DraftBill>("/shop/draft-orders/preview", { method: "POST", body: JSON.stringify(data) });
}

export function createDraftOrder(data: DraftOrderInput) {
  return apiFetch<DraftOrder>("/shop/draft-orders", { method: "POST", body: JSON.stringify(data) });
}

export function updateDraftOrder(id: number, data: Partial<DraftOrderInput>) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function cancelDraftOrder(id: number) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}/cancel`, { method: "PATCH" });
}

// Creates (or re-sends) the card payment link; no order until the customer pays.
export function sendDraftPaymentLink(id: number, allowOverLimit?: boolean) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}/payment-link`, { method: "POST", body: JSON.stringify({ allowOverLimit }) });
}

export function cancelDraftPaymentLink(id: number) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}/payment-link/cancel`, { method: "POST" });
}

export function emailDraftInvoice(id: number) {
  return apiFetch<{ sent: boolean }>(`/shop/draft-orders/${id}/email-invoice`, { method: "POST" });
}

export function convertDraftCod(id: number, allowOverLimit?: boolean) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}/cod`, { method: "POST", body: JSON.stringify({ allowOverLimit }) });
}

export function markDraftPaid(id: number, data: { method: ManualPaymentMethod; reference?: string; allowOverLimit?: boolean }) {
  return apiFetch<DraftOrder>(`/shop/draft-orders/${id}/mark-paid`, { method: "POST", body: JSON.stringify(data) });
}

export function getScanSettings() {
  return apiFetch<ScanSettings>("/scan/settings");
}

export function updateScanSettings(data: Partial<ScanSettings>) {
  return apiFetch<ScanSettings>("/scan/settings", { method: "PATCH", body: JSON.stringify(data) });
}

export function getScanAiUsage() {
  return apiFetch<ScanAiUsage>("/scan/ai-usage");
}

// Read-only — parses the uploaded photo via OCR and returns candidate line
// items; nothing is saved except the image itself (needed either way for
// the audit trail if the merchant goes on to confirm — see previewScan's
// imageUrl, which commitScan references rather than re-uploading).
export function previewScan(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<ScanPreviewResult>("/scan/preview", { method: "POST", body: formData });
}

export function commitScan(imageUrl: string, items: ScanCommitItem[]) {
  return apiFetch<ScanCommitResult>("/scan/commit", {
    method: "POST",
    body: JSON.stringify({ imageUrl, items }),
  });
}

// ---- Suppliers (INV-1) ----

export function listSuppliers(status?: "active" | "archived") {
  return apiFetch<SupplierListItem[]>(`/suppliers${status ? `?status=${status}` : ""}`);
}

export function getSupplier(id: number) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}`);
}

export function createSupplier(data: SupplierInput) {
  return apiFetch<SupplierDetail>("/suppliers", { method: "POST", body: JSON.stringify(data) });
}

export function updateSupplier(id: number, data: SupplierInput) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteSupplier(id: number) {
  return apiFetch<{ id: number; deleted: boolean; archived: boolean }>(`/suppliers/${id}`, { method: "DELETE" });
}

export function addSupplierContact(id: number, data: SupplierContactInput) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}/contacts`, { method: "POST", body: JSON.stringify(data) });
}

export function updateSupplierContact(id: number, contactId: number, data: SupplierContactInput) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}/contacts/${contactId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteSupplierContact(id: number, contactId: number) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}/contacts/${contactId}`, { method: "DELETE" });
}

export function saveSupplierItem(id: number, ingredientId: number, data: SupplierItemInput) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}/items/${ingredientId}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function deleteSupplierItem(id: number, ingredientId: number) {
  return apiFetch<SupplierDetail>(`/suppliers/${id}/items/${ingredientId}`, { method: "DELETE" });
}

export function listSupplierSuggestions() {
  return apiFetch<SupplierSuggestion[]>("/suppliers/suggestions/free-text");
}

// ---- Purchase orders (INV-2) ----

export function listPurchaseOrders(params: { status?: string; todo?: string; supplierId?: number; outletId?: number; page?: number; pageSize?: number }) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") search.set(k, String(v));
  const query = search.toString();
  return apiFetch<{ data: PurchaseOrderListItem[]; page: number; pageSize: number; total: number }>(
    `/purchase-orders${query ? `?${query}` : ""}`,
  );
}

export function getPurchaseOrder(id: number) {
  return apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}`);
}

export function createPurchaseOrder(data: PurchaseOrderInput) {
  return apiFetch<PurchaseOrderDetail>("/purchase-orders", { method: "POST", body: JSON.stringify(data) });
}

export function updatePurchaseOrder(id: number, data: { expectedAt?: string | null; notes?: string | null }) {
  return apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function replacePurchaseOrderLines(id: number, lines: PurchaseOrderLineInput[]) {
  return apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}/lines`, {
    method: "PUT",
    body: JSON.stringify({ lines }),
  });
}

export function sendPurchaseOrder(id: number) {
  return apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}/send`, { method: "POST" });
}

export function cancelPurchaseOrder(id: number) {
  return apiFetch<PurchaseOrderDetail>(`/purchase-orders/${id}/cancel`, { method: "POST" });
}

export function receivePurchaseOrder(id: number, data: ReceivePurchaseOrderInput) {
  return apiFetch<{ receiptId: number; replayed: boolean; purchaseOrder: PurchaseOrderDetail }>(
    `/purchase-orders/${id}/receive`,
    { method: "POST", body: JSON.stringify(data) },
  );
}

// INV-3: resolves a barcode or SKU to one open line. Writes nothing; the tally is
// committed through receivePurchaseOrder.
export function scanPurchaseOrderLine(
  id: number,
  data: { code: string; quantity?: number; pending?: { lineId: number; quantity: number }[] },
) {
  return apiFetch<ScanPurchaseOrderResult>(`/purchase-orders/${id}/scan`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ---- Reorder points and suggested purchase orders (INV-5) ----

export function listReorderLowStock(outletId?: number) {
  return apiFetch<{ data: ReorderLowStockRow[] }>(`/reorder/low-stock${outletId ? `?outletId=${outletId}` : ""}`);
}

export function listReorderSuggestions(outletId?: number) {
  return apiFetch<ReorderSuggestions>(`/reorder/suggestions${outletId ? `?outletId=${outletId}` : ""}`);
}

export function setReorderPoint(data: ReorderPointInput) {
  return apiFetch<ReorderPointInput>("/reorder/points", { method: "PUT", body: JSON.stringify(data) });
}

export function createReorderDrafts(data: { outletId: number; supplierId?: number }) {
  return apiFetch<{ created: { id: number; supplierId: number; currency: string; subtotal: number; lines: number }[] }>(
    "/reorder/suggestions/draft-pos",
    { method: "POST", body: JSON.stringify(data) },
  );
}

// ---- URL redirects and the 404 report (ONB-4) ----

export function listUrlRedirects(params: { search?: string; sort?: "hits" | "recent"; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  const query = qs.toString();
  return apiFetch<UrlRedirectList>(`/url-redirects${query ? `?${query}` : ""}`);
}

export function createUrlRedirect(data: UrlRedirectInput) {
  return apiFetch<UrlRedirect>("/url-redirects", { method: "POST", body: JSON.stringify(data) });
}

export function updateUrlRedirect(id: number, data: Partial<UrlRedirectInput>) {
  return apiFetch<UrlRedirect>(`/url-redirects/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteUrlRedirect(id: number) {
  return apiFetch<{ deleted: boolean }>(`/url-redirects/${id}`, { method: "DELETE" });
}

// Same stateless pair as the product import: confirm re-uploads the file and
// the server re-validates it, nothing from the preview is trusted.
export function getUrlRedirectSettings() {
  return apiFetch<UrlRedirectSettings>("/url-redirects/settings");
}

export function updateUrlRedirectSettings(data: UrlRedirectSettings) {
  return apiFetch<UrlRedirectSettings>("/url-redirects/settings", { method: "PATCH", body: JSON.stringify(data) });
}

// All of this shop's redirects as CSV (from,to,status), the import's format.
export async function downloadUrlRedirectsCsv(isRetry = false): Promise<void> {
  const res = await fetch(`${API_URL}/url-redirects/export`, { credentials: "include" });
  if (!res.ok) {
    if (res.status === 401 && !isRetry) {
      try {
        await refreshAccessToken();
        return downloadUrlRedirectsCsv(true);
      } catch (err) {
        refreshFailed(err);
      }
    } else if (res.status === 401) {
      notifyUnauthorized();
    }
    throw new ApiError(`Export failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  await saveFile(blob, "url-redirects.csv");
}

export function previewUrlRedirectImport(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<RedirectImportReport>("/url-redirects/import/preview", { method: "POST", body: formData });
}

export function confirmUrlRedirectImport(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<RedirectImportReport>("/url-redirects/import/confirm", { method: "POST", body: formData });
}

export function listNotFoundLog(params: { search?: string; sort?: "hits" | "recent"; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  const query = qs.toString();
  return apiFetch<NotFoundLogList>(`/url-redirects/not-found-log${query ? `?${query}` : ""}`);
}

export function dismissNotFoundEntry(id: number) {
  return apiFetch<{ deleted: boolean }>(`/url-redirects/not-found-log/${id}`, { method: "DELETE" });
}

export function clearNotFoundLog() {
  return apiFetch<{ cleared: number }>("/url-redirects/not-found-log", { method: "DELETE" });
}


// ---- SHP-5 driver dispatch (staff side) -------------------------------------

export function listDrivers(params: { outletId?: number | null; active?: boolean } = {}) {
  const qs = new URLSearchParams();
  if (params.outletId) qs.set("outletId", String(params.outletId));
  if (params.active !== undefined) qs.set("active", String(params.active));
  const q = qs.toString();
  return apiFetch<Driver[]>(`/drivers${q ? `?${q}` : ""}`);
}

// The Riders page: who is online, what each has, and the cash each holds.
export function getRiderBoard(outletId?: number | null) {
  return apiFetch<RiderBoard>(`/drivers/board${outletId ? `?outletId=${outletId}` : ""}`);
}

export function receiveRiderCash(data: { driverId: number; outletId?: number; currency: string; expected: string; received: string; note?: string }) {
  return apiFetch<unknown>("/delivery-runs/cash-received", { method: "POST", body: JSON.stringify(data) });
}

export function createDriver(data: { name: string; phone: string; outletId?: number }) {
  return apiFetch<Driver>("/drivers", { method: "POST", body: JSON.stringify(data) });
}

export function updateDriver(id: number, data: { name?: string; phone?: string; active?: boolean }) {
  return apiFetch<Driver>(`/drivers/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function deleteDriver(id: number) {
  return apiFetch<{ deleted: boolean; deactivated: boolean }>(`/drivers/${id}`, { method: "DELETE" });
}

export function listDeliveryRuns(params: { outletId?: number | null; status?: DeliveryRunStatus; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.outletId) qs.set("outletId", String(params.outletId));
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  const q = qs.toString();
  return apiFetch<{ data: DeliveryRunListItem[]; page: number; pageSize: number; total: number }>(
    `/delivery-runs${q ? `?${q}` : ""}`,
  );
}

export function listReadyOrders(outletId: number) {
  return apiFetch<ReadyOrder[]>(`/delivery-runs/ready-orders?outletId=${outletId}`);
}

export function getDeliveryRun(id: number) {
  return apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}`);
}

export function createDeliveryRun(data: {
  outletId?: number;
  driverId: number;
  runDate?: string;
  notes?: string;
  proofRequirement?: ProofRequirement;
  orderIds: number[];
}) {
  return apiFetch<DeliveryRunDetail>("/delivery-runs", { method: "POST", body: JSON.stringify(data) });
}

export function updateDeliveryRun(
  id: number,
  data: { driverId?: number; runDate?: string; notes?: string; proofRequirement?: ProofRequirement },
) {
  return apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function reorderRunStops(id: number, stopIds: number[]) {
  return apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}/stops/order`, {
    method: "PUT",
    body: JSON.stringify({ stopIds }),
  });
}

export function removeRunStop(id: number, stopId: number) {
  return apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}/stops/${stopId}`, { method: "DELETE" });
}

export function dispatchDeliveryRun(id: number) {
  return withUnpaidCheck(
    () => apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}/dispatch`, { method: "POST" }),
    allowUnpaidOrders,
  );
}

export function cancelDeliveryRun(id: number) {
  return apiFetch<DeliveryRunDetail>(`/delivery-runs/${id}/cancel`, { method: "POST" });
}

export function issueRunLink(id: number) {
  return apiFetch<{ url: string; expiresAt: string }>(`/delivery-runs/${id}/link`, { method: "POST" });
}

export function revokeRunLink(id: number) {
  return apiFetch<{ revoked: number }>(`/delivery-runs/${id}/link`, { method: "DELETE" });
}

export function sendRunLinkWhatsApp(id: number) {
  return apiFetch<{ url: string; expiresAt: string; queued: boolean }>(`/delivery-runs/${id}/link/send`, {
    method: "POST",
  });
}

export function getRunSheetHtml(id: number) {
  return apiFetchText(`/delivery-runs/${id}/sheet`);
}

export function getOrderDeliveryPhoto(orderId: number) {
  return apiFetch<{ photo: OrderDeliveryPhoto | null }>(`/delivery-runs/by-order/${orderId}/photo`);
}

export function setOrderDeliveryPhotoHidden(orderId: number, hidden: boolean) {
  return apiFetch<{ photo: OrderDeliveryPhoto | null }>(`/delivery-runs/by-order/${orderId}/photo-visibility`, {
    method: "PUT",
    body: JSON.stringify({ hidden }),
  });
}

// The photo is private (staff cookie, no public address), so an <img> gets it as a Blob.
export async function getDeliveryPhotoBlob(runId: number, stopId: number): Promise<Blob> {
  return (await apiFetchRaw(`/delivery-runs/${runId}/stops/${stopId}/proof-photo`)).blob();
}

// ---- Customer CRM: tags, notes, consent (CUS-2 / CUS-3 / CUS-11) ----
// Reads are admin + viewer server-side, writes admin only; branch and
// order_manager have no access to any of it.
export function listCustomerTags() {
  return apiFetch<CustomerTagWithCount[]>("/customer-tags");
}

export function createCustomerTag(data: { name: string; color?: string }) {
  return apiFetch<CustomerTagWithCount>("/customer-tags", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateCustomerTag(id: number, data: { name?: string; color?: string }) {
  return apiFetch<CustomerTag>(`/customer-tags/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteCustomerTag(id: number) {
  return apiFetch<{ deleted: boolean }>(`/customer-tags/${id}`, { method: "DELETE" });
}

export function assignCustomerTags(customerIds: number[], tagIds: number[]) {
  return apiFetch<{ customers: number }>("/customer-tags/assign", {
    method: "POST",
    body: JSON.stringify({ customerIds, tagIds }),
  });
}

export function unassignCustomerTags(customerIds: number[], tagIds: number[]) {
  return apiFetch<{ removed: number }>("/customer-tags/unassign", {
    method: "POST",
    body: JSON.stringify({ customerIds, tagIds }),
  });
}

export function getCustomerTags(customerId: number) {
  return apiFetch<CustomerTag[]>(`/customers/${customerId}/tags`);
}

export function listCustomerNotes(customerId: number) {
  return apiFetch<CustomerNote[]>(`/customers/${customerId}/notes`);
}

export function addCustomerNote(customerId: number, body: string) {
  return apiFetch<CustomerNote>(`/customers/${customerId}/notes`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export function deleteCustomerNote(customerId: number, noteId: number) {
  return apiFetch<{ deleted: boolean }>(`/customers/${customerId}/notes/${noteId}`, {
    method: "DELETE",
  });
}

export function getCustomerConsent(customerId: number) {
  return apiFetch<CustomerConsent>(`/customers/${customerId}/consent`);
}

export function recordCustomerConsent(
  customerId: number,
  data: { channel: ConsentChannel; status: ConsentStatus; note?: string },
) {
  return apiFetch<CustomerConsent>(`/customers/${customerId}/consent`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

// ---- Customer segments (CUS-1). Reads admin + viewer, writes admin only. ----
export function listCustomerSegments() {
  return apiFetch<CustomerSegment[]>("/customer-segments");
}

export function createCustomerSegment(data: { name: string; rules: unknown }) {
  return apiFetch<CustomerSegment>("/customer-segments", { method: "POST", body: JSON.stringify(data) });
}

export function updateCustomerSegment(id: number, data: { name: string; rules: unknown }) {
  return apiFetch<CustomerSegment>(`/customer-segments/${id}`, { method: "PUT", body: JSON.stringify(data) });
}

export function deleteCustomerSegment(id: number) {
  return apiFetch<{ deleted: boolean }>(`/customer-segments/${id}`, { method: "DELETE" });
}

export function previewCustomerSegment(rules: unknown) {
  return apiFetch<{ count: number }>("/customer-segments/preview", { method: "POST", body: JSON.stringify({ rules }) });
}

// ---- Store credit (CUS-6). Reads admin + viewer, adjustments admin only. ----
export function getCustomerStoreCredit(customerId: number) {
  return apiFetch<StoreCreditOverview>(`/customers/${customerId}/store-credit`);
}

export function adjustCustomerStoreCredit(
  customerId: number,
  data: {
    currency: string;
    amount: string;
    direction: "grant" | "deduct";
    reason: string;
    idempotencyKey: string;
  },
) {
  return apiFetch<StoreCreditOverview>(`/customers/${customerId}/store-credit/adjustments`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ---- Loyalty (CUS-5). Program and writes admin only; a customer's ledger admin + viewer. ----
export function getLoyaltyProgram() {
  return apiFetch<LoyaltyProgramView>("/loyalty/program");
}

export function saveLoyaltyProgram(data: Partial<LoyaltyProgram>) {
  return apiFetch<LoyaltyProgramView>("/loyalty/program", { method: "PUT", body: JSON.stringify(data) });
}

export function getCustomerLoyalty(customerId: number) {
  return apiFetch<CustomerLoyaltyOverview>(`/customers/${customerId}/loyalty`);
}

export function adjustCustomerLoyalty(
  customerId: number,
  data: { points: number; reason: string; idempotencyKey: string },
) {
  return apiFetch<CustomerLoyaltyOverview>(`/customers/${customerId}/loyalty/adjustments`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ---- Customer merge (CUS-10). NOT reversible. Admin only (history: admin + viewer). ----
export function previewCustomerMerge(primaryId: number, duplicateIds: number[]) {
  return apiFetch<CustomerMergePreview>(`/customers/${primaryId}/merge-preview`, {
    method: "POST",
    body: JSON.stringify({ duplicateIds }),
  });
}

export function mergeCustomers(primaryId: number, duplicateIds: number[]) {
  return apiFetch<{ primaryId: number; merged: { duplicateCustomerId: number }[]; alreadyMerged: number[] }>(
    `/customers/${primaryId}/merge`,
    { method: "POST", body: JSON.stringify({ duplicateIds, confirm: "MERGE" }) },
  );
}

export function listCustomerMerges(primaryId: number) {
  return apiFetch<CustomerMergeRecord[]>(`/customers/${primaryId}/merges`);
}

// ---- Marketplace sales channels (E4). Credentials are sent only when the user typed them. ----
export function getChannelAvailability() {
  return apiFetch<ChannelAvailability>("/channels/availability");
}

export function listChannelProviders() {
  return apiFetch<ChannelProviderInfo[]>("/channels/providers");
}

export function listChannelConnections() {
  return apiFetch<ChannelConnection[]>("/channels/connections");
}

export function createChannelConnection(data: ChannelConnectionInput) {
  return apiFetch<ChannelConnection>("/channels/connections", { method: "POST", body: JSON.stringify(data) });
}

export function updateChannelConnection(id: number, data: ChannelConnectionUpdate) {
  return apiFetch<ChannelConnection>(`/channels/connections/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}

export function setChannelConnectionEnabled(id: number, enabled: boolean) {
  return apiFetch<ChannelConnection>(`/channels/connections/${id}/enabled`, {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

export function testChannelConnection(id: number) {
  return apiFetch<{ ok: boolean; message: string | null }>(`/channels/connections/${id}/test`, { method: "POST" });
}

export function deleteChannelConnection(id: number) {
  return apiFetch<{ deleted: boolean }>(`/channels/connections/${id}`, { method: "DELETE" });
}

export function listChannelUnmappedItems() {
  return apiFetch<ChannelUnmappedItem[]>("/channels/unmapped-items");
}

export function resolveChannelUnmappedItem(id: number, data: { productId: number; variantId?: number }) {
  return apiFetch<{ ordersCreated: number }>(`/channels/unmapped-items/${id}/resolve`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function listChannelOrders(params: { state?: ChannelOrderState; outletId?: number; page?: number; pageSize?: number } = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const qs = q.toString();
  return apiFetch<ChannelOrderList>(`/channels/orders${qs ? `?${qs}` : ""}`);
}

export function acceptChannelOrder(id: number) {
  return felt(thenRecount(apiFetch<ChannelOrder>(`/channels/orders/${id}/accept`, { method: "POST" })));
}

// Closes late orders in Requital only. The marketplace is asked what became of each
// one, never told anything.
export function clearLateChannelOrders(outletId?: number) {
  return thenRecount(
    apiFetch<ClearLateResult>("/channels/orders/clear-late", { method: "POST", body: JSON.stringify(outletId ? { outletId } : {}) }),
  );
}

// "Ready for collection" and the scheduled-order confirm step. Both tell the
// marketplace first; a failure changes nothing.
export function markChannelOrderReady(id: number) {
  return apiFetch<ChannelOrder>(`/channels/orders/${id}/ready`, { method: "POST" });
}

export function confirmScheduledChannelOrder(id: number) {
  return apiFetch<ChannelOrder>(`/channels/orders/${id}/confirm-scheduled`, { method: "POST" });
}

export function requestChannelVerification(id: number) {
  return apiFetch<ChannelConnection>(`/channels/connections/${id}/request-verification`, { method: "POST" });
}

export function listChannelMappings(provider: string) {
  return apiFetch<ChannelItemMapping[]>(`/channels/mappings?provider=${encodeURIComponent(provider)}`);
}

export function setChannelItemAvailability(id: number, items: { externalItemId: string; available: boolean }[]) {
  return apiFetch<{ updated: number }>(`/channels/connections/${id}/availability`, {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

export function rejectChannelOrder(id: number, reason?: string) {
  return thenRecount(apiFetch<ChannelOrder>(`/channels/orders/${id}/reject`, {
    method: "POST",
    body: JSON.stringify(reason ? { reason } : {}),
  }));
}

// ---- Email campaigns (MKT-1). Admin only server-side; behind the email_campaigns flag. ----
export function getCampaignStatus() {
  return apiFetch<CampaignStatusInfo>("/campaigns/status");
}
export function listCampaigns() {
  return apiFetch<Campaign[]>("/campaigns");
}
export function getCampaign(id: number) {
  return apiFetch<Campaign>(`/campaigns/${id}`);
}
export function createCampaign(data: { name: string; subject: string; bodyHtml: string; segmentId?: number | null }) {
  return apiFetch<Campaign>("/campaigns", { method: "POST", body: JSON.stringify(data) });
}
export function updateCampaign(id: number, data: { name?: string; subject?: string; bodyHtml?: string; segmentId?: number | null }) {
  return apiFetch<Campaign>(`/campaigns/${id}`, { method: "PATCH", body: JSON.stringify(data) });
}
// Counts only: no address is ever returned.
export function getCampaignAudience(id: number) {
  return apiFetch<{ count: number }>(`/campaigns/${id}/audience`);
}
export function sendCampaignTest(id: number) {
  return apiFetch<{ sent: boolean }>(`/campaigns/${id}/test`, { method: "POST", body: JSON.stringify({}) });
}
export function sendCampaign(id: number) {
  return apiFetch<Campaign>(`/campaigns/${id}/send`, { method: "POST", body: JSON.stringify({}) });
}
export function cancelCampaign(id: number) {
  return apiFetch<Campaign>(`/campaigns/${id}/cancel`, { method: "POST", body: JSON.stringify({}) });
}

// Shopify integration (backend src/shopify). Every route answers only for the
// caller's own shop; the status never carries a token.
export function getShopifyStatus() {
  return apiFetch<ShopifyStatus>("/shopify/status");
}

// A one-time code that links a Shopify store (installed from the Shopify App
// Store) to this shop from the Requital app inside Shopify admin. Admin only.
export function createShopifyLinkCode(outletId?: number) {
  return apiFetch<{ code: string; expiresAt: string }>("/shopify/link-code", {
    method: "POST",
    body: JSON.stringify(outletId ? { outletId } : {}),
  });
}

export function syncShopify() {
  return apiFetch<ShopifyStore>("/shopify/sync", { method: "POST" });
}

export function disconnectShopify() {
  return apiFetch<{ disconnected: boolean }>("/shopify/disconnect", { method: "POST" });
}

export function updateShopifySettings(notifyCustomerOnFulfil: boolean) {
  return apiFetch<ShopifyStore>("/shopify/settings", {
    method: "PATCH",
    body: JSON.stringify({ notifyCustomerOnFulfil }),
  });
}

export function getShopifyOrderInfo(orderId: number) {
  return apiFetch<ShopifyOrderInfo>(`/shopify/orders/${orderId}`);
}

export function retryShopifyWriteback(orderId: number, kind: "fulfill" | "cancel") {
  return apiFetch<{ status: string }>(`/shopify/orders/${orderId}/writeback/${kind}/retry`, { method: "POST" });
}

// ---- Udora (Flowwow seller API), flag udora_integration -------------------
// A connection is one Udora API token (one Udora holding); under it, one or
// more linked Udora shops, each with its outlet, display name and write-back
// switch.
export function getUdora() {
  return apiFetch<UdoraView>("/udora");
}

export function addUdoraConnection(input: { apiToken: string; webhookSecret?: string; outletId?: number }) {
  return apiFetch<{ connectionId: number; shops: UdoraShopChoice[] }>("/udora/connections", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function replaceUdoraCredentials(connectionId: number, input: { apiToken: string; webhookSecret?: string }) {
  return apiFetch<UdoraView>(`/udora/connections/${connectionId}/credentials`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function listUdoraShops(connectionId: number) {
  return apiFetch<UdoraShopChoice[]>(`/udora/connections/${connectionId}/shops`);
}

export function linkUdoraShop(
  connectionId: number,
  input: { udoraShopId: number; outletId?: number; displayName?: string },
) {
  return apiFetch<UdoraView>(`/udora/connections/${connectionId}/links`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateUdoraLink(
  linkId: number,
  input: { displayName?: string | null; outletId?: number; writeBackEnabled?: boolean },
) {
  return apiFetch<UdoraView>(`/udora/links/${linkId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function unlinkUdoraShop(linkId: number) {
  return apiFetch<UdoraView>(`/udora/links/${linkId}`, { method: "DELETE" });
}

export function testUdora(connectionId: number) {
  return apiFetch<UdoraTestResult>(`/udora/connections/${connectionId}/test`, { method: "POST" });
}

export function syncUdoraLink(linkId: number) {
  return apiFetch<{ queued: number; refreshed: number; message: string }>(`/udora/links/${linkId}/sync`, {
    method: "POST",
  });
}

export function previewUdoraLink(linkId: number) {
  return apiFetch<UdoraPreview>(`/udora/links/${linkId}/preview`, { method: "POST" });
}

export function disconnectUdora(connectionId: number) {
  return apiFetch<UdoraView>(`/udora/connections/${connectionId}/disconnect`, { method: "POST" });
}

// The linked Udora shops for the orders Source filter (any role that sees orders).
export function getUdoraFilterShops() {
  return apiFetch<UdoraFilterShop[]>("/udora/filter-shops");
}

export function getUdoraOrderPanel(orderId: number) {
  return apiFetch<UdoraOrderPanel>(`/udora/orders/${orderId}`);
}

export function retryUdoraWriteback(orderId: number, kind: UdoraWritebackKind) {
  return apiFetch<{ status: string }>(`/udora/orders/${orderId}/writeback/${kind}/retry`, { method: "POST" });
}

export function uploadUdoraPhoto(orderId: number, type: "before" | "after", file: File | null, useDriverProof = false) {
  const form = new FormData();
  form.append("type", type);
  if (useDriverProof) form.append("useDriverProof", "true");
  if (file) form.append("photo", file);
  return apiFetch<{ queued: boolean }>(`/udora/orders/${orderId}/photo`, { method: "POST", body: form, signal: within(90_000) });
}

// The webhook URL to paste into the Udora seller account: the API's public
// origin plus the per-shop path the backend returns.
export function udoraWebhookUrl(path: string): string {
  return `${API_URL}${path}`;
}

// Integrations > Google Merchant Center.
export function getMerchantFeed() {
  return apiFetch<MerchantFeedStatus>("/merchant-feed");
}

export function validateMerchantFeed() {
  return apiFetch<MerchantFeedValidation>("/merchant-feed/validate", { method: "POST" });
}

export function setMerchantFeedToken(required: boolean) {
  return apiFetch<MerchantFeedStatus>("/merchant-feed/token", {
    method: "PUT",
    body: JSON.stringify({ required }),
  });
}

// ---- noon.com marketplace (FBPI). Shipped off: every route 404s until the
// platform switch and the shop's noon_marketplace feature are both on. ----
export function noonWebhookUrl(path: string): string {
  return `${API_URL}${path}`;
}
export function getNoonStatus() {
  return apiFetch<NoonStatus>("/noon/status");
}
export function saveNoonKey(input: { keyFile: string; projectCode?: string; countries?: string[] }) {
  return apiFetch<NoonTestResult>("/noon/key", { method: "PUT", body: JSON.stringify(input) });
}
export function updateNoonSettings(input: { countries?: string[]; priceMarkup?: Record<string, number>; stockBuffer?: number; enabled?: boolean }) {
  return apiFetch<NoonStatus>("/noon/settings", { method: "PATCH", body: JSON.stringify(input) });
}
export function testNoonConnection() {
  return apiFetch<NoonTestResult>("/noon/test", { method: "POST" });
}
export function mapNoonWarehouse(warehouseCode: string, outletId: number | null) {
  return apiFetch<NoonStatus>(`/noon/warehouses/${encodeURIComponent(warehouseCode)}`, {
    method: "PUT",
    body: JSON.stringify({ outletId }),
  });
}
export function createNoonWebhookCredentials() {
  return apiFetch<{ webhookPath: string; apiKey: string }>("/noon/webhook-credentials", { method: "POST" });
}
export function disconnectNoon() {
  return apiFetch<NoonStatus>("/noon", { method: "DELETE" });
}
export function listNoonProducts() {
  return apiFetch<NoonProductRow[]>("/noon/products");
}
export function getNoonListing(productId: number) {
  return apiFetch<NoonListingItem[]>(`/noon/products/${productId}`);
}
export function saveNoonListing(productId: number, input: NoonListingInput) {
  return apiFetch<NoonListingItem[]>(`/noon/products/${productId}`, { method: "PUT", body: JSON.stringify(input) });
}
export function pushNoonProduct(productId: number) {
  return apiFetch<NoonListingItem[]>(`/noon/products/${productId}/push`, { method: "POST" });
}
export function refreshNoonProduct(productId: number) {
  return apiFetch<NoonListingItem[]>(`/noon/products/${productId}/refresh`, { method: "POST" });
}
export function bulkSendToNoon(productIds: number[]) {
  return apiFetch<{ results: { productId: number; ok: boolean; error?: string }[] }>("/noon/products/bulk-send", {
    method: "POST",
    body: JSON.stringify({ productIds }),
  });
}
export function searchNoonCategories(q: string) {
  return apiFetch<Record<string, unknown>>(`/noon/categories?q=${encodeURIComponent(q)}`);
}
export function getNoonCategoryAttributes(code: string) {
  return apiFetch<Record<string, unknown>>(`/noon/categories/${encodeURIComponent(code)}/attributes`);
}
export function syncNoonPrices(force = false) {
  return apiFetch<{ sent: number; skipped: string | null }>("/noon/sync/prices", { method: "POST", body: JSON.stringify({ force }) });
}
export function syncNoonStock(force = false) {
  return apiFetch<{ sent: number; skipped: string | null }>("/noon/sync/stock", { method: "POST", body: JSON.stringify({ force }) });
}
export function listNoonOrders() {
  return apiFetch<NoonRecentOrder[]>("/noon/orders");
}
export function retryNoonOrder(orderNr: string) {
  return apiFetch<{ ok: boolean }>(`/noon/orders/${encodeURIComponent(orderNr)}/retry`, { method: "POST" });
}
export function getNoonLog() {
  return apiFetch<NoonLogRow[]>("/noon/log");
}
export function getNoonOrderPanel(orderId: number) {
  return apiFetch<NoonOrderPanel>(`/noon/order/${orderId}`);
}
export function createNoonShipment(orderId: number, input: { courier: "noon" | "own"; courierName?: string; awbNr?: string }) {
  return apiFetch<NoonOrderPanel>(`/noon/order/${orderId}/shipment`, { method: "POST", body: JSON.stringify(input) });
}
export function cancelNoonShipment(orderId: number) {
  return apiFetch<NoonOrderPanel>(`/noon/order/${orderId}/shipment`, { method: "DELETE" });
}
export function uploadNoonInvoice(orderId: number, input: { pdfBase64: string; invoiceNr: string; issuedAt: string }) {
  return apiFetch<NoonOrderPanel>(`/noon/order/${orderId}/invoice`, { method: "POST", body: JSON.stringify(input) });
}

// ---- Deliveroo Retail Platform Suite. Behind the shop's marketplace_channels
// feature; the environment (sandbox or production) is decided by Requital. ----
export function deliverooWebhookUrl(path: string): string {
  return `${API_URL}${path}`;
}
export function getDeliverooOverview() {
  return apiFetch<DeliverooOverview>("/deliveroo/overview");
}
// Deliveroo's "Get Site Brand ID" for a location id, in the shop's own
// environment, with Requital's platform credentials (rate-limited server-side).
export function getDeliverooSiteBrand(siteId: string) {
  return apiFetch<{ siteId: string; brandId: string; environment: "sandbox" | "production" }>(
    `/deliveroo/site-brand?siteId=${encodeURIComponent(siteId)}`,
  );
}
export function syncDeliverooConnection(id: number) {
  return apiFetch<DeliverooSyncResult>(`/deliveroo/connections/${id}/sync`, { method: "POST" });
}
// JPEG, PNG or WebP of at least 1920x1080; the server crops it to 16:9.
export function uploadDeliverooCover(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<DeliverooCover>("/deliveroo/cover-image", { method: "POST", body: formData });
}
export function resetDeliverooCover() {
  return apiFetch<DeliverooCover>("/deliveroo/cover-image", { method: "DELETE" });
}
export function getDeliverooOrderInfo(orderId: number) {
  return apiFetch<DeliverooOrderInfo>(`/deliveroo/orders/${orderId}`);
}
export function updateDeliverooItems(orderId: number, amendments: { itemId: string; finalQuantity: number }[]) {
  return apiFetch<{ ok: boolean }>(`/deliveroo/orders/${orderId}/items`, {
    method: "POST",
    body: JSON.stringify({ amendments }),
  });
}
export function setDeliverooItemPicked(orderId: number, itemId: string, picked: boolean) {
  return felt(apiFetch<{ ok: boolean }>(`/deliveroo/orders/${orderId}/items/${encodeURIComponent(itemId)}/picked`, {
    method: "POST",
    body: JSON.stringify({ picked }),
  }));
}
export function askDeliverooMoreTime(orderId: number, minutes: number) {
  return apiFetch<{ ok: boolean }>(`/deliveroo/orders/${orderId}/more-time`, {
    method: "POST",
    body: JSON.stringify({ minutes }),
  });
}
export function listDeliverooSubstitutions(orderId: number, itemId: string, quantity: number, needle: string) {
  const q = new URLSearchParams({ quantity: String(quantity), ...(needle ? { needle } : {}) });
  return apiFetch<DeliverooSubstitution[]>(
    `/deliveroo/orders/${orderId}/items/${encodeURIComponent(itemId)}/substitutions?${q}`,
  );
}
export function substituteDeliverooItem(orderId: number, itemId: string, substitutionId: string, quantity: number) {
  return apiFetch<{ ok: boolean }>(`/deliveroo/orders/${orderId}/items/${encodeURIComponent(itemId)}/substitute`, {
    method: "POST",
    body: JSON.stringify({ substitutionId, quantity }),
  });
}

// Which pieces each integration still needs for this shop, with the sentence to
// show. Admin only.
export function getIntegrationReadiness() {
  return apiFetch<IntegrationReadiness[]>("/integrations/readiness");
}

// Arabic for shoppers.
export const getTranslationSummary = () => apiFetch<TranslationSummary>("/translations/summary");

export function listTranslations(params: { group: string; search?: string; missing?: boolean; page: number; pageSize: number }) {
  const qs = new URLSearchParams({ group: params.group, page: String(params.page), pageSize: String(params.pageSize) });
  if (params.search) qs.set("search", params.search);
  if (params.missing) qs.set("missing", "true");
  return apiFetch<TranslationList>(`/translations?${qs}`);
}

export const getEntityTranslations = (type: TranslatedType, id: number) =>
  apiFetch<{ enabled: boolean; items: TranslationItem[] }>(`/translations/entity?type=${type}&id=${id}`);

export const saveTranslations = (items: { key: string; ar: string }[]) =>
  apiFetch<{ saved: number }>("/translations", { method: "PUT", body: JSON.stringify({ items }) });

// The Arabic of every product name and description, by translation key. None for a role that may not
// write Arabic: a file without those columns leaves the Arabic alone when it is imported.
export async function listProductArabic(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    for (let page = 1; ; page++) {
      const list = await listTranslations({ group: "products", page, pageSize: 100 });
      for (const i of list.data) if (i.ar) found.set(i.key, i.ar);
      if (page * 100 >= list.total) return found;
    }
  } catch {
    return new Map();
  }
}

export const previewTranslationImport = (file: File) =>
  apiFetch<TranslationImportReport>("/translations/import/preview", { method: "POST", body: importForm(file) });
export const confirmTranslationImport = (file: File) =>
  apiFetch<TranslationImportReport>("/translations/import/confirm", { method: "POST", body: importForm(file) });

export async function downloadTranslations(): Promise<void> {
  await saveFile(await (await apiFetchRaw("/translations/export")).blob(), "arabic.csv");
}

// The till. A step or a payment that got no answer is sent again with the same key: the
// server counts it once.
const POS_WAIT_MS = 20_000;
// Practice mode: the server answers from the practice of this shop (lib/practice.ts).
const practiceHeader = (): Record<string, string> => (practising() ? { "X-Practice": "1" } : {});
const posPost = <T>(path: string, body: object = {}) => apiFetch<T>(`/pos/${path}`, { method: "POST", body: JSON.stringify(body), signal: within(POS_WAIT_MS), headers: practiceHeader() });
const posPut = <T>(path: string, body: object) => apiFetch<T>(`/pos/${path}`, { method: "PUT", body: JSON.stringify(body), signal: within(POS_WAIT_MS), headers: practiceHeader() });
const posGet = <T>(path: string) => apiFetch<T>(`/pos/${path}`, { signal: within(POS_WAIT_MS), headers: practiceHeader() });
export const pos = {
  // Setting practice up and clearing it. Always the real shop, so never with the header.
  practice: {
    state: () => apiFetch<PracticeState>("/pos/practice", { signal: within(POS_WAIT_MS) }),
    real: () => apiFetch<PosStart>("/pos/start", { signal: within(POS_WAIT_MS) }),
    start: (kind: PracticeKind, outletId: number) => apiFetch<PracticeState>("/pos/practice", { method: "POST", body: JSON.stringify({ kind, outletId }) }),
    clear: () => apiFetch<PracticeState>("/pos/practice", { method: "DELETE" }),
  },
  start: () => posGet<PosStart>("start"),
  catalogue: (outletId: number) => posGet<PosCatalogue>(`catalogue?outletId=${outletId}`),
  customers: (search: string) => posGet<PosPerson[]>(`customers?search=${encodeURIComponent(search)}`),
  tabs: (outletId: number) => posGet<PosTab[]>(`tabs?outletId=${outletId}`),
  tab: (key: string) => posGet<PosTab>(`tabs/${key}`),
  steps: (key: string, outletId: number, steps: PosStep[]) => posPost<{ tab: PosTab; refused: { key: string; message: string }[] }>(`tabs/${key}/steps`, { outletId, steps }),
  cancel: (key: string, reason?: string) => posPost<PosTab>(`tabs/${key}/cancel`, { reason }),
  pay: (key: string, data: { key: string; shiftId: number; method: PosWay; amount: number; tendered?: number; reference?: string; giftCode?: string; expectedDue: number; sellAnyway?: boolean }) => posPost<PosTab>(`tabs/${key}/payments`, data),
  ways: (key: string) => posGet<PosWays>(`tabs/${key}/ways`),
  // In the body, never in the address: the code is worth money.
  giftCard: (code: string) => posPost<PosGiftCard>("gift-card", { code }),
  removePayment: (key: string, payment: string, reason: string) => posPost<PosTab>(`tabs/${key}/payments/${payment}/remove`, { reason }),
  finish: (key: string) => posPost<PosTab>(`tabs/${key}/finish`),
  sales: (outletId: number, page: number, search: string) => posGet<{ sales: PosSaleRow[]; more: boolean }>(`sales?${new URLSearchParams({ outletId: String(outletId), page: String(page), ...(search ? { search } : {}) })}`),
  sale: (key: string) => posGet<PosSale>(`sales/${key}`),
  refund: (key: string, data: { key: string; shiftId: number; items: { orderItemId: number; quantity: number }[]; reason: string; method: PosWay; restock: boolean }) => posPost<PosRefunded>(`sales/${key}/refund`, data),
  tills: (outletId: number) => posGet<PosTill[]>(`tills?outletId=${outletId}`),
  addTill: (outletId: number, name: string) => posPost<PosTill[]>("tills", { outletId, name }),
  changeTill: (id: number, data: { name?: string; active?: boolean }) => posPut<PosTill[]>(`tills/${id}`, data),
  openTill: (data: { key: string; tillId: number; openingCash: number }) => posPost<PosTill[]>("shifts", data),
  shift: (id: number) => posGet<PosShiftReport>(`shifts/${id}`),
  cashMove: (id: number, data: { key: string; direction: "in" | "out"; amount: number; reason: string }) => posPost<PosShiftReport>(`shifts/${id}/moves`, data),
  checkCount: (id: number, counts: { method: PosMethod; counted: number }[]) => posPost<{ currency: string; methods: PosMethodLine[] }>(`shifts/${id}/check`, { counts }),
  closeTill: (id: number, counts: { method: PosMethod; counted: number }[], note: string) => posPost<PosShiftReport>(`shifts/${id}/close`, { counts, ...(note && { note }) }),
  day: (outletId: number, date?: string) => posGet<PosDay>(`day?outletId=${outletId}${date ? `&date=${date}` : ""}`),
  plan: (outletId: number) => posGet<PosPlan>(`plan?outletId=${outletId}`),
  savePlan: (plan: PosPlan) => posPut<PosPlan>("plan", plan),
  openTable: (id: number, key: string, guests: number) => posPost<PosTab>(`tables/${id}/open`, { key, guests }),
  setTables: (key: string, tableIds: number[]) => posPut<PosTab>(`tabs/${key}/tables`, { tableIds }),
  split: (key: string, newBill: string, lines: { line: string; quantity: number }[]) => posPost<PosTab[]>(`tabs/${key}/split`, { key: newBill, lines }),
  join: (key: string, from: string) => posPost<PosTab>(`tabs/${key}/join`, { from }),
  choices: () => posGet<PosQuestion[]>("choices"),
  saveChoices: (data: PosQuestionInput, id?: number) => (id ? posPut<PosQuestion[]>(`choices/${id}`, data) : posPost<PosQuestion[]>("choices", data)),
  priceLists: () => posGet<PosPriceListFull[]>("price-lists"),
  savePriceList: (data: PosPriceListInput, id?: number) => (id ? posPut<PosPriceListFull[]>(`price-lists/${id}`, data) : posPost<PosPriceListFull[]>("price-lists", data)),
  removePriceList: (id: number) => apiFetch<PosPriceListFull[]>(`/pos/price-lists/${id}`, { method: "DELETE" }),
  removeChoices: (id: number) => apiFetch<PosQuestion[]>(`/pos/choices/${id}`, { method: "DELETE" }),
  send: (key: string) => posPost<PosTab>(`tabs/${key}/send`),
  callCourse: (key: string, course: number) => posPost<PosTab>(`tabs/${key}/course`, { course }),
  ready: (outletId: number) => posGet<KitchenTicket[]>(`ready?outletId=${outletId}`),
  served: (outletId: number, ids: number[]) => posPost<{ ok: true }>("ready/served", { outletId, ids }),
  kitchen: (outletId: number, stationId: number | null) => posGet<KitchenBoard>(`kitchen?outletId=${outletId}${stationId ? `&stationId=${stationId}` : ""}`),
  kitchenReady: (outletId: number, ids: number[], ready: boolean) => posPost<{ ok: true }>("kitchen/ready", { outletId, ids, ready }),
  kitchenSeen: (outletId: number, ids: number[]) => posPost<{ ok: true }>("kitchen/seen", { outletId, ids }),
  stations: () => posGet<PosStation[]>("stations"),
  saveStations: (stations: (Omit<PosStation, "id"> & { id?: number })[]) => posPut<PosStation[]>("stations", { stations }),
  guests: (outletId: number) => posGet<PosGuests>(`guests?outletId=${outletId}`),
  guestAnswer: (id: number, answer: "accept" | "refuse" | "done", reason?: string) => posPost<{ ok: true }>(`guests/${id}/${answer}`, reason ? { reason } : {}),
  codes: (outletId: number) => posPost<PosCodes>("codes", { outletId }),
  newTableCode: (id: number) => posPost<PosCodes>(`codes/table/${id}`),
  newKioskCode: (outletId: number) => posPost<PosCodes>("codes/kiosk", { outletId }),
  guestMenu: () => posGet<{ collectionIds: number[] }>("guest-menu"),
  saveGuestMenu: (collectionIds: number[]) => posPut<{ collectionIds: number[] }>("guest-menu", { collectionIds }),
  bookings: (outletId: number, day?: string) => posGet<PosBookingDay>(`bookings?outletId=${outletId}${day ? `&day=${day}` : ""}`),
  addBooking: (data: { key: string; outletId: number; day: string; time: string; guests: number; name: string; phone?: string; note?: string; tableId?: number }) => posPost<PosBookingDay>("bookings", data),
  bookingStatus: (id: number, status: "confirmed" | "refused" | "cancelled" | "no_show") => posPost<{ ok: true }>(`bookings/${id}/status`, { status }),
  bookingTable: (id: number, tableId: number) => posPut<{ ok: true }>(`bookings/${id}/table`, { tableId }),
  seatBooking: (id: number, key: string, tableId: number) => posPost<PosTab>(`bookings/${id}/seat`, { key, tableId }),
  closeBookings: (outletId: number, day: string, closed: boolean) => posPut<PosBookingDay>("bookings/day", { outletId, day, closed }),
  settings: () => posGet<PosSettings>("settings"),
  saveSettings: (data: Partial<PosSettings>) => posPut<PosSettings>("settings", data),
};
