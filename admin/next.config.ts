import type { NextConfig } from "next";

// Same backend origin the browser calls directly for every API request
// (lib/api.ts) — img-src/connect-src must include it or every product
// thumbnail and fetch() call breaks under the CSP below.
const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

// The theme builder's live preview (PreviewFrame.tsx) embeds the shop's own
// storefront in an iframe — a second, independent CSP gate from the
// storefront's own frame-ancestors (next.config.ts in storefront/), which
// only controls who may embed IT. This directive controls whether THIS app
// is allowed to embed anyone at all. With no frame-src set, the browser
// falls back to default-src 'self' for framing decisions and silently
// blocks any cross-origin iframe — the actual reason the preview stayed
// blank even after the storefront-side frame-ancestors fix landed (confirmed
// via a real browser console: "Framing '...' violates ... default-src
// 'self'", not a frame-ancestors violation). A shop's real storefront
// address is either *.requital.io or an arbitrary merchant-connected custom
// domain (see .claude/rules/domains-urls.md) — there's no fixed origin
// list to enumerate for the latter, so this is scoped to the https: scheme
// rather than a specific host (every real shop domain is served over HTTPS
// via Caddy's on-demand TLS); the exact configured dev storefront origin is
// added alongside since local dev is plain http.
const STOREFRONT_ORIGIN = process.env.NEXT_PUBLIC_STOREFRONT_URL ?? "http://localhost:3002";

