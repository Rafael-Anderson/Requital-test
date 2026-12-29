import type {
  AvailableDay,
  AbandonedCartItemInput,
  RecoveredDetails,
  AutoDiscount,
  BioLink,
  BioPageConfig,
  Brand,
  CardProduct,
  Collection,
  CollectionDetail,
  HomepageTemplateSection,
  MenuItem,
  TemplateDetail,
  TemplateSummary,
  CreateOrderPayload,
  CreateOrderResponse,
  ConsentChannel,
  MyConsent,
  MyRecipients,
  LastGiftOrder,
  SavedRecipient,
  SaveRecipientInput,
  MyStoreCredit,
  MyLoyalty,
  Customer,
  CustomerAddress,
  CustomerAuthResult,
  CustomerOrderSummary,
  DeliveryZone,
  OrderLookupResult,
  Outlet,
  RegionsResponse,
  PolicyPage,
  Product,
  SearchResponse,
  Shop,
  SurveyLookupResult,
  FeaturedReview,
  RatingSummary,
  ValidateDiscountResult,
  ValidateGiftCardResult,
  PaymentLinkSummary,
  CustomOrderPay,
} from "./types";
import type { ThemeConfig } from "./theme-config-types";
import type { BookingInfo, GuestMenuData, GuestOrderBody, GuestState, MyTable } from "./guest";
import type { Checked, CompanyInvoicePage, MyCompany, PayStart, QuoteBill, QuotePage, Strokes } from "./company-sales";
import { resolveInternalApiOrigin } from "./api-origin";
import { internalAuthHeaders } from "./internal-auth";
import { readShopParam } from "./i18n/address";
import { getPageLanguage, serverText } from "./i18n/text";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

// Base for every browser `fetch()` to the backend.
//   Browser  -> "/api": a relative, same-origin path. next.config rewrites
//     `/api/*` to the real backend server-side (docs/plans/custom-domain-
//     resolver.md Phase 5), so the request is same-origin with the storefront
//     host and SameSite=Strict customer cookies are actually sent — the whole
//     point of the custom-domain auth fix.
//   Server (RSC/SSR) -> the absolute backend origin: a relative URL has no
//     origin there, and the rewrite doesn't apply to fetches the Next server
//     itself makes. INTERNAL_API_URL (the backend's local origin) when set,
//     else the public one; see lib/api-origin.ts. Browser-facing URLs
//     (resolveImageUrl) always stay on API_URL.
const apiBase = () =>
  typeof window === "undefined"
    ? resolveInternalApiOrigin(process.env.INTERNAL_API_URL, API_URL)
    : "/api";

// The full address of an API path. On an Arabic page every call says so (?lang=ar): the
// answer then carries the shop's Arabic names, and an order or account remembers the
// language. On the server the language comes with the [shop] segment ("rosie~ar").
function api(path: string): string {
  const [, before, param, rest] = /^(\/public\/)([^/?]+)(.*)$/.exec(path) ?? [];
  const shop = param === undefined ? null : readShopParam(param);
  const arabic = shop?.language === "ar" || getPageLanguage() === "ar";
  const clean = shop ? `${before}${shop.shopSlug}${rest}` : path;
  return `${apiBase()}${clean}${arabic ? `${clean.includes("?") ? "&" : "?"}lang=ar` : ""}`;
}

// What went wrong, in the language of the page.
function problem(body: { message?: unknown } | null, status: number): string {
  const said = body?.message;
  if (Array.isArray(said)) return said.map((m) => serverText(String(m))).join(", ");
  return typeof said === "string" ? serverText(said) : serverText(`Request failed (${status})`);
}

// Uploaded theme/product images are stored backend-relative (/uploads/...),
// but the storefront runs on its own origin (:3002) — a bare relative <img
// src> or Metadata icon URL resolves against the storefront origin and
// 404s. Same fix as admin/lib/api.ts's resolveImageUrl. Absolute URLs
// (seed/test data, or a merchant who pastes an external image URL) are left
// untouched. Stays on the absolute backend origin (not `/api`): images are
// unauthenticated, cross-origin `<img>` loads are fine, and SSR needs a real
// URL in the rendered HTML.
export function resolveImageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.startsWith("/") ? `${API_URL}${path}` : path;
}

// An Error that remembers the HTTP status, so a page can tell "this thing does
// not exist" (404) from "the request failed" without parsing the message.
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    // A stable machine-readable reason some endpoints add to an error body (the
    // checkout's "payment_unavailable", "idempotency_key_reused"), so a caller can
    // branch without parsing the message.
    readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

// Server-side reads carry the signed internal-auth header (lib/internal-auth.ts)
// so the backend can bucket them apart from shoppers' own requests. A no-op in
// the browser and whenever INTERNAL_API_SECRET is unset.
async function withInternalAuth(url: string, init?: RequestInit): Promise<RequestInit | undefined> {
  if (typeof window !== "undefined") return init;
  const extra = await internalAuthHeaders(init?.method ?? "GET", url);
  if (Object.keys(extra).length === 0) return init;
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return { ...init, headers };
}

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  const url = api(path);
  const res = await fetch(url, await withInternalAuth(url, init));
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new HttpError(problem(body, res.status), res.status);
  }
  return res.json() as Promise<T>;
}

