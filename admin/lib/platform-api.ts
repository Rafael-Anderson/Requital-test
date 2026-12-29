// Platform-admin API client — deliberately separate from lib/api.ts's
// merchant client. Own fetch wrapper, no refresh-token dance (a session is one
// 12 hour cookie, or 30 days on a trusted device, see PlatformSessionsService). Never imports
// or touches merchant auth state — the two auth spaces must stay
// structurally incapable of bleeding into each other on the frontend too,
// matching the backend's separate JWT scope and separate cookie name.
//
// Session-cookie migration (security audit finding #1): the access token
// itself is an httpOnly cookie now, set by the backend on login and never
// readable here — there is no client-side token to store, read, or clear.
// `credentials: "include"` is what makes the browser send it automatically
// on every request to API_URL; see main.ts's CORS `credentials: true` for
// the other half of that.
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

import type { PaginatedCustomerDataAccess } from "./types";

// CSRF token distribution — held in memory, never localStorage (that would
// reintroduce the exact XSS-exposure problem this whole migration exists to
// close). Originally read via `document.cookie` off a non-httpOnly CSRF
// cookie; that only ever worked in local dev, where every app shares the
// bare `localhost` hostname (cookies aren't port-scoped) — in any real
// deployment admin.requital.io can never read a cookie set by
// api.requital.io via document.cookie, cookies don't cross hostnames
// regardless of the httpOnly attribute. The backend now instead echoes the
// token on the X-CSRF-Token *response* header of every request that mints
// or refreshes one (login, and platformMe() below) — see backend
// common/csrf.ts's own CSRF_RESPONSE_HEADER comment. main.ts's CORS
// `exposedHeaders` is what makes a custom response header readable by
// fetch() at all cross-origin.
let platformCsrfToken: string | null = null;

export class PlatformApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    // Per-field messages from a 400 (for example { value: "...", code: "..." }).
    public fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "PlatformApiError";
  }
}

let unauthorizedListeners: Array<() => void> = [];
export function onPlatformUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.push(listener);
  return () => {
    unauthorizedListeners = unauthorizedListeners.filter((l) => l !== listener);
  };
}

// A dangerous action answers 403 `step_up_required` until this session has
// confirmed its two-factor code (or password) again. The dialog mounted in the
// platform layout asks for it here, and the same request is then sent again.
type StepUpAsker = (method: "code" | "password") => Promise<boolean>;
let askToConfirm: StepUpAsker | null = null;
export function onStepUpNeeded(asker: StepUpAsker): () => void {
  askToConfirm = asker;
  return () => {
    if (askToConfirm === asker) askToConfirm = null;
  };
}

