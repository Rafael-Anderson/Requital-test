import type { NextConfig } from "next";
import { resolveInternalApiOrigin } from "./lib/api-origin";

// The real backend origin. Since the same-origin `/api/*` proxy landed
// (docs/plans/custom-domain-resolver.md Phase 5) the browser no longer calls
// this cross-origin for fetch() — those go to a relative `/api/*` path that
// the rewrite below forwards here server-side, so `SameSite=Strict` customer
// cookies are actually sent (they weren't, cross-site, on a custom domain).
// It's still needed for `<img src>` (product/theme images stay absolute) so
// img-src below keeps it; connect-src no longer does.
const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

// Where the `/api/*` rewrite below forwards to: the backend's LOCAL origin in
// production (INTERNAL_API_URL=http://127.0.0.1:3000), so the hop stays on the
// VPS instead of re-entering Caddy, which would overwrite X-Forwarded-For with
// the VPS's own address and put every shopper in one throttle bucket. Falls
// back to API_ORIGIN when unset. `rewrites()` is evaluated at `next build` and
// baked into .next/routes-manifest.json, so this must be set at BUILD time
// (docs/runbook.md, "Client IP behind the proxies").
const REWRITE_ORIGIN = resolveInternalApiOrigin(
  process.env.INTERNAL_API_URL,
  API_ORIGIN,
);

// Mirrors lib/theme-preview-origin.ts's isTrustedAdminOrigin allowlist by
// hand (next.config.ts is loaded outside the app's normal module graph, so
// importing that file directly isn't safe here) — the only origins allowed
// to load this app inside an iframe, for the theme builder's live preview
// (admin/components/theme-builder/PreviewFrame.tsx). Every other origin,
// including this app's own storefront pages embedding each other
// cross-shop, stays blocked.
const DEV_ADMIN_ORIGIN = process.env.NEXT_PUBLIC_ADMIN_ORIGIN ?? "http://localhost:3001";
const PROD_ADMIN_ORIGIN = "https://admin.requital.io";

// script-src needs 'unsafe-inline' for Next's own inline hydration
// payloads — a nonce-based CSP would remove this but requires middleware
// this app deliberately doesn't have (tenant resolution is a path segment,
// not middleware-based domain routing — see .claude/rules/domains-urls.md). style-src needs it
// for shop-context.tsx's per-shop theme CSS custom properties, set directly
// on the root element. Tracked as a known, reviewed tradeoff, not an
// oversight — the other directives are still real restrictions.
// MKT-4 analytics / ad pixels. These hosts are allowed ONLY for the four things a
// provider needs (its script, the beacon `connect`, and the 1x1 `img`), and
// nothing here executes unless the visitor accepted the cookie banner AND the
// merchant configured that provider (lib/analytics.ts loads no script otherwise).
// A static header cannot vary per shop, so the allowance is global; the real
// gate is the consent switch, not this list. Known tradeoff, recorded in the PR:
// googletagmanager.com is a script host that can serve arbitrary tag containers,
// so on the (unlikely) path of an XSS that already exists it is a slightly wider
// landing zone than a bare allowlist.
const ANALYTICS_SCRIPT_SRC = [
  "https://www.googletagmanager.com", // GA4 + Google Ads gtag.js
  "https://connect.facebook.net", // Meta pixel (fbevents.js)
  "https://analytics.tiktok.com", // TikTok pixel
  "https://sc-static.net", // Snap pixel (scevent.min.js)
].join(" ");
const ANALYTICS_CONNECT_SRC = [
  "https://www.googletagmanager.com",
  "https://*.google-analytics.com",
  "https://*.analytics.google.com",
  "https://www.google.com", // Google Ads conversion
  "https://googleads.g.doubleclick.net",
  "https://www.facebook.com", // Meta pixel beacon
  "https://connect.facebook.net",
  "https://analytics.tiktok.com",
  "https://analytics-ipv6.tiktokw.us",
  "https://tr.snapchat.com",
].join(" ");
const ANALYTICS_IMG_SRC = [
  "https://www.googletagmanager.com",
  "https://*.google-analytics.com",
  "https://www.google.com",
  "https://googleads.g.doubleclick.net",
  "https://www.facebook.com",
  "https://analytics.tiktok.com",
  "https://tr.snapchat.com",
].join(" ");

// Tabby's "pay in 4" banner (components/TabbyPromoBanner.tsx). Exactly the hosts
// tabby-promo.js was observed using (Playwright, 2026-12-10, banner plus its
// "Learn more" popup, which renders in the page, no iframe): the script, its
// API call and image on checkout.tabby.ai, its fonts on cdn.tabby.ai. Nothing
// runs unless the shop turned Tabby on and set its public key and merchant code.
const TABBY_HOSTS = {
  script: "https://checkout.tabby.ai",
  connect: "https://checkout.tabby.ai",
  img: "https://checkout.tabby.ai",
  font: "https://cdn.tabby.ai",
};

