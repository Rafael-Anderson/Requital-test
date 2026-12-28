import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isLocalHost } from "./lib/is-local-host";
import { createRedirectStore } from "./lib/redirect-map";
import { resolveInternalApiOrigin } from "./lib/api-origin";
import { createHostResolver } from "./lib/host-resolver";
import { clientIpFromForwardedFor, internalAuthHeaders } from "./lib/internal-auth";
import { isSeoFilePath, pathModeSitemapPath, shopTreePath } from "./lib/seo-paths";
import { legacyUrlDecision } from "./lib/legacy-urls";
import { createOldUrlFallback } from "./lib/old-url-fallback";
import { platformHomeDecision } from "./lib/platform-home";
import { behindArabic, homeLanguage, inLanguage, LANGUAGE_COOKIE, shopParam } from "./lib/i18n/address";

// Runs on every real navigation (see matcher below) before the app/[shop]/...
// route tree ever sees the request. Requital's own tenant resolution is a
// path segment (/<shopSlug>/..., see app/page.tsx's own comment) — this
// file is what makes a request that arrives by *hostname* instead
// (Caddy's *.requital.io wildcard, or a merchant's connected custom domain,
// both routed to this app on :3002 — see .claude/rules/domains-urls.md)
// land on that same route tree, by rewriting the path to prepend the
// resolved shop slug. Every existing /<shopSlug>/... page, layout, and data
// fetch is completely unaware this happened.
// Server-to-backend calls (domain resolve, redirect map) use the local origin
// when INTERNAL_API_URL is set, else the public one (lib/api-origin.ts).
const API_URL = resolveInternalApiOrigin(
  process.env.INTERNAL_API_URL,
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000",
);

// host -> subdomain, with a short positive cache and last-known-good fallback
// (lib/host-resolver.ts). Only a backend 404 means "unknown host".
const hosts = createHostResolver({ apiUrl: API_URL, headersFor: (url, ip) => internalAuthHeaders("GET", url, ip) });

// ONB-4 URL redirects: a per-shop cached map, matched in-process (see
// lib/redirect-map.ts for why this is not a backend call per request).
const redirects = createRedirectStore({ apiUrl: API_URL, headersFor: (m, url) => internalAuthHeaders(m, url) });

// "Auto-redirect old URLs" (lib/old-url-fallback.ts): the last segment of an
// old multi-segment path, when it is exactly one product's or collection's slug.
const oldUrls = createOldUrlFallback({ apiUrl: API_URL, headersFor: (m, url) => internalAuthHeaders(m, url) });

