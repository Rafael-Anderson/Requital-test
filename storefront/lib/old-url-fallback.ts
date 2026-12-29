// "Auto-redirect old URLs": a path from a merchant's previous website (for
// example /custom-cakes/wedding-anniversary-cakes/gold-leaf-cake) whose LAST
// segment is exactly the slug of one Available product (else one collection)
// of this shop gets one 301 to that page. The backend decides
// (GET /public/:shop/redirects/fallback, which also checks the shop's toggle
// and that no merchant redirect row exists); this module only decides whether
// a path is worth asking about, and caches the answer per shop and path.
//
// It runs AFTER the merchant's own redirect map and the old-platform rules in
// proxy.ts, so a merchant row always wins. It never guesses: no partial or
// fuzzy match, and any failure is "no redirect" (the page then 404s as before).

// First path segments that are real storefront routes or reserved by the
// platform. Mirrored by hand from backend/src/url-redirects/redirect-rules.ts
// (STOREFRONT_ROUTE_SEGMENTS); old-url-fallback.test.ts pins it to the
// app/[shop] tree so a new route cannot be shadowed by the fallback.
export const ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
  "_next",
  "api",
  "admin",
  "store-not-found",
  "checkout",
  "cart",
  "account",
  "pay",
  "orders",
  "survey",
  "bio",
  "unsubscribe-notify",
  "sitemap.xml",
  "robots.txt",
  "favicon.ico",
  ".well-known",
  "products",
  "collections",
  "brands",
  "policies",
  "newsletter",
  "sitemaps",
  "feeds",
  "unsubscribe",
  "reminders",
  "search",
  "pages",
  "blogs",
  "table",
  "kiosk",
  "book-a-table",
  "quote",
  "company-invoice",
]);

// Same shape the backend accepts: lower-case letters (any script) and digits,
// then letters, digits, marks, "_" and "-". A dot never qualifies, so
// gold-leaf-cake.html or index.php is never looked up.
const SLUG_SHAPE = /^[\p{Ll}\p{Lo}\p{Nd}][\p{Ll}\p{Lo}\p{Nd}\p{M}_-]{0,190}$/u;

// Segments that only scanners request; not worth a backend call.
const BOT_SEGMENTS = new Set(["wp-admin", "wp-content", "wp-includes", "wp-json", "cgi-bin", "phpmyadmin", "vendor", "node_modules"]);

// The candidate slug for a path, or null when the fallback cannot apply.
export function fallbackCandidate(pathname: string): string | null {
  if (!pathname.startsWith("/") || pathname.length > 512) return null;
  const segments = pathname.replace(/\/+$/, "").split("/").slice(1);
  if (segments.length < 2 || segments.some((s) => s === "")) return null;
  let decoded: string[];
  try {
    decoded = segments.map((s) => decodeURIComponent(s).toLowerCase());
  } catch {
    return null;
  }
  if (ROUTE_SEGMENTS.has(decoded[0])) return null;
  if (decoded.some((s) => BOT_SEGMENTS.has(s) || s.startsWith("."))) return null;
  const slug = decoded[decoded.length - 1].normalize("NFC");
  return SLUG_SHAPE.test(slug) ? slug : null;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FallbackStoreDeps {
  apiUrl: string;
  fetchImpl?: FetchLike;
  now?: () => number;
  headersFor?: (method: string, url: string) => Promise<Record<string, string>>;
}

const HIT_TTL_MS = 60_000;
const MISS_TTL_MS = 60_000;
const ERROR_TTL_MS = 10_000;
const MAX_ENTRIES = 5_000;
const TIMEOUT_MS = 1_500;

// Only a same-shop path to a product or collection page is ever accepted.
const TARGET_SHAPE = /^\/(products|collections)\/[^/?#\\]{1,600}$/;

export function createOldUrlFallback(deps: FallbackStoreDeps) {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { to: string | null; expiresAt: number }>();
  const inflight = new Map<string, Promise<string | null>>();

  function remember(key: string, to: string | null, ttl: number) {
    if (cache.size >= MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { to, expiresAt: now() + ttl });
  }

  async function ask(shop: string, pathname: string, key: string): Promise<string | null> {
    const url = `${deps.apiUrl}/public/${encodeURIComponent(shop)}/redirects/fallback?path=${encodeURIComponent(pathname)}`;
    try {
      const headers = deps.headersFor ? await deps.headersFor("GET", url) : {};
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      if (res.status === 404) {
        remember(key, null, MISS_TTL_MS);
        return null;
      }
      if (!res.ok) {
        remember(key, null, ERROR_TTL_MS);
        return null;
      }
      const body = (await res.json()) as { to?: unknown };
      const to = typeof body.to === "string" && TARGET_SHAPE.test(body.to) ? body.to : null;
      remember(key, to, to ? HIT_TTL_MS : MISS_TTL_MS);
      return to;
    } catch {
      remember(key, null, ERROR_TTL_MS);
      return null;
    }
  }

  return {
    // The same-shop path to redirect to, or null.
    async lookup(shop: string, pathname: string): Promise<string | null> {
      if (fallbackCandidate(pathname) === null) return null;
      const key = `${shop}\n${pathname.replace(/\/+$/, "").toLowerCase()}`;
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now()) return cached.to;
      const pending = inflight.get(key);
      if (pending) return pending;
      const p = ask(shop, pathname, key).finally(() => inflight.delete(key));
      inflight.set(key, p);
      return p;
    },
  };
}