async function platformFetch<T>(path: string, init?: RequestInit, confirmed = false): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  // The double-submit CSRF header is only attached for state-changing
  // requests — a GET can't be forged into doing anything, and there's no
  // token yet on the very first request of a session anyway.
  const csrfToken =
    method !== "GET" && method !== "HEAD" ? platformCsrfToken : null;
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...init?.headers,
    },
  });
  const freshCsrfToken = res.headers.get("X-CSRF-Token");
  if (freshCsrfToken) platformCsrfToken = freshCsrfToken;
  if (!res.ok) {
    // 404 here can mean either "route genuinely not found" or "not
    // authenticated" (PlatformAdminGuard collapses both — see .claude/rules/auth.md).
    // Either way the session is unusable; treat it the same as a real 401.
    // Nothing local to clear anymore — the httpOnly cookie can only be
    // cleared server-side (see platformLogout) — just notify listeners so
    // AuthProvider-equivalent state flips to logged-out.
    if (res.status === 401 || res.status === 404) {
      unauthorizedListeners.forEach((l) => l());
    }
    const errBody = await res.json().catch(() => null);
    if (errBody?.code === "step_up_required" && askToConfirm && !confirmed) {
      if (await askToConfirm(errBody.details?.method === "password" ? "password" : "code")) {
        return platformFetch<T>(path, init, true);
      }
      throw new PlatformApiError("Cancelled. Nothing was changed.", 403, "step_up_cancelled");
    }
    throw new PlatformApiError(
      errBody?.message ?? `Request failed (${res.status})`,
      res.status,
      errBody?.code,
      errBody?.fieldErrors,
    );
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface PlatformAdmin {
  id: number;
  email: string;
  name: string;
}

// Password step. With a second factor enrolled there is no session yet, only a
// short-lived pending token for platformLoginMfa().
export function platformLogin(email: string, password: string) {
  return platformFetch<{ admin: PlatformAdmin } | { mfaRequired: true; mfaToken: string }>("/platform-auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function platformStepUp(proof: { code: string } | { password: string }) {
  return platformFetch<{ success: boolean }>("/platform-auth/step-up", {
    method: "POST",
    body: JSON.stringify(proof),
  });
}

export interface PlatformSession {
  id: number;
  current: boolean;
  trusted: boolean;
  userAgent: string | null;
  ip: string | null;
  startedAt: string;
  lastActiveAt: string;
  expiresAt: string;
}
export interface HealthPart {
  part: string;
  label: string;
  // null = could not be looked at.
  ok: boolean | null;
  text: string;
  // Since when, while a problem is open.
  since: string | null;
  sign?: string;
}
export interface HealthReport {
  checkedAt: string;
  parts: HealthPart[];
  incidents: {
    id: number;
    part: string;
    title: string;
    detail: string;
    startedAt: string;
    endedAt: string | null;
    emailed: boolean;
  }[];
  emailsTo: string[];
}
export function getHealthReport(again = false) {
  return platformFetch<HealthReport>(`/platform-admin/health${again ? "?again=1" : ""}`);
}
export function sendHealthTestEmail() {
  return platformFetch<{ sent: boolean }>("/platform-admin/health/test-email", { method: "POST" });
}

export type ProblemLevel = "stop" | "lose" | "better";
export interface ShopProblem {
  key: string;
  level: ProblemLevel;
  title: string;
  detail: string;
  // The merchant screen where it is put right.
  screen: string | null;
  examples?: string[];
}
export interface ReadyShop {
  id: number;
  name: string;
  address: string;
  open: boolean;
  suspended: boolean;
  lastOrderAt: string | null;
  lastCheckoutAt: string | null;
  lastLoginAt: string | null;
}
export interface ReadyShopReport extends ReadyShop {
  checkedAt: string;
  problems: ShopProblem[];
  notChecked: string[];
}
export function listReadyShops() {
  return platformFetch<ReadyShop[]>("/platform-admin/ready-to-sell");
}
export function getReadyShop(shopId: number, again = false) {
  return platformFetch<ReadyShopReport>(`/platform-admin/ready-to-sell/${shopId}${again ? "?again=1" : ""}`);
}

export interface UnpaidOrder {
  id: number;
  number: number;
  shopId: number;
  shopName: string;
  shopAddress: string;
  status: string;
  createdAt: string;
  deliveryDate: string | null;
  due: string;
  currency: string;
  method: string | null;
  kind: "online" | "unknown";
  reason: string | null;
}
export function listUnpaidOrders() {
  return platformFetch<{ orders: UnpaidOrder[]; more: boolean }>("/platform-admin/unpaid-orders");
}

export function listPlatformSessions() {
  return platformFetch<PlatformSession[]>("/platform-auth/sessions");
}
export function endPlatformSession(id: number) {
  return platformFetch<{ success: boolean }>(`/platform-auth/sessions/${id}`, { method: "DELETE" });
}
export function endOtherPlatformSessions() {
  return platformFetch<{ ended: number }>("/platform-auth/sessions/end-others", { method: "POST" });
}

export function platformLoginMfa(mfaToken: string, code: string, trustDevice: boolean) {
  return platformFetch<{ admin: PlatformAdmin }>("/platform-auth/login/mfa", {
    method: "POST",
    body: JSON.stringify({ mfaToken, code, trustDevice }),
  });
}

// Own second factor. `required` mirrors the PLATFORM_REQUIRE_2FA deployment switch.
export interface PlatformTwoFactorStatus {
  enabled: boolean;
  pendingEnrollment: boolean;
  recoveryCodesRemaining: number;
  required: boolean;
}
export function platformTwoFactorStatus() {
  return platformFetch<PlatformTwoFactorStatus>("/platform-auth/2fa");
}
export function platformStartTwoFactor(currentPassword: string) {
  return platformFetch<{ secret: string; otpauthUri: string }>("/platform-auth/2fa/enroll/start", {
    method: "POST",
    body: JSON.stringify({ currentPassword }),
  });
}
export function platformConfirmTwoFactor(code: string) {
  return platformFetch<{ recoveryCodes: string[] }>("/platform-auth/2fa/enroll/confirm", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}
export function platformDisableTwoFactor(code: string) {
  return platformFetch<{ success: boolean }>("/platform-auth/2fa/disable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}
export function platformRegenerateRecoveryCodes(currentPassword: string, code: string) {
  return platformFetch<{ recoveryCodes: string[] }>("/platform-auth/2fa/recovery-codes", {
    method: "POST",
    body: JSON.stringify({ currentPassword, code }),
  });
}

export function platformMe() {
  return platformFetch<PlatformAdmin>("/platform-auth/me");
}

// httpOnly cookies can't be cleared by client JS — this is a real network
// call now, not a synchronous local-storage removal.
export function platformLogout() {
  return platformFetch<{ success: boolean }>("/platform-auth/logout", {
    method: "POST",
  });
}

export interface ShopAddress {
  id: number;
  name: string;
  // The web address a customer sees, without https://.
  address: string;
}
export function getShopNames(query: { ids: number[] } | { q: string }) {
  const by = "ids" in query ? `ids=${query.ids.join(",")}` : `q=${encodeURIComponent(query.q)}`;
  return platformFetch<ShopAddress[]>(`/platform-admin/shops/names?${by}`);
}

export type ShopStatus = "active" | "suspended";

export interface PlatformShopListItem {
  id: number;
  name: string;
  subdomain: string;
  status: ShopStatus;
  published: boolean;
  createdAt: string;
  orderCount: number;
  lastActivityAt: string;
}

export interface PlatformShopDetail {
  id: number;
  name: string;
  subdomain: string;
  status: ShopStatus;
  published: boolean;
  createdAt: string;
  owner: { name: string; email: string; phone: string | null } | null;
  outlets: { id: number; name: string; active: boolean }[];
  orderCount: number;
  lastActivityAt: string;
  integrations: {
    slider: { enabled: boolean; accountId: string | null; status: string };
    paymentProviders: string[];
    whatsappConfigured: boolean;
  };
}

export interface PaginatedPlatformShops {
  data: PlatformShopListItem[];
  page: number;
  pageSize: number;
  total: number;
}

// Paginated server-side (the endpoint used to return every row; a dev DB with
// 26k shops made that a real problem). Same { data, page, pageSize, total }
// envelope as the merchant-side list endpoints.
export function listPlatformShops(query: {
  q?: string;
  status?: ShopStatus;
  page?: number;
  pageSize?: number;
}) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status) params.set("status", query.status);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return platformFetch<PaginatedPlatformShops>(
    `/platform-admin/shops${qs ? `?${qs}` : ""}`,
  );
}

export function getPlatformShop(shopId: number) {
  return platformFetch<PlatformShopDetail>(`/platform-admin/shops/${shopId}`);
}

export function suspendShop(shopId: number) {
  return platformFetch<PlatformShopDetail>(`/platform-admin/shops/${shopId}/suspend`, {
    method: "POST",
  });
}

export function unsuspendShop(shopId: number) {
  return platformFetch<PlatformShopDetail>(
    `/platform-admin/shops/${shopId}/unsuspend`,
    { method: "POST" },
  );
}

// Session-cookie migration (security audit finding #1), phase 2 — the
// staff session cookies are set directly on this response now (see
// PlatformAdminController.impersonate); there's no token left in the body
// for the caller to do anything with beyond confirming success.
export interface ImpersonationSession {
  success: boolean;
  accessTokenExpiresIn: number;
}

export function impersonateShop(shopId: number) {
  return platformFetch<ImpersonationSession>(
    `/platform-admin/shops/${shopId}/impersonate`,
    { method: "POST" },
  );
}

export function setShopSliderAccountId(shopId: number, accountId: string) {
  return platformFetch(`/platform-admin/shops/${shopId}/slider-account-id`, {
    method: "PATCH",
    body: JSON.stringify({ accountId }),
  });
}

export interface ShopFeatureStatus {
  key: string;
  description: string;
  source: "column" | "table";
  default: boolean;
  /** The merchant's own toggle; null for a key with no shop column. */
  columnValue: boolean | null;
  override: {
    enabled: boolean;
    note: string | null;
    updatedBy: number | null;
    updatedAt: string;
  } | null;
  /** Does the shop's plan include the key. 'default' = no plan row decides it (fail open). */
  entitled: boolean;
  entitledBy: "plan" | "default";
  effective: boolean;
}

export function listShopFeatures(shopId: number) {
  return platformFetch<ShopFeatureStatus[]>(`/platform-admin/shops/${shopId}/features`);
}

export function setShopFeatureOverride(
  shopId: number,
  key: string,
  enabled: boolean,
  note?: string,
) {
  return platformFetch<ShopFeatureStatus[]>(
    `/platform-admin/shops/${shopId}/features/${encodeURIComponent(key)}`,
    { method: "PUT", body: JSON.stringify({ enabled, ...(note ? { note } : {}) }) },
  );
}

export function clearShopFeatureOverride(shopId: number, key: string) {
  return platformFetch<ShopFeatureStatus[]>(
    `/platform-admin/shops/${shopId}/features/${encodeURIComponent(key)}`,
    { method: "DELETE" },
  );
}

// PLT-1: read-only billing view of one shop. Mirrors BillingService.getShopBilling.
export interface PlatformShopBilling {
  subscription: {
    hasSubscription: boolean;
    status: string | null;
    source: string | null;
    plan: { code: string; name: string; kind: string; orderSoftCeiling: number | null } | null;
    currency: string | null;
    billingInterval: string | null;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  };
  usage: {
    periodKey: string;
    used: number;
    ceiling: number | null;
    percent: number | null;
    level: number;
  };
  testShop: boolean;
  suspension: { suspendedAt: string | null; reason: string | null };
  events: {
    id: number;
    fromStatus: string | null;
    toStatus: string;
    fromPlanCode: string | null;
    toPlanCode: string;
    reason: string;
    actorType: string;
    createdAt: string;
  }[];
}

export function getShopBilling(shopId: number) {
  return platformFetch<PlatformShopBilling>(`/platform-admin/shops/${shopId}/billing`);
}

// Charging shops for Requital. Mirrors backend/src/billing/billing-platform.service.ts.
export type BillingState = "trial" | "paying" | "late" | "offline" | "cancelled" | "free" | "legacy";

export interface PlatformBillingSettings {
  trialPlanId: number | null;
  trialDays: number;
  trialGraceDays: number;
  paymentGraceDays: number;
  cancelAfterDays: number;
  vatPercent: number;
}

export interface PlatformBillingCheck {
  id: number;
  mode: "test" | "live";
  startedAt: string;
  finishedAt: string | null;
  checked: number;
  differences: { shopId: number | null; what: string; fixed: boolean }[] | null;
  error: string | null;
}

export interface PlatformBillingOverview {
  enabled: boolean;
  mode: "test" | "live" | null;
  missing: string[];
  settings: PlatformBillingSettings;
  counts: Record<BillingState, number>;
  monthlyIncome: { currency: string; amount: number; late: number; shops: number }[];
  checks: PlatformBillingCheck[];
}

export interface PlatformBillingShop {
  id: number;
  name: string;
  subdomain: string;
  state: BillingState;
  plan: string | null;
  interval: "month" | "year" | null;
  amount: number | null;
  currency: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  cancelledAt: string | null;
  cancelAtPeriodEnd: boolean;
  stripeMode: "test" | "live" | null;
  note: string | null;
}

export interface PlatformPlan {
  id: number;
  name: string;
  description: string | null;
  legacy: boolean;
  onSale: boolean;
  orderGuide: number | null;
  sortOrder: number;
  shops: number;
  included: string[];
  prices: { id: number; currency: string; interval: "month" | "year"; amount: number; active: boolean; shops: number }[];
}
export interface PlatformPlans {
  features: { key: string; description: string; perShop: boolean; locked: boolean }[];
  plans: PlatformPlan[];
}

const BILLING = "/platform-admin/billing";
const send = <T>(method: string, path: string, body?: unknown) =>
  platformFetch<T>(`${BILLING}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export const platformBilling = {
  overview: () => platformFetch<PlatformBillingOverview>(`${BILLING}/overview`),
  setSwitch: (enabled: boolean) => send<PlatformBillingOverview>("PUT", "/switch", { enabled }),
  saveSettings: (s: Omit<PlatformBillingSettings, "trialPlanId"> & { trialPlanId?: number }) =>
    send<PlatformBillingSettings>("PUT", "/settings", s),
  check: () => send<{ checked: number; differences: unknown[]; error: string | null }>("POST", "/check"),
  shops: (q: { state?: BillingState; search?: string; page?: number }) => {
    const params = new URLSearchParams();
    if (q.state) params.set("state", q.state);
    if (q.search) params.set("search", q.search);
    if (q.page && q.page > 1) params.set("page", String(q.page));
    return platformFetch<{ data: PlatformBillingShop[]; total: number; page: number; pageSize: number }>(`${BILLING}/shops?${params}`);
  },
  giveTrial: (shopId: number, body: { days: number; note: string }) => send("POST", `/shops/${shopId}/trial`, body),
  giveFreePlan: (shopId: number, body: { planId: number; endsAt?: string; note: string }) => send("POST", `/shops/${shopId}/free`, body),
  restoreLegacy: (shopId: number, body: { shopName: string; note: string }) => send("POST", `/shops/${shopId}/legacy`, body),
  plans: () => platformFetch<PlatformPlans>(`${BILLING}/plans`),
  createPlan: (name: string) => send<PlatformPlans>("POST", "/plans", { name }),
  updatePlan: (id: number, body: { name?: string; description?: string; orderGuide?: number | null; onSale?: boolean }) =>
    send<PlatformPlans>("PATCH", `/plans/${id}`, body),
  setFeature: (id: number, key: string, included: boolean) => send<PlatformPlans>("PUT", `/plans/${id}/features/${key}`, { included }),
  setPrice: (id: number, body: { currency: string; interval: "month" | "year"; amount: number }) => send<PlatformPlans>("POST", `/plans/${id}/prices`, body),
  removePrice: (id: number, priceId: number) => send<PlatformPlans>("DELETE", `/plans/${id}/prices/${priceId}`),
};

// Staff of one shop for the "Staff two-factor" card. The API never sends a
// secret, hash, recovery code or token, so none appear here.
export interface PlatformShopUser {
  id: number;
  name: string;
  email: string;
  role: string;
  outletId: number | null;
  outletName: string | null;
  mfaEnrolled: boolean;
  mustEnrol2fa: boolean;
  lastSignInAt: string | null;
}
export interface PlatformShopUsers {
  shopRequires2fa: boolean;
  users: PlatformShopUser[];
}

export function listPlatformCustomerDataAccess(shopId: number, page: number, pageSize: number) {
  return platformFetch<PaginatedCustomerDataAccess>(
    `/platform-admin/shops/${shopId}/customer-data-access?page=${page}&pageSize=${pageSize}`,
  );
}

export function listPlatformShopUsers(shopId: number) {
  return platformFetch<PlatformShopUsers>(`/platform-admin/shops/${shopId}/users`);
}

export function resetShopUserTwoFactor(shopId: number, userId: number) {
  return platformFetch<{ success: true }>(
    `/platform-admin/shops/${shopId}/users/${userId}/reset-2fa`,
    { method: "POST" },
  );
}

// Marketplace channel connections of one shop, for staff verification. The API
// never sends a credential or secret. The three ids are shown read-only and are
// RESTATED to verify (the server matches only if they are still the stored ones).
export interface PlatformChannelConnection {
  id: number;
  shopId: number;
  outletId: number;
  outletName: string | null;
  provider: string;
  providerDisplayName: string;
  externalLocationId: string | null;
  externalBrandId: string | null;
  externalSiteId: string | null;
  enabled: boolean;
  locationVerifiedAt: string | null;
  locationVerifiedBy: number | null;
  verificationRequestedAt: string | null;
}

export interface PendingChannelVerification extends PlatformChannelConnection {
  shopName: string | null;
  shopSubdomain: string | null;
}

export function listPlatformChannelConnections(shopId: number) {
  return platformFetch<PlatformChannelConnection[]>(`/platform-admin/shops/${shopId}/channel-connections`);
}

export function listPendingChannelVerifications() {
  return platformFetch<PendingChannelVerification[]>("/platform-admin/channel-connections/pending-verification");
}

export function verifyChannelLocation(
  shopId: number,
  id: number,
  ids: { externalLocationId: string; externalBrandId: string | null; externalSiteId: string | null },
) {
  return platformFetch<PlatformChannelConnection>(
    `/platform-admin/shops/${shopId}/channel-connections/${id}/verify-location`,
    { method: "POST", body: JSON.stringify(ids) },
  );
}

// Also DISABLES the connection (the backend does both in one statement).
export function unverifyChannelLocation(shopId: number, id: number) {
  return platformFetch<PlatformChannelConnection>(
    `/platform-admin/shops/${shopId}/channel-connections/${id}/unverify-location`,
    { method: "POST" },
  );
}

export interface SliderQuoteVehicle {
  vehicleType: string;
  deliveryFee: number;
  isAvailable: boolean;
  unavailableReason: string | null;
}

export function sliderTestDispatch(shopId: number) {
  return platformFetch<{
    distanceKm: number;
    durationMinutes: number;
    vehicles: SliderQuoteVehicle[];
    // The currency Slider prices in (AED), not the viewed shop's.
    currency: string;
  }>(`/platform-admin/shops/${shopId}/slider-test-dispatch`, { method: "POST" });
}

export interface PlatformSettings {
  envVars: { name: string; configured: boolean }[];
  webhookUrls: Record<string, string>;
}

export function getPlatformSettings() {
  return platformFetch<PlatformSettings>("/platform-admin/settings");
}

// Platform keys (Settings > Environment variables). Values go in, never out:
// no response carries one.
export type PlatformKeySource = "platform" | "env" | "none" | "frontend";
export interface PlatformKeyStatus {
  name: string;
  group: string;
  description: string;
  editable: boolean;
  secret: boolean;
  source: PlatformKeySource;
  updatedAt: string | null;
  updatedBy: string | null;
  test: "whatsapp" | "resend" | "resend_domains" | "anthropic" | null;
}
export interface PlatformKeys {
  keys: PlatformKeyStatus[];
  merchantWhatsAppAlertsConfigured: boolean;
}
export type PlatformKeyTestResult =
  | { ok: true; message: string }
  | { ok: false; reason: string; message: string };

export function listPlatformKeys() {
  return platformFetch<PlatformKeys>("/platform-admin/settings/keys");
}

export function setPlatformKey(name: string, value: string, code: string) {
  return platformFetch<{ success: true }>(`/platform-admin/settings/keys/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: JSON.stringify({ value, code }),
  });
}

export function clearPlatformKey(name: string, code: string) {
  return platformFetch<{ success: true }>(`/platform-admin/settings/keys/${encodeURIComponent(name)}`, {
    method: "DELETE",
    body: JSON.stringify({ code }),
  });
}

export function testPlatformKey(name: string) {
  return platformFetch<PlatformKeyTestResult>(`/platform-admin/settings/keys/${encodeURIComponent(name)}/test`, {
    method: "POST",
  });
}

// Scan to Stock AI reader: usage and estimated cost per shop for one month
// (UTC calendar month), and each shop's monthly limit.
export interface ScanAiUsageShopRow {
  shopId: number;
  shopName: string;
  subdomain: string | null;
  scans: number;
  succeeded: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  limit: number;
  limitSource: "shop" | "platform";
}
export interface ScanAiUsageReport {
  month: string;
  defaultLimit: number;
  model: string;
  configured: boolean;
  shops: ScanAiUsageShopRow[];
  total: { scans: number; estimatedCostUsd: number };
}
export interface ShopScanAiLimit {
  shopId: number;
  limit: number;
  limitSource: "shop" | "platform";
  defaultLimit: number;
  usedThisMonth: number;
  month: string;
}

export function getScanAiUsageReport(month?: string) {
  const q = month ? `?month=${encodeURIComponent(month)}` : "";
  return platformFetch<ScanAiUsageReport>(`/platform-admin/scan-ai/usage${q}`);
}

// Deliveroo sandbox test calls (the Developer Portal's Picking scenarios).
export interface DeliverooSandboxState {
  available: boolean;
  connections?: { id: number; locationId: string | null }[];
  orders?: {
    id: number;
    displayId: string | null;
    externalOrderId: string;
    status: string | null;
    justInTime: boolean;
    receivedAt: string;
    items: { id: string; name: string; quantity: number; barcode: string | null }[];
  }[];
}
export type DeliverooSandboxAction =
  | "active_orders"
  | "order_prep_state"
  | "item_prep_state"
  | "item_scan"
  | "item_amend"
  | "more_time";

export function getDeliverooSandbox(shopId: number) {
  return platformFetch<DeliverooSandboxState>(`/platform-admin/shops/${shopId}/deliveroo-sandbox`);
}

export function runDeliverooSandbox(
  shopId: number,
  body: { action: DeliverooSandboxAction; connectionId?: number; orderId?: number; itemId?: string; barcode?: string; minutes?: number },
) {
  return platformFetch<{ ok: boolean; message: string; lines: string[] }>(`/platform-admin/shops/${shopId}/deliveroo-sandbox`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// The latest calls to the Deliveroo webhook addresses, for every shop.
export interface DeliverooWebhookCall {
  id: number;
  accepted: boolean;
  environment: string;
  address: string;
  statusCode: number;
  reason: string | null;
  payloadType: string | null;
  bodyBytes: number | null;
  secretLabel: string | null;
  // How many more calls like this one came within a minute.
  repeats: number;
  receivedAt: string;
}

export function getDeliverooWebhookCalls() {
  return platformFetch<DeliverooWebhookCall[]>("/platform-admin/deliveroo-webhook-calls");
}

export function getShopScanAiLimit(shopId: number) {
  return platformFetch<ShopScanAiLimit>(`/platform-admin/shops/${shopId}/scan-ai-limit`);
}

// null = back to the platform default.
export function setShopScanAiLimit(shopId: number, limit: number | null) {
  return platformFetch<ShopScanAiLimit>(`/platform-admin/shops/${shopId}/scan-ai-limit`, {
    method: "PUT",
    body: JSON.stringify({ limit }),
  });
}

export interface PlatformWebhookEvent {
  id: number;
  shopId: number;
  source: string;
  eventType: string;
  result: "success" | "duplicate" | "rejected" | "failed";
  createdAt: string;
}

export function listPlatformWebhookLog(filters: {
  shopId?: number;
  source?: string;
  result?: string;
}) {
  const params = new URLSearchParams();
  if (filters.shopId) params.set("shopId", String(filters.shopId));
  if (filters.source) params.set("source", filters.source);
  if (filters.result) params.set("result", filters.result);
  const qs = params.toString();
  return platformFetch<PlatformWebhookEvent[]>(
    `/platform-admin/webhook-log${qs ? `?${qs}` : ""}`,
  );
}

export interface PlatformAuditLogEntry {
  id: number;
  platformAdminId: number;
  action: string;
  shopId: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export function listPlatformAuditLog(shopId?: number) {
  const qs = shopId ? `?shopId=${shopId}` : "";
  return platformFetch<PlatformAuditLogEntry[]>(`/platform-admin/audit-log${qs}`);
}

// ---- Integration readiness (what each integration needs for this shop) ----
export type IntegrationMissingPiece =
  | "shop_flag"
  | "platform_switch"
  | "live_integration"
  | "environment"
  | "platform_credentials"
  | "webhook_secret"
  | "account_id";

export interface ShopIntegrationReadiness {
  key: string;
  name: string;
  shopFlag: string;
  flagOn: boolean;
  ready: boolean;
  missing: IntegrationMissingPiece[];
  shopMessage: string | null;
  /** Set when the shop's flag is on but a piece only Requital can set is missing. */
  platformWarning: string | null;
}

export function getShopIntegrationReadiness(shopId: number) {
  return platformFetch<ShopIntegrationReadiness[]>(`/platform-admin/shops/${shopId}/integration-readiness`);
}

// On or off for every shop at once (Platform admin > Settings).
export interface PlatformSwitch {
  name: string;
  title: string;
  description: string;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export function listPlatformSwitches() {
  return platformFetch<PlatformSwitch[]>("/platform-admin/switches");
}

export function setPlatformSwitch(name: string, enabled: boolean) {
  return platformFetch<PlatformSwitch[]>(`/platform-admin/switches/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}