async function post<T>(path: string, data: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(api(path), {
    method: "POST",
    // The browser attaches a signed-in shopper's session cookie to every call to
    // our own address, and the API refuses such a call without this header.
    headers: { "Content-Type": "application/json", ...csrfHeader() },
    body: JSON.stringify(data),
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new HttpError(
      problem(body, res.status),
      res.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }
  return res.json() as Promise<T>;
}

export async function getShop(shopSlug: string): Promise<Shop> {
  const shop = await get<Shop>(`/public/${shopSlug}`);
  const arabic = readShopParam(shopSlug).language === "ar" || getPageLanguage() === "ar";
  return arabic ? { ...shop, language: "ar" } : shop;
}

export function getPolicyPage(shopSlug: string, type: string) {
  return get<PolicyPage>(`/public/${shopSlug}/policy-pages/${type}`);
}

// Back-in-stock notify-me — not shop-slug-scoped (the backend derives shopId
// from productId itself), same as its own route shape.
export function subscribeNotifyMe(productId: number, email: string, variantId?: number) {
  return post<{ alreadySubscribed: boolean }>(`/notify-subscriptions`, {
    productId,
    variantId,
    email,
  });
}

export function searchProducts(shopSlug: string, query: string, cursor?: string) {
  const qs = new URLSearchParams({ q: query });
  if (cursor) qs.set("cursor", cursor);
  return get<SearchResponse>(`/public/${shopSlug}/search?${qs.toString()}`);
}

export async function unsubscribeNotifyMe(email: string, productId: number) {
  const res = await fetch(
    api(`/notify-subscriptions?email=${encodeURIComponent(email)}&productId=${productId}`),
    { method: "DELETE" },
  );
  if (!res.ok) throw new Error(problem(null, res.status));
  return res.json() as Promise<{ success: boolean }>;
}

export function listCollections(shopSlug: string, previewToken?: string) {
  const qs = previewToken ? `?previewToken=${encodeURIComponent(previewToken)}` : "";
  return get<Collection[]>(`/public/${shopSlug}/collections${qs}`);
}

// Brands with at least one Available product — backs the collection page's
// brand filter. Empty when the shop has no brands (or none in use).
export function listBrands(shopSlug: string, previewToken?: string) {
  const qs = previewToken ? `?previewToken=${encodeURIComponent(previewToken)}` : "";
  return get<Brand[]>(`/public/${shopSlug}/brands${qs}`);
}

// Collection (taxonomy node) detail page — /[shop]/collections/[slug].
// Bug 3 QA-sweep fix: this hit the backend's getCollectionBySlug, which
// used to have no preview bypass at all (unlike its sibling
// listCollections just above) - an unpublished shop's own collection pages
// always 404'd in the theme builder's preview, previewToken or not. Fixed
// on both sides; see public.service.ts's own comment on that method.
export async function getCollectionBySlug(shopSlug: string, slug: string, outletId?: number, previewToken?: string) {
  const params = new URLSearchParams();
  if (outletId !== undefined) params.set("outletId", String(outletId));
  if (previewToken) params.set("previewToken", previewToken);
  params.set("fields", "card");
  const collection = await get<CollectionDetail>(`/public/${shopSlug}/collections/${slug}?${params.toString()}`);
  return { ...collection, products: collection.products.map(resolveProductImage) };
}

// The collection itself (name, texts, search listing) without its products: for the page's
// title and breadcrumb, which would otherwise read the whole list a second time.
export function getCollectionTexts(shopSlug: string, slug: string) {
  return get<CollectionDetail>(`/public/${shopSlug}/collections/${slug}?fields=none`);
}

export function listTemplates(shopSlug: string) {
  return get<TemplateSummary[]>(`/public/${shopSlug}/templates`);
}

export async function getTemplate(shopSlug: string, slug: string, outletId?: number) {
  const qs = outletId !== undefined ? `?outletId=${outletId}` : "";
  const template = await get<TemplateDetail>(`/public/${shopSlug}/templates/${slug}${qs}`);
  return { ...template, products: template.products.map(resolveProductImage) };
}

// Storefront Home tab, 'templates' mode.
export async function getHomepageTemplates(shopSlug: string, outletId?: number) {
  const qs = outletId !== undefined ? `?outletId=${outletId}` : "";
  const sections = await get<HomepageTemplateSection[]>(`/public/${shopSlug}/homepage-templates${qs}`);
  return sections.map((s) => ({ ...s, products: s.products.map(resolveProductImage) }));
}

// Storefront top-bar "Menu" — direct Collection links + Dropdowns.
export function getMenu(shopSlug: string, previewToken?: string) {
  const qs = previewToken ? `?previewToken=${encodeURIComponent(previewToken)}` : "";
  return get<MenuItem[]>(`/public/${shopSlug}/menu${qs}`);
}

// New visual theme builder's storefront-facing config read. Returns null
// when the shop has no published new-system theme — callers fall back to
// the legacy homepageLayout/topBarLayout/etc. dispatch in that case (see
// shop-context.tsx's own ThemeConfig fetch, and app/[shop]/page.tsx,
// TopBar.tsx, Footer.tsx).
export async function getThemeConfig(
  shopSlug: string,
  opts: { preview: boolean; themeId?: number },
): Promise<ThemeConfig | null> {
  const params = new URLSearchParams();
  if (opts.preview) params.set("preview", "true");
  if (opts.themeId !== undefined) params.set("themeId", String(opts.themeId));
  const qs = params.toString();
  const url = api(`/public/${shopSlug}/theme-config${qs ? `?${qs}` : ""}`);
  const res = await fetch(url, await withInternalAuth(url));
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new HttpError(problem(body, res.status), res.status);
  }
  // A shop with no published theme answers 200 with an EMPTY body (the API returns null).
  // That is a real answer ("legacy layout"), not a failure, so it must not throw: the server
  // layout tells the two apart to decide whether it can seed ShopProvider.
  const text = await res.text();
  return text ? (JSON.parse(text) as ThemeConfig) : null;
}

export function getBioLinks(shopSlug: string) {
  return get<BioLink[]>(`/public/${shopSlug}/bio-links`);
}

export function getBioPageConfig(shopSlug: string) {
  return get<BioPageConfig>(`/public/${shopSlug}/bio-page-config`);
}

// Every rendered bio-link href points here (not straight to the external
// URL / product page / social URL) so clicks are tracked server-side before
// the redirect — see backend PublicBioLinksController.
export function bioLinkClickUrl(id: number): string {
  return `${API_URL}/public/bio-links/${id}/click`;
}

// Resolved once here, at the single point products enter the app — every
// render site (grid/list cards, product detail, cart, which persists the
// thumbnail it's given into localStorage via addItem) just uses
// product.thumbnail directly rather than each needing its own
// resolveImageUrl call.
function resolveProductImage<P extends CardProduct>(p: P): P {
  return {
    ...p,
    thumbnail: resolveImageUrl(p.thumbnail) ?? p.thumbnail,
    images: (p.images ?? []).map((img) => ({ ...img, url: resolveImageUrl(img.url) ?? img.url })),
    variants: (p.variants ?? []).map((v) => ({ ...v, imageUrl: resolveImageUrl(v.imageUrl) })),
  };
}

export async function listProducts(
  shopSlug: string,
  outletId?: number,
  collectionId?: number,
  isCheckoutAddon?: boolean,
  previewToken?: string,
  brandId?: number,
  // The first so many only. A big shop has over a thousand products and most sections
  // show a handful, so say how many whenever that is known.
  limit?: number,
) {
  const params = new URLSearchParams();
  if (outletId !== undefined) params.set("outletId", String(outletId));
  if (collectionId !== undefined) params.set("collectionId", String(collectionId));
  if (isCheckoutAddon !== undefined) params.set("isCheckoutAddon", String(isCheckoutAddon));
  if (previewToken) params.set("previewToken", previewToken);
  if (brandId !== undefined) params.set("brandId", String(brandId));
  if (limit !== undefined) params.set("limit", String(limit));
  params.set("fields", "card");
  const products = await get<CardProduct[]>(`/public/${shopSlug}/products?${params.toString()}`);
  return products.map(resolveProductImage);
}

// Kept alongside getProductBySlug (not replaced by it) — the id-based
// product route still needs to resolve a product by id to find its slug
// and redirect, so old shared links don't break.
export async function getProduct(shopSlug: string, id: number, outletId?: number) {
  const qs = outletId !== undefined ? `?outletId=${outletId}` : "";
  const product = await get<Product>(`/public/${shopSlug}/products/${id}${qs}`);
  return resolveProductImage(product);
}

// Bug 3 QA-sweep fix: same missing preview-bypass gap as getCollectionBySlug
// above, on the product detail read.
export async function getProductBySlug(shopSlug: string, slug: string, outletId?: number, previewToken?: string) {
  const params = new URLSearchParams();
  if (outletId !== undefined) params.set("outletId", String(outletId));
  if (previewToken) params.set("previewToken", previewToken);
  const qs = params.size > 0 ? `?${params.toString()}` : "";
  const product = await get<Product>(`/public/${shopSlug}/products/slug/${slug}${qs}`);
  return resolveProductImage(product);
}

// Template-first, same-collection fallback — see RelatedProducts.tsx and
// the backend's PublicService.getRelatedProducts (Phase 8.4).
export async function getRelatedProducts(shopSlug: string, slug: string, outletId?: number) {
  const qs = outletId !== undefined ? `?outletId=${outletId}` : "";
  const products = await get<Product[]>(`/public/${shopSlug}/products/slug/${slug}/related${qs}`);
  return products.map(resolveProductImage);
}

export function listOutlets(shopSlug: string, previewToken?: string) {
  const qs = previewToken ? `?previewToken=${encodeURIComponent(previewToken)}` : "";
  return get<Outlet[]>(`/public/${shopSlug}/outlets${qs}`);
}

export function getCartNames(shopSlug: string, productIds: string, variantIds: string) {
  return get<{ products: { id: number; name: string }[]; variants: { id: number; label: string }[] }>(
    `/public/${shopSlug}/cart-names?products=${productIds}&variants=${variantIds}`,
  );
}

export function getRegions(shopSlug: string) {
  return get<RegionsResponse>(`/public/${shopSlug}/regions`);
}

export function listDeliveryZones(shopSlug: string, outletId: number) {
  return get<DeliveryZone[]>(`/public/${shopSlug}/outlets/${outletId}/delivery-zones`);
}

// Delivery fee + totals for the cart in its current state (POST delivery-quote).
// Money fields are decimal strings in the shop currency, rounded to its minor
// unit; null when a fee cannot be given (needs_address / unavailable).
export type DeliveryQuoteStatus = "quoted" | "pickup_free" | "needs_address" | "unavailable";
export interface DeliveryQuote {
  status: DeliveryQuoteStatus;
  reason: string | null;
  zone: string | null;
  currency: string;
  subtotal: string | null;
  discountAmount: string | null;
  discountCode: string | null;
  taxAmount: string | null;
  deliveryFee: string | null;
  total: string | null;
}
export interface DeliveryQuoteRequest {
  outletId: number;
  orderType: "delivery" | "pickup";
  regionId?: number;
  area?: string;
  latitude?: number;
  longitude?: number;
  // Maps was unavailable and no pin was given: the typed address stands in.
  addressManual?: boolean;
  discountCode?: string;
  // Only for a shop with managed dates: some have their own delivery fee.
  deliveryDate?: string;
  items: { productId: number; variantId?: number; quantity: number; giftCardAmount?: number }[];
}
export function quoteDelivery(shopSlug: string, payload: DeliveryQuoteRequest, signal?: AbortSignal) {
  // authedFetch, not post: a logged-in shopper carries the customer session
  // cookie, and any POST under /public/:shop then needs the CSRF header (the
  // backend 403s without it). Logged out it behaves like a plain POST.
  return authedFetch<DeliveryQuote>(shopSlug, `/public/${shopSlug}/delivery-quote`, {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function getAvailability(shopSlug: string, q: { outletId: number; orderType: "delivery" | "pickup"; from: string; days: number; productIds: number[] }, signal?: AbortSignal) {
  const params = new URLSearchParams({ outletId: String(q.outletId), orderType: q.orderType, from: q.from, days: String(q.days) });
  if (q.productIds.length) params.set("productIds", q.productIds.join(","));
  return get<{ required: boolean; days: AvailableDay[] }>(`/public/${shopSlug}/availability?${params}`, { signal, cache: "no-store" });
}

export async function createOrder(shopSlug: string, payload: CreateOrderPayload, signedIn = false) {
  // A signed-in shopper's order goes to their account. The API takes the order
  // either way, so a session that ran out is renewed first; if it cannot be, the
  // order is placed as a guest.
  if (signedIn && !payload.useStoreCredit) await getMyProfile(shopSlug).catch(() => undefined);
  // Spending store credit needs the customer session, and a mutating call with
  // the session cookie needs the CSRF header: authedFetch carries both.
  if (payload.useStoreCredit) {
    return authedFetch<CreateOrderResponse>(shopSlug, `/public/${shopSlug}/orders`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
  return post<CreateOrderResponse>(`/public/${shopSlug}/orders`, payload);
}

// The logged-in shopper's own store credit (CUS-6).
export function getMyLoyalty(shopSlug: string) {
  return authedFetch<MyLoyalty>(shopSlug, `/public/${shopSlug}/account/loyalty`);
}

export function getMyStoreCredit(shopSlug: string) {
  return authedFetch<MyStoreCredit>(shopSlug, `/public/${shopSlug}/account/store-credit`);
}

export function validateDiscount(
  shopSlug: string,
  data: {
    code: string;
    cartSubtotal: number;
    productIds?: number[];
    collectionIds?: number[];
    items?: { productId: number; variantId?: number; quantity: number; giftCardAmount?: number }[];
  },
) {
  return post<ValidateDiscountResult>(`/public/${shopSlug}/discounts/validate`, data);
}

// Every live auto-apply discount for this shop — no code, no cart-total
// round trip. See lib/auto-discounts.ts for how product cards/PDP turn this
// into a struck-through price.
export function listActiveAutoDiscounts(shopSlug: string) {
  return get<AutoDiscount[]>(`/public/${shopSlug}/discounts/auto`);
}

// ONB-4 404 log: reported by the not-found state so the merchant can see which
// missing URLs are actually being requested. Fire-and-forget and advisory: it
// never throws and never affects the page. Sends only a path and the referrer.
export function reportNotFound(shopSlug: string, path: string, referrer: string): void {
  fetch(api(`/public/${shopSlug}/404-log`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, ...(referrer ? { referrer } : {}) }),
    keepalive: true,
  }).catch(() => {});
}

// F9: the shopper's Google Maps failed with a named error. Reported so the
// merchant (and Requital) can see a key or referrer problem on THIS host, which
// the admin cannot see for a custom domain. Fire-and-forget and advisory: never
// throws, never shown to the shopper, no cookies sent (so no CSRF exchange), and
// only the error code and this page's host leave the browser.
export function reportMapsError(shopSlug: string, code: string, host: string): void {
  fetch(api(`/public/${shopSlug}/maps-error`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, host }),
    credentials: "omit",
    keepalive: true,
  }).catch(() => {});
}

// The map was drawn on this address. Platform staff watch it for a shop's own web address,
// which has to be on the list of the Google key. Same terms as reportMapsError.
export function reportMapsWorking(shopSlug: string, host: string): void {
  fetch(api(`/public/${shopSlug}/maps-ok`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ host }),
    credentials: "omit",
    keepalive: true,
  }).catch(() => {});
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  displayName: string;
}
// Manual address lookup through the backend's Nominatim proxy (the "Find on map"
// fallback). Only ever called from a button press, never while typing.
export function geocodeAddress(shopSlug: string, query: string) {
  return get<GeocodeResult>(`/public/${shopSlug}/geocode?q=${encodeURIComponent(query)}`);
}