export async function proxy(request: NextRequest) {
  const { search } = request.nextUrl;
  let { pathname } = request.nextUrl;
  const host = request.headers.get("host") ?? "";
  const hostname = host.split(":")[0];

  // `/api/*` is the same-origin backend proxy (next.config rewrites, Phase 5).
  // Middleware runs before rewrites — without this, a hostname-resolved
  // `/api/public/x` would get prepended with the shop slug and never reach the
  // rewrite. The matcher below also excludes it; this is belt-and-braces.
  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // requital.io / www.requital.io: Requital's own landing page, decided before
  // any backend call (lib/platform-home.ts). Every other host is untouched.
  const home = platformHomeDecision(hostname, pathname, search);
  if (home) {
    if (home.kind === "pass") return NextResponse.next();
    if (home.kind === "rewrite") return NextResponse.rewrite(new URL(home.to, request.url));
    return new NextResponse(null, {
      status: 301,
      headers: { Location: home.location, "Cache-Control": "public, max-age=3600" },
    });
  }

  // Local dev (and any *.local hostname) never went through Caddy's
  // domain-routing in the first place — keep the existing manual
  // /<shopSlug>/... path testing flow working exactly as before.
  if (!hostname || isLocalHost(hostname)) {
    // Next's own trailing-slash redirect is off (next.config.ts), so path mode
    // keeps the behaviour it had: one permanent redirect to the slash-less path.
    if (pathname.length > 1 && pathname.endsWith("/")) {
      return NextResponse.redirect(new URL(`${pathname.replace(/\/+$/, "")}${search}`, request.url), 308);
    }
    // Path mode: /<shop>/sitemap-<name>.xml is served from /<shop>/sitemaps/.
    const sitemapPath = pathModeSitemapPath(pathname);
    if (sitemapPath) return NextResponse.rewrite(new URL(`${sitemapPath}${search}`, request.url));
    // /<shop>/ar/...: the Arabic pages. The layout answers 404 when the shop has none.
    const arabic = /^\/([a-z0-9-]+)(\/ar(?:\/.*)?)$/.exec(pathname);
    if (arabic) {
      const inner = behindArabic(arabic[2]) ?? "/";
      return arabicRewrite(request, `/${shopParam(arabic[1], "ar")}${inner === "/" ? "" : inner}${search}`);
    }
    return NextResponse.next();
  }

  const resolved = await hosts.resolve(hostname, clientIpFromForwardedFor(request.headers.get("x-forwarded-for")));
  if (resolved.kind === "unavailable") {
    // The backend could not say (throttled, down, slow): a temporary condition,
    // never a "this store does not exist" 404 that crawlers and CDNs would keep.
    return new NextResponse("Service temporarily unavailable", {
      status: 503,
      headers: { "Retry-After": resolved.retryAfter, "Cache-Control": "no-store" },
    });
  }
  if (resolved.kind === "unknown") {
    return NextResponse.rewrite(new URL("/store-not-found", request.url), {
      status: 404,
    });
  }
  const subdomain = resolved.subdomain;

  // Arabic pages are the same paths behind /ar, so every rule below works on the path
  // without it and puts it back on whatever it answers. With Arabic off, /ar is no page.
  const preview = request.nextUrl.searchParams.get("preview") === "true";
  const inner = resolved.arabic || preview ? behindArabic(pathname) : null;
  const language = inner !== null && !isSeoFilePath(inner) ? "ar" : "en";
  if (language === "ar") pathname = inner as string;

  const isRead = request.method === "GET" || request.method === "HEAD";
  // The one host this shop is indexed under. Every redirect below lands on it,
  // so a URL needing several fixes (old path, wrong case, the requital.io
  // subdomain of a shop with its own domain) still takes exactly ONE hop.
  const canonicalHost = resolved.canonicalHost ?? hostname;
  const onCanonicalHost = canonicalHost === hostname;
  const permanent = (location: string) =>
    new NextResponse(null, {
      status: 301,
      // 301s are cached by browsers for an hour, not forever, so a mistaken
      // redirect heals soon after it is fixed.
      headers: { Location: location, "Cache-Control": "public, max-age=3600" },
    });
  const canonicalUrl = (path: string, query: string) =>
    `https://${canonicalHost}${isSeoFilePath(path) ? path : inLanguage(path, language)}${query}`;

  // The home page opens in the language the visitor chose before, else in the one the shop
  // put first. Only a real page load is moved, never a click inside the shop.
  if (isRead && pathname === "/" && language === "en" && resolved.arabic && !preview && !request.headers.get("rsc")) {
    const wanted = homeLanguage({
      chosen: request.cookies.get(LANGUAGE_COOKIE)?.value,
      arabicFirst: resolved.arabic.first,
      userAgent: request.headers.get("user-agent"),
    });
    if (wanted === "ar") {
      return new NextResponse(null, {
        status: 307,
        headers: { Location: `https://${canonicalHost}/ar${search}`, "Cache-Control": "no-store" },
      });
    }
  }
  if (isRead && language === "ar" && request.nextUrl.pathname === "/ar/") return permanent(canonicalUrl("/", search));

  // Old-URL redirects (ONB-4), before the page tree can 404 on them. Only for
  // page reads, never the home page, and never allowed to break the request:
  // any failure inside the store already resolves to "no redirect". The
  // merchant's own map wins over the built-in old-platform rules below.
  if (isRead && pathname !== "/" && !isSeoFilePath(pathname)) {
    const hit = await redirects.lookup(subdomain, pathname, search).catch(() => null);
    if (hit) {
      // Next's middleware adapter runs `new URL(Location)` on a response and a
      // bare relative path throws (a 500 in dev and prod), so resolve it against
      // the request first. A target on this shop's own non-canonical host (or
      // a relative one) is moved to the canonical host: no second hop.
      const target = new URL(hit.location, request.url);
      if (target.hostname === hostname || target.hostname.startsWith(`${subdomain}.`)) {
        target.protocol = "https:";
        target.host = canonicalHost;
        if (behindArabic(target.pathname) === null) target.pathname = inLanguage(target.pathname, language);
      }
      return new NextResponse(null, {
        status: hit.status,
        headers: {
          Location: target.toString(),
          "Cache-Control": hit.status === 301 ? "public, max-age=3600" : "no-store",
        },
      });
    }
  }

  if (isRead) {
    // Old-platform (Shopify) URLs and non-canonical forms (lib/legacy-urls.ts):
    // one 301 to the matching page, or 410 when there is none.
    const decision = legacyUrlDecision(pathname, search);
    if (decision?.kind === "gone") {
      return new NextResponse("Gone", {
        status: 410,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          "X-Robots-Tag": "noindex",
        },
      });
    }
    if (decision?.kind === "redirect") return permanent(canonicalUrl(decision.path, decision.search));

    // An old website's path ending in exactly one product's or collection's
    // slug: one 301 there, on the canonical host, query string kept. Only
    // asked for paths no storefront route can serve (lib/old-url-fallback.ts).
    if (pathname !== "/" && !isSeoFilePath(pathname)) {
      const to = await oldUrls.lookup(subdomain, pathname).catch(() => null);
      if (to) return permanent(canonicalUrl(to, search));
    }

    // Any other host of this shop (its requital.io subdomain once it has a
    // verified custom domain, or the www twin): the same path on the canonical
    // host. /api and /_next never get here (handled above / not matched).
    if (!onCanonicalHost && !pathname.startsWith("/_next/")) return permanent(canonicalUrl(pathname, search));
  }

  // robots.txt and the sitemaps are the shop's own (app/[shop]/robots.txt,
  // sitemap.xml, sitemaps/[file]), so they take the same slug prefix.
  if (language === "ar") {
    return arabicRewrite(request, `/${shopParam(subdomain, "ar")}${pathname === "/" ? "" : pathname}${search}`);
  }
  return NextResponse.rewrite(
    new URL(`/${subdomain}${shopTreePath(pathname)}${search}`, request.url),
  );
}

// The layout refuses Arabic for a shop that has it off, except in the theme builder's
// preview, which only this file can see (a layout gets no query string).
function arabicRewrite(request: NextRequest, to: string) {
  const headers = new Headers(request.headers);
  headers.set("x-rq-preview", request.nextUrl.searchParams.get("preview") === "true" ? "1" : "0");
  return NextResponse.rewrite(new URL(to, request.url), { request: { headers } });
}

export const config = {
  matcher: [
    // Skip static assets and image optimization: none of these are ever
    // shop-specific, and resolving a host on every one of them would be pure
    // overhead. robots.txt, sitemap.xml and favicon.ico are NOT skipped: on a
    // shop host they are that shop's own files (favicon.ico was skipped once,
    // and then 404ed on every shop host without an app-level icon). /store-not-found itself is also excluded
    // so the rewrite above doesn't get intercepted again on its own way in.
    // `_photos/` is the same: photos, forwarded to the backend.
    // `api/` is the same-origin backend proxy (next.config rewrites) — it must
    // reach the rewrite untouched, not be prefixed with a shop slug.
    "/((?!_next/static|_next/image|_photos/|store-not-found|api/).*)",
  ],
};