const CSP = [
  "default-src 'self'",
  // https://maps.googleapis.com loads the Maps JS API script itself
  // (MapPicker.tsx, checkout/account address entry) — Google's own
  // documented CSP recipe for embedding the JS API.
  `script-src 'self' 'unsafe-inline' https://maps.googleapis.com ${ANALYTICS_SCRIPT_SRC} ${TABBY_HOSTS.script}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Map tiles/marker icons come from Google's domains; Roboto is the font
  // Google Maps' own UI (Autocomplete dropdown, etc.) requests.
  `img-src 'self' data: ${API_ORIGIN} https://maps.googleapis.com https://maps.gstatic.com ${ANALYTICS_IMG_SRC} ${TABBY_HOSTS.img}`,
  // 'self' only — every browser fetch() goes to the same-origin `/api/*`
  // rewrite now (Phase 5). A missed absolute call site would trip a visible
  // CSP violation here instead of silently working cross-site and failing on
  // custom domains, which is the point.
  `connect-src 'self' https://maps.googleapis.com ${ANALYTICS_CONNECT_SRC} ${TABBY_HOSTS.connect}`,
  `font-src 'self' data: https://fonts.gstatic.com ${TABBY_HOSTS.font}`,
  "object-src 'none'",
  // 'self' covers this app embedding its own pages; the two admin origins
  // are what actually make the theme builder's preview iframe renderable —
  // without them the browser silently refuses to paint anything inside a
  // cross-origin iframe (blank box, no console error), regardless of
  // whether the iframe's own src resolves correctly.
  `frame-ancestors 'self' ${DEV_ADMIN_ORIGIN} ${PROD_ADMIN_ORIGIN}`,
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function imageRemotePattern(origin: string) {
  const u = new URL(origin);
  return {
    protocol: u.protocol.replace(":", "") as "http" | "https",
    hostname: u.hostname,
    port: u.port,
    pathname: "/uploads/**",
  };
}

const nextConfig: NextConfig = {
  // proxy.ts removes trailing slashes itself, in the same single 301 as any
  // other URL fix (old platform path, letter case, canonical host). Next's own
  // 308 ran first and made those two hops (lib/legacy-urls.ts).
  skipTrailingSlashRedirect: true,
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
  // Same-origin API proxy (docs/plans/custom-domain-resolver.md Phase 5): the
  // storefront's browser code calls a relative `/api/*` path; this forwards it
  // to the real backend server-side, so every storefront->API request is
  // same-origin with the storefront host and SameSite=Strict cookies are sent
  // on both `<sub>.requital.io` and connected custom domains. Declarative
  // config, not a route handler — stays within this app's "no server
  // actions/route handlers" convention. proxy.ts (middleware) skips `/api/`
  // so it doesn't rewrite these onto the /[shop]/... tree.
  // Merchant uploads are served through the image optimiser (lib/image-url.ts):
  // responsive widths and WebP instead of multi-megabyte originals. Only the
  // public API origin's /uploads/ is allowed; the sizes below must equal
  // lib/image-url.ts IMAGE_SIZES + DEVICE_SIZES. Upload names never change
  // content, so a year of caching is safe. AVIF is not enabled: it takes about
  // 50% longer to encode on the first request, on the same small server.
  // Photos no longer go through Next's optimiser (lib/image-url.ts). This stays so that a
  // page opened before that change still finds its photos.
  images: {
    remotePatterns: [imageRemotePattern(API_ORIGIN)],
    deviceSizes: [640, 828, 1080, 1200, 1920],
    imageSizes: [64, 128, 256, 384],
    qualities: [75],
    formats: ["image/webp"],
    minimumCacheTTL: 31536000,
    maximumResponseBody: 25_000_000,
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${REWRITE_ORIGIN}/:path*` },
      // The smaller copies of shoppers' photos (lib/image-url.ts).
      { source: "/_photos/:path*", destination: `${REWRITE_ORIGIN}/uploads/:path*` },
    ];
  },
  async headers() {
    return [
      // robots.txt lets a search engine read what a page needs to draw itself; those
      // answers are data and must never turn up as a search result.
      { source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
      {
        // Not `/api/*` — a proxied backend response (e.g. the printable
        // invoice HTML) must not be wrapped in the storefront's own CSP.
        source: "/:path((?!api/).*)",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // No X-Frame-Options — it can only express DENY/SAMEORIGIN (no
          // allowlist), and CSP's frame-ancestors above already supersedes
          // it in every current browser when both are present. Framing
          // control lives entirely in frame-ancestors now.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