// script-src needs 'unsafe-inline' for the dark-mode init script in
// app/layout.tsx's <head> (must run before paint, so it can't be an external
// bundle) and for Next's own inline hydration payloads — a nonce-based CSP
// would remove this but requires middleware this app deliberately doesn't
// have. style-src needs it for React's own inline `style`
// attributes used throughout components/ui. Tracked as a known, reviewed
// tradeoff, not an oversight — the other directives are still real
// restrictions (no object embeds, no framing, no foreign form targets).
// 'unsafe-eval' is dev-only — React dev mode needs eval() to reconstruct
// callstacks for its debugging features (never used in production builds),
// so it's added only when NODE_ENV isn't "production" rather than left out
// entirely (which breaks `next dev`) or left in always (which would be a
// real production CSP weakening for no reason).
const isDev = process.env.NODE_ENV !== "production";
const CSP = [
  "default-src 'self'",
  // https://maps.googleapis.com loads the Maps JS API script itself
  // (MapPicker.tsx, outlet address entry) — Google's own documented CSP
  // recipe for embedding the JS API.
  `script-src 'self' 'unsafe-inline' https://maps.googleapis.com${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Map tiles/marker icons come from Google's domains; Roboto is the font
  // Google Maps' own UI (Autocomplete dropdown, etc.) requests.
  `img-src 'self' data: blob: ${API_ORIGIN} https://maps.googleapis.com https://maps.gstatic.com`,
  `connect-src 'self' ${API_ORIGIN} https://maps.googleapis.com`,
  "font-src 'self' data: https://fonts.gstatic.com",
  "object-src 'none'",
  `frame-src 'self' ${STOREFRONT_ORIGIN} https:`,
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// The phone app reads barcodes with its camera, through a small WebAssembly reader. Only
// the app gets this; the website's policy stays as it is.
const APP_CSP = CSP.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
const APP_AGENT = { type: "header" as const, key: "user-agent", value: ".*RequitalApp/.*" };

const nextConfig: NextConfig = {
  // Deploy builds land in a FRESH directory that tools/deploy then renames to
  // .next (lib/common.sh build_next_app / swap_next_app), so a deploy never
  // reuses an earlier build's output. NEXT_DIST_DIR is set only by the deploy
  // tooling and must be a .next-deploy-* name; anything else means .next.
  distDir: /^\.next-deploy-[a-z]+$/.test(process.env.NEXT_DIST_DIR ?? "")
    ? (process.env.NEXT_DIST_DIR as string)
    : ".next",
  // A deploy build type-checks against tsconfig.deploy.json, whose include
  // lists only the types of the output being built. tsconfig.json also lists
  // .next/types (needed by `next dev` and a plain `next build`), and during a
  // deploy .next is still the LIVE previous build: its validator.ts imports
  // every page of the old commit, so a moved or deleted page failed the build
  // (deploy run 46412912384: TS2307 on the old settings/integrations/
  // sales-channels page). Local dev, CI and a plain build keep tsconfig.json.
  typescript: {
    tsconfigPath:
      process.env.NEXT_DIST_DIR === ".next-deploy-build"
        ? "tsconfig.deploy.json"
        : "tsconfig.json",
  },
  experimental: {
    // Next 16.3 turns on Turbopack's persistent build cache (.next/cache)
    // by default. An in-place deploy build reused it and shipped the
    // PREVIOUS commit's CSS with the new JS (deploy run 45: admin served a
    // stale CSS chunk without the PR 326 rules). Builds start cold.
    turbopackFileSystemCacheForBuild: false,
  },
  // Phase B app restructure: Products split out of Inventory (which is now
  // ingredients/stock-only), and Discounts/Gift Cards/Draft Orders/Abandoned
  // Carts moved under Products/Orders as tabs. Real redirects (not
  // client-side stub pages) so bookmarked/shared old links still land
  // correctly. No redirect for bare /inventory or /inventory/categories —
  // both remain real, live routes (repurposed to ingredient content), not
  // dead links, and a route can't redirect to itself while also serving
  // its own page.
  //
  // Phase C terminology swap (Categories→Collections, Collections→Templates)
  // layered on top: /products/categories is the real, live route for the
  // renamed Collections (no redirect needed, same "can't redirect to itself"
  // reasoning). Templates — Phase C's rename of the old curated-grouping
  // model — was briefly its own top-level /templates route before joining
  // this same Phase B reorganization as /products/templates (catalog-
  // adjacent, same tier as Discounts/Gift Cards); both /collections (the
  // pre-rename top-level curated-grouping route) and /templates redirect
  // straight to the final /products/templates location.
  //
  // UI polish batch: Failed Jobs moved from a top-level homepage tile into
  // Settings (an internal ops/debugging view, not a merchant-facing app) —
  // /jobs redirects to /settings/diagnostics (it was /settings/jobs, which is
  // now a pointer card to the same place after the Settings IA restructure).
  async redirects() {
    return [
      { source: "/categories", destination: "/inventory/categories", permanent: true },
      { source: "/inventory/new", destination: "/products/new", permanent: true },
      { source: "/inventory/:id/edit", destination: "/products/:id/edit", permanent: true },
      { source: "/inventory/ingredients", destination: "/inventory", permanent: true },
      { source: "/discounts", destination: "/products/discounts", permanent: true },
      { source: "/gift-cards", destination: "/products/gift-cards", permanent: true },
      { source: "/draft-orders", destination: "/orders/draft-orders", permanent: true },
      { source: "/draft-orders/new", destination: "/orders/draft-orders/new", permanent: true },
      { source: "/draft-orders/:id", destination: "/orders/draft-orders/:id", permanent: true },
      { source: "/abandoned-carts", destination: "/orders/abandoned-carts", permanent: true },
      { source: "/collections", destination: "/products/templates", permanent: true },
      { source: "/collections/new", destination: "/products/templates/new", permanent: true },
      { source: "/collections/:id/edit", destination: "/products/templates/:id/edit", permanent: true },
      { source: "/templates", destination: "/products/templates", permanent: true },
      { source: "/templates/new", destination: "/products/templates/new", permanent: true },
      { source: "/templates/:id/edit", destination: "/products/templates/:id/edit", permanent: true },
      { source: "/jobs", destination: "/settings/diagnostics", permanent: true },
      // Sales channels (Shopify, Deliveroo, Talabat) moved from Settings into the
      // Integrations app (2026-11-30). Not permanent: the old address is in
      // merchant alerts and bookmarks, and a browser caches a 308 forever. The
      // query (?shopify=...) and the #unmapped anchor are kept.
      { source: "/settings/integrations/sales-channels", destination: "/integrations/sales-channels", permanent: false },
    ];
  },
  async headers() {
    return [
      // The driver magic-link page carries a bearer secret in its URL: never send
      // it as a Referer, never cache it, never index it.
      {
        source: "/driver/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
      { source: "/:path*", has: [APP_AGENT], headers: [{ key: "Content-Security-Policy", value: APP_CSP }] },
    ];
  },
};

export default nextConfig;