export function validateGiftCard(shopSlug: string, code: string) {
  return post<ValidateGiftCardResult>(`/public/${shopSlug}/gift-cards/validate`, { code });
}

// A 409 (email already subscribed) reads as success to the shopper — they
// asked to be on the list and they already are — so it's folded into the
// resolved value rather than thrown like a real failure. Doesn't reuse the
// generic post() helper since that always throws on a non-2xx status.
export async function subscribeNewsletter(
  shopSlug: string,
  email: string,
): Promise<{ alreadySubscribed: boolean; confirmationRequired: boolean }> {
  const res = await fetch(api(`/public/${shopSlug}/newsletter-subscribe`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (res.status === 409) return { alreadySubscribed: true, confirmationRequired: false };
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(
      problem(body, res.status),
    );
  }
  // MKT-1: with email campaigns on, a new subscription must be confirmed from the email.
  const body = (await res.json().catch(() => null)) as { confirmationRequired?: boolean } | null;
  return { alreadySubscribed: false, confirmationRequired: body?.confirmationRequired === true };
}

// MKT-1. Token-only email links. A lookup never changes anything; the POST does.
export function lookupCampaignUnsubscribe(token: string) {
  return get<{ shopName: string }>(`/public/campaigns/unsubscribe?token=${encodeURIComponent(token)}`);
}
export function confirmCampaignUnsubscribe(token: string) {
  return post<{ unsubscribed: boolean }>(`/public/campaigns/unsubscribe?token=${encodeURIComponent(token)}`, {});
}
export function lookupReminders(token: string) {
  return get<{ shopName: string }>(`/public/reminders/stop?token=${encodeURIComponent(token)}`);
}
export function stopReminders(token: string) {
  return post<{ unsubscribed: boolean }>(`/public/reminders/stop?token=${encodeURIComponent(token)}`, {});
}
export function lookupNewsletterConfirm(token: string) {
  return get<{ shopName: string; confirmed: boolean }>(`/public/newsletter/confirm?token=${encodeURIComponent(token)}`);
}
export function confirmNewsletter(token: string) {
  return post<{ confirmed: boolean }>(`/public/newsletter/confirm?token=${encodeURIComponent(token)}`, {});
}

// Fired once name+phone are both filled in at checkout — see
// AbandonedCartsService.capture. Never surfaced to the shopper; call sites
// fire-and-forget this.
export function captureAbandonedCart(
  shopSlug: string,
  data: {
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    outletId?: number;
    cartItems: AbandonedCartItemInput[];
  },
) {
  return post<{ captured: true }>(`/public/${shopSlug}/abandoned-carts`, data);
}

// Not shop-scoped — same reasoning as lookupOrder above (recoverToken is
// globally unique and self-sufficient).
export function recoverAbandonedCart(token: string) {
  return get<{ cartItems: AbandonedCartItemInput[]; outletId: number | null; details: RecoveredDetails | null }>(
    `/public/abandoned-carts/recover?token=${encodeURIComponent(token)}`,
  );
}

// Not shop-scoped — the tracking token alone identifies the order (see
// backend PublicOrderLookupController), so this hits /public/orders/lookup
// directly rather than /public/:shopSlug/....
//
// `shopSlug` is optional: the order confirmation page passes its own shop so a
// token of another shop answers the same 404 as an unknown one; the tracking
// page's free-text lookup does not. `no-store` because the confirmation page
// polls this while a payment is being confirmed.
export function lookupOrder(token: string, shopSlug?: string) {
  const qs = `token=${encodeURIComponent(token)}${shopSlug ? `&shop=${encodeURIComponent(shopSlug)}` : ""}`;
  return get<OrderLookupResult>(`/public/orders/lookup?${qs}`, { cache: "no-store" });
}

// Not shop-scoped — same reasoning as lookupOrder above (the token alone is
// globally unique and self-sufficient, see backend PublicSurveyController).
export function lookupSurvey(token: string) {
  return get<SurveyLookupResult>(`/public/surveys/lookup?token=${encodeURIComponent(token)}`);
}

export function listFeaturedReviews(shopSlug: string, opts: { limit?: number; minRating?: number } = {}) {
  const qs = new URLSearchParams();
  if (opts.limit) qs.set("limit", String(opts.limit));
  if (opts.minRating) qs.set("minRating", String(opts.minRating));
  const q = qs.toString();
  return get<FeaturedReview[]>(`/public/${shopSlug}/reviews/featured${q ? `?${q}` : ""}`);
}

export function getRatingSummary(shopSlug: string, previewToken?: string) {
  const qs = previewToken ? `?previewToken=${encodeURIComponent(previewToken)}` : "";
  return get<{ summary: RatingSummary | null }>(`/public/${shopSlug}/reviews/summary${qs}`);
}

// Token-only, idempotent. Re-granting is not supported: the survey is single-shot.
export function withdrawSurveyConsent(token: string) {
  return post<{ withdrawn: boolean }>(`/public/surveys/withdraw-consent?token=${encodeURIComponent(token)}`, {});
}

export function submitSurvey(token: string, data: { rating: number; comment?: string; publishConsent?: boolean }) {
  return post<{ success: boolean }>(`/public/surveys/submit?token=${encodeURIComponent(token)}`, data);
}

// --- Guests of a restaurant: the code on a table, the kiosk, booking a table ---
const withToken = (path: string, token: string) => `${path}?token=${encodeURIComponent(token)}`;

export const getTableMenu = (shopSlug: string, token: string) => get<GuestMenuData>(withToken(`/public/${shopSlug}/table`, token));
export const getTableOrders = (shopSlug: string, token: string, keys: string[]) => get<GuestState[]>(`${withToken(`/public/${shopSlug}/table/orders`, token)}&keys=${keys.join(",")}`);
export const orderAtTable = (shopSlug: string, token: string, order: GuestOrderBody) => post<GuestState>(withToken(`/public/${shopSlug}/table/orders`, token), order);
export const callToTable = (shopSlug: string, token: string, key: string, kind: "bill" | "help") => post<GuestState>(withToken(`/public/${shopSlug}/table/call`, token), { key, kind });
export const getKioskMenu = (shopSlug: string, token: string) => get<GuestMenuData>(withToken(`/public/${shopSlug}/kiosk`, token));
export const orderAtKiosk = (shopSlug: string, token: string, order: GuestOrderBody & { takeAway: boolean; place?: string }) => post<{ number: number; total: string; currency: string; leftOut: number[] }>(withToken(`/public/${shopSlug}/kiosk/orders`, token), order);
export const getBookingInfo = (shopSlug: string) => get<BookingInfo>(`/public/${shopSlug}/booking`);
export const getBookingTimes = (shopSlug: string, outletId: number, day: string, guests: number) => get<{ times: string[] }>(`/public/${shopSlug}/booking/times?outletId=${outletId}&day=${day}&guests=${guests}`);
export const bookTable = (shopSlug: string, data: { key: string; outletId: number; startsAt: string; guests: number; name: string; phone: string; note?: string }) => post<{ token: string }>(`/public/${shopSlug}/booking`, data);
export const getMyTable = (shopSlug: string, token: string) => get<MyTable>(withToken(`/public/${shopSlug}/booking/mine`, token));
export const cancelMyTable = (shopSlug: string, token: string) => post<MyTable>(withToken(`/public/${shopSlug}/booking/cancel`, token), {});

// --- Customer accounts ---
//
// Session-cookie migration (security audit finding #1), phase 3 — the
// customer session is an httpOnly cookie now, Path-scoped per shop by the
// backend (see backend/src/customer-auth/customer-auth.constants.ts), not a
// bearer token in localStorage. `getStoredAuth`/`setStoredAuth`/
// StoredCustomerAuth are gone entirely — there is no client-side token to
// store; per-shop isolation now comes from the cookie's own Path scoping
// instead of a per-shop localStorage key.
//
// CSRF token distribution — held in memory only (never localStorage, same
// reasoning as the token itself), one variable per loaded page — a real
// browser page is always exactly one shop's storefront at a time, so there
// is no cross-shop confusion risk the way the old per-shop localStorage key
// had to guard against. Originally going to be read via `document.cookie`
// off a non-httpOnly CSRF cookie; that would only ever have worked in local
// dev, where every app shares the bare `localhost` hostname — in
// production {shop}.requital.io can never read a cookie set by
// api.requital.io via document.cookie, cookies don't cross hostnames. The
// backend instead echoes the token on the X-CSRF-Token *response* header of
// every request that mints or refreshes one (register/login/refresh, and
// getMyProfile below) — see backend common/csrf.ts's own
// CSRF_RESPONSE_HEADER comment, and admin/lib/api.ts's identical mechanism.
let customerCsrfToken: string | null = null;
function csrfHeader(): Record<string, string> {
  return customerCsrfToken ? { "X-CSRF-Token": customerCsrfToken } : {};
}

// Authenticated fetch wrapper — mirrors admin/lib/api.ts's apiFetch
// (credentialed fetch + CSRF header + one silent refresh-and-retry on 401),
// scaled down to this app's simpler get/post shape rather than a full copy.
async function authedFetch<T>(shopSlug: string, path: string, init: RequestInit = {}, isRetry = false): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const csrfToken = method !== "GET" && method !== "HEAD" ? customerCsrfToken : null;
  const res = await fetch(api(path), {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...init.headers,
    },
  });
  const freshCsrfToken = res.headers.get("X-CSRF-Token");
  if (freshCsrfToken) customerCsrfToken = freshCsrfToken;
  if (res.status === 401 && !isRetry) {
    try {
      const refreshRes = await fetch(api(`/public/${shopSlug}/auth/refresh`), {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": customerCsrfToken ?? "" },
      });
      const refreshedCsrfToken = refreshRes.headers.get("X-CSRF-Token");
      if (refreshedCsrfToken) customerCsrfToken = refreshedCsrfToken;
      if (!refreshRes.ok) throw new Error("Refresh failed");
      return authedFetch<T>(shopSlug, path, init, true);
    } catch {
      throw new Error(serverText("Your session has expired. Please log in again"));
    }
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new HttpError(
      problem(body, res.status),
      res.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function credentialedPost<T>(path: string, data: unknown): Promise<T> {
  const res = await fetch(api(path), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const freshCsrfToken = res.headers.get("X-CSRF-Token");
  if (freshCsrfToken) customerCsrfToken = freshCsrfToken;
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new HttpError(
      problem(body, res.status),
      res.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }
  return res.json() as Promise<T>;
}

export interface RegisterInput {
  name: string;
  phone: string;
  email?: string;
  password: string;
  phoneProof?: string;
  // The number (or email) already has an account that is not this person's.
  separateAccount?: boolean;
}

export function registerCustomer(
  shopSlug: string,
  data: RegisterInput,
) {
  return credentialedPost<CustomerAuthResult>(`/public/${shopSlug}/auth/register`, data);
}

// Phone one-time code (only for a shop with shop.phoneOtpRequired). The send
// answer is always the same, so it carries nothing to read.
export async function sendPhoneOtp(shopSlug: string, phone: string): Promise<void> {
  await post<unknown>(`/public/${shopSlug}/auth/phone-otp/send`, { phone });
}

export function verifyPhoneOtp(shopSlug: string, phone: string, code: string) {
  return post<{ proof: string }>(`/public/${shopSlug}/auth/phone-otp/verify`, { phone, code });
}

export function loginCustomer(shopSlug: string, data: { identifier: string; password: string }) {
  return credentialedPost<CustomerAuthResult>(`/public/${shopSlug}/auth/login`, data);
}

// httpOnly cookies can't be cleared by client JS — this is a real network
// call now, not a synchronous local-storage removal. Best-effort: the
// caller (lib/auth.tsx) clears local `customer` state regardless of whether
// this round-trip succeeds, same as before.
export async function logoutCustomer(shopSlug: string) {
  await fetch(api(`/public/${shopSlug}/auth/logout`), {
    method: "POST",
    credentials: "include",
    headers: { "X-CSRF-Token": customerCsrfToken ?? "" },
  }).catch(() => undefined);
}

export function forgotCustomerPassword(shopSlug: string, email: string) {
  return post<{ success: boolean; devResetLink?: string }>(`/public/${shopSlug}/auth/forgot-password`, { email });
}

export function resetCustomerPassword(shopSlug: string, token: string, newPassword: string) {
  return post<{ success: boolean }>(`/public/${shopSlug}/auth/reset-password`, { token, newPassword });
}

export function getMyProfile(shopSlug: string) {
  return authedFetch<Customer>(shopSlug, `/public/${shopSlug}/account/profile`);
}

// Public and token-bearing, like resetCustomerPassword: the link is opened from an inbox.
export function verifyCustomerEmail(shopSlug: string, token: string) {
  return post<{ success: boolean }>(`/public/${shopSlug}/auth/verify-email`, { token });
}

// Re-sends the verification link to the address on the account (generic answer, limited per account).
export function requestEmailVerification(shopSlug: string) {
  return authedFetch<{ success: boolean }>(shopSlug, `/public/${shopSlug}/account/email/verification`, {
    method: "POST",
  });
}

// currentPassword is required by the server only to change the email of an account whose email is verified.
export function updateMyProfile(
  shopSlug: string,
  data: Partial<{ name: string; email: string; phone: string; currentPassword: string }>,
) {
  return authedFetch<Customer>(shopSlug, `/public/${shopSlug}/account/profile`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function getMyOrders(shopSlug: string) {
  return authedFetch<CustomerOrderSummary[]>(shopSlug, `/public/${shopSlug}/account/orders`);
}

export function getMyOrder(shopSlug: string, id: number) {
  return authedFetch<CustomerOrderSummary>(shopSlug, `/public/${shopSlug}/account/orders/${id}`);
}

// Wishlist. The raw-ids call is the hot one — lib/wishlist.tsx reads it on
// mount for a logged-in shopper to drive every product card's heart state,
// so it stays a single-row backend read (no product resolution). The
// resolved-products call is only for the /account/wishlist page itself.
// Mutations go through authedFetch, so the CSRF header is auto-attached.
export function getMyWishlistIds(shopSlug: string) {
  return authedFetch<number[]>(shopSlug, `/public/${shopSlug}/account/wishlist`);
}

export async function getMyWishlistProducts(shopSlug: string) {
  const products = await authedFetch<Product[]>(
    shopSlug,
    `/public/${shopSlug}/account/wishlist/products`,
  );
  return products.map(resolveProductImage);
}

export function addToWishlist(shopSlug: string, productId: number) {
  return authedFetch<{ productIds: number[] }>(shopSlug, `/public/${shopSlug}/account/wishlist`, {
    method: "POST",
    body: JSON.stringify({ productId }),
  });
}

export function removeFromWishlist(shopSlug: string, productId: number) {
  return authedFetch<{ productIds: number[] }>(
    shopSlug,
    `/public/${shopSlug}/account/wishlist/${productId}`,
    { method: "DELETE" },
  );
}

// UAE PDPL: full export of the shopper's own data on this shop (profile,
// addresses, orders) as a plain object — the caller (Privacy card) turns
// this into a downloadable file client-side, same reasoning as
// getMyInvoiceHtml not just navigating the browser to the URL directly:
// the endpoint needs the customer's bearer token attached, which a plain
// `<a href>`/browser navigation can't do.
export function exportMyData(shopSlug: string) {
  return authedFetch<Record<string, unknown>>(shopSlug, `/public/${shopSlug}/account/export`);
}

// CUS-11: the shopper's marketing-consent toggles. Wording and version come from
// the server; the client only ever sends a channel and a boolean.
export function getMyConsent(shopSlug: string) {
  return authedFetch<MyConsent>(shopSlug, `/public/${shopSlug}/account/consent`);
}

export function setMyConsent(shopSlug: string, channel: ConsentChannel, granted: boolean) {
  return authedFetch<{ channels: MyConsent["channels"] }>(shopSlug, `/public/${shopSlug}/account/consent`, {
    method: "PUT",
    body: JSON.stringify({ channel, granted }),
  });
}

export interface RequestDeletionResult {
  alreadyDeleted: boolean;
  confirmationToken?: string;
  expiresInMinutes?: number;
}

// Step 1 of 2 — see backend CustomerAccountService.requestDeletion. The
// returned confirmationToken is only ever held in memory for the few
// seconds between this call and confirmMyAccountDeletion below, both fired
// back-to-back from the same confirmation-modal click — never persisted,
// never shown to the user as a value they'd need to copy/paste.
export function requestMyAccountDeletion(shopSlug: string) {
  return authedFetch<RequestDeletionResult>(shopSlug, `/public/${shopSlug}/account/me`, {
    method: "DELETE",
  });
}

// Step 2 of 2 — executes the anonymisation.
export function confirmMyAccountDeletion(shopSlug: string, token: string) {
  return authedFetch<{ success: boolean }>(
    shopSlug,
    `/public/${shopSlug}/account/me/confirm?token=${encodeURIComponent(token)}`,
    { method: "DELETE" },
  );
}

// Text-returning twin of authedFetch above — the invoice endpoint responds
// with text/html (a printable document), not JSON, so it can't go through
// authedFetch's always-JSON-parse response handling. Same cookie/401-
// refresh-retry contract otherwise (GET-only, so no CSRF header needed on
// the request itself).
async function authedFetchText(shopSlug: string, path: string, isRetry = false): Promise<string> {
  const res = await fetch(api(path), { credentials: "include" });
  if (res.status === 401 && !isRetry) {
    try {
      const refreshRes = await fetch(api(`/public/${shopSlug}/auth/refresh`), {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": customerCsrfToken ?? "" },
      });
      const refreshedCsrfToken = refreshRes.headers.get("X-CSRF-Token");
      if (refreshedCsrfToken) customerCsrfToken = refreshedCsrfToken;
      if (!refreshRes.ok) throw new Error("Refresh failed");
      return authedFetchText(shopSlug, path, true);
    } catch {
      throw new Error(serverText("Your session has expired. Please log in again"));
    }
  }
  if (!res.ok) {
    throw new Error(problem(null, res.status));
  }
  return res.text();
}

// Earlier guest orders are added only with a proof: the order's tracking code, or
// a link sent to the email address on the order.
export function addOrderByCode(shopSlug: string, trackingCode: string) {
  return authedFetch<{ added: number }>(shopSlug, `/public/${shopSlug}/account/orders/add-by-code`, {
    method: "POST",
    body: JSON.stringify({ trackingCode }),
  });
}

export function requestOrdersLink(shopSlug: string, email: string) {
  return authedFetch<{ success: boolean }>(shopSlug, `/public/${shopSlug}/account/orders/add-by-email`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function confirmOrdersLink(shopSlug: string, token: string) {
  return authedFetch<{ added: number }>(shopSlug, `/public/${shopSlug}/account/orders/add-by-email/confirm`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function getMyInvoiceHtml(shopSlug: string, orderId: number) {
  return authedFetchText(shopSlug, `/public/${shopSlug}/account/orders/${orderId}/invoice`);
}

export function listMyAddresses(shopSlug: string) {
  return authedFetch<CustomerAddress[]>(shopSlug, `/public/${shopSlug}/account/addresses`);
}

export function createMyAddress(
  shopSlug: string,
  data: Omit<CustomerAddress, "id" | "region">,
) {
  return authedFetch<CustomerAddress>(shopSlug, `/public/${shopSlug}/account/addresses`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateMyAddress(
  shopSlug: string,
  addressId: string,
  data: Partial<Omit<CustomerAddress, "id" | "region">>,
) {
  return authedFetch<CustomerAddress>(shopSlug, `/public/${shopSlug}/account/addresses/${addressId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteMyAddress(shopSlug: string, addressId: string) {
  return authedFetch<{ id: string; deleted: boolean }>(shopSlug, `/public/${shopSlug}/account/addresses/${addressId}`, {
    method: "DELETE",
  });
}

// The people a customer sends gifts to.
export function listMyRecipients(shopSlug: string) {
  return authedFetch<MyRecipients>(shopSlug, `/public/${shopSlug}/account/recipients`);
}

export function saveMyRecipient(shopSlug: string, id: number | null, data: SaveRecipientInput) {
  return authedFetch<SavedRecipient>(shopSlug, `/public/${shopSlug}/account/recipients${id === null ? "" : `/${id}`}`, {
    method: id === null ? "POST" : "PUT",
    body: JSON.stringify(data),
  });
}

export function deleteMyRecipient(shopSlug: string, id: number) {
  return authedFetch<{ deleted: boolean }>(shopSlug, `/public/${shopSlug}/account/recipients/${id}`, { method: "DELETE" });
}

export function getLastGiftOrder(shopSlug: string, id: number) {
  return authedFetch<LastGiftOrder>(shopSlug, `/public/${shopSlug}/account/recipients/${id}/last-order`);
}

// --- Companies: a quote and an invoice by the link the shop sent, and the company of a
// signed-in shopper ---
const quotePath = (shopSlug: string, token: string) => `/public/${shopSlug}/quotes/${encodeURIComponent(token)}`;
const companyInvoicePath = (shopSlug: string, token: string) => `/public/${shopSlug}/company-invoices/${encodeURIComponent(token)}`;
const myCompanyPath = (shopSlug: string, id: number) => `/public/${shopSlug}/account/companies/${id}`;

export const getQuote = (shopSlug: string, token: string) => get<QuotePage>(quotePath(shopSlug, token), { cache: "no-store" });
export const markQuoteSeen = (shopSlug: string, token: string, version: number) => post<unknown>(`${quotePath(shopSlug, token)}/seen`, { version });
export const priceQuote = (shopSlug: string, token: string, data: { version: number; extras: string[] }, signal?: AbortSignal) => post<QuoteBill>(`${quotePath(shopSlug, token)}/price`, data, signal);
export const acceptQuote = (shopSlug: string, token: string, data: { version: number; extras: string[]; total: number; name: string; typed?: string; drawn?: Strokes }) => post<QuotePage>(`${quotePath(shopSlug, token)}/accept`, data);
export const declineQuote = (shopSlug: string, token: string, data: { version: number; name?: string; reason?: string }) => post<QuotePage>(`${quotePath(shopSlug, token)}/decline`, data);
export const askAboutQuote = (shopSlug: string, token: string, data: { name: string; text: string }) => post<QuotePage>(`${quotePath(shopSlug, token)}/question`, data);
export const payQuote = (shopSlug: string, token: string, what: "deposit" | "all") => post<PayStart>(`${quotePath(shopSlug, token)}/pay`, { what });
export const checkQuotePayment = (shopSlug: string, token: string) => post<Checked<QuotePage>>(`${quotePath(shopSlug, token)}/check`, {});
export const quotePdfUrl = (shopSlug: string, token: string) => api(`${quotePath(shopSlug, token)}/pdf`);

export const getCompanyInvoice = (shopSlug: string, token: string) => get<CompanyInvoicePage>(companyInvoicePath(shopSlug, token), { cache: "no-store" });
export const payCompanyInvoice = (shopSlug: string, token: string) => post<PayStart>(`${companyInvoicePath(shopSlug, token)}/pay`, {});
export const checkCompanyInvoice = (shopSlug: string, token: string) => post<Checked<CompanyInvoicePage>>(`${companyInvoicePath(shopSlug, token)}/check`, {});
export const companyInvoicePdfUrl = (shopSlug: string, token: string) => api(`${companyInvoicePath(shopSlug, token)}/pdf`);

export const getMyCompanies = (shopSlug: string) => authedFetch<{ id: number; name: string }[]>(shopSlug, `/public/${shopSlug}/account/companies`);
export const getMyCompany = (shopSlug: string, id: number) => authedFetch<MyCompany>(shopSlug, myCompanyPath(shopSlug, id));
export const payMyInvoices = (shopSlug: string, id: number, invoiceIds: number[]) => authedFetch<PayStart>(shopSlug, `${myCompanyPath(shopSlug, id)}/pay`, { method: "POST", body: JSON.stringify({ invoiceIds }) });
export const checkMyCompany = (shopSlug: string, id: number) => authedFetch<Checked<MyCompany>>(shopSlug, `${myCompanyPath(shopSlug, id)}/check`, { method: "POST" });
export const statementPdfUrl = (shopSlug: string, id: number, from: string, to: string) => api(`${myCompanyPath(shopSlug, id)}/statement?from=${from}&to=${to}`);

// The payment-link pages. getPaymentLinkSummary is safe to call on mount;
// startPaymentLinkCheckout is NOT - it mints a gateway session server-side, so
// it is only called from an explicit "Pay now" action.
// A custom order's pay page (/pay/<token>): read-only summary, then Pay, which
// converts the order once and returns a fresh gateway session. Shop-scoped: the
// token only resolves under its own shop's slug.
export function getCustomOrderPay(shopSlug: string, token: string) {
  return get<CustomOrderPay>(`/public/${shopSlug}/custom-orders/pay/${encodeURIComponent(token)}`);
}

export function startCustomOrderPay(shopSlug: string, token: string) {
  return authedFetch<{ alreadyPaid: boolean; checkoutUrl?: string }>(
    shopSlug,
    `/public/${shopSlug}/custom-orders/pay/${encodeURIComponent(token)}/session`,
    { method: "POST" },
  );
}

export function getPaymentLinkSummary(token: string) {
  return get<PaymentLinkSummary>(
    `/pay/${encodeURIComponent(token)}/summary`,
  );
}

export function startPaymentLinkCheckout(token: string) {
  return get<{ alreadyPaid: boolean; checkoutUrl?: string }>(
    `/pay/${encodeURIComponent(token)}`,
  );
}
