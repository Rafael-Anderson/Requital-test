// What to do with a storefront URL that is not in its one canonical form, for
// proxy.ts (host mode). Most of these are URLs Google still remembers from a
// shop's previous platform (Shopify): they either have an exact Requital page
// (one 301 straight to it) or no equivalent at all (410 Gone: "removed on
// purpose", which drops out of the index faster than a 404 and is never a soft
// redirect to the home page). Pure: no fetch, no shop data. The merchant's own
// redirect map (lib/redirect-map.ts) is checked BEFORE this and always wins.
//
// Normal forms, applied in the same single hop as any mapping:
// - no trailing slash (except "/");
// - catalog paths (/products, /collections, /brands, /policies) in lower case;
// - no Shopify-only query parameters (?variant=, ?view=, ...); every other
//   parameter (utm_*, gclid, ...) is kept, attribution reads them.
// Token-bearing paths (/orders/<token>, /pay/<token>, /quote/<token>,
// /company-invoice/<token>, /cart/recover) are never touched: their tokens are case-sensitive.

export type LegacyDecision =
  | { kind: "redirect"; path: string; search: string }
  | { kind: "gone" }
  | null;

const LOWERCASE_PREFIX = /^\/(products|collections|brands|policies|pages|blogs)(\/|$)/i;

// Query parameters only Shopify ever put on a URL. Never utm_* / click ids.
const SHOPIFY_PARAMS = new Set([
  "variant",
  "view",
  "_pos",
  "_sid",
  "_ss",
  "_psq",
  "_fid",
  "_v",
  "section_id",
  "preview_theme_id",
  "srsltid",
]);

// Shopify policy handles to Requital's policy page segments
// (components/Footer.tsx POLICY_URL_SLUGS).
const POLICY_MAP: Record<string, string> = {
  "privacy-policy": "privacy",
  "refund-policy": "refund",
  "terms-of-service": "terms",
  "shipping-policy": "shipping",
};

// Old platform URLs with no Requital equivalent: 410.
const GONE: RegExp[] = [
  /^\/blogs(\/|$)/,
  /^\/pages(\/|$)/,
  /^\/search(\/|$)/,
  /^\/collections\/(vendors|types)$/,
  /^\/policies\/(legal-notice|contact-information|subscription-policy|terms-of-sale)$/,
  // JSON / feed views of catalog pages.
  /^\/(products|collections|cart|blogs|pages|search)(\/.*)?\.(json|js|atom|rss|oembed|xml)$/,
  // Cart and checkout endpoints of the old platform (not /cart, not /cart/recover).
  /^\/cart\/(add|change|update|clear)(\/|$)/,
  /^\/(checkouts|apps|tools|services|discount)(\/|$)/,
  /^\/\d+\/(checkouts|orders)(\/|$)/,
  /^\/account\/(activate|invalid_token|addresses\/\d+)(\/|$)/,
];

function stripShopifyParams(search: string): string {
  if (!search || search === "?") return "";
  const params = new URLSearchParams(search);
  let removed = false;
  for (const key of [...params.keys()]) {
    if (SHOPIFY_PARAMS.has(key.toLowerCase())) {
      params.delete(key);
      removed = true;
    }
  }
  if (!removed) return search;
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export function legacyUrlDecision(pathname: string, search: string): LegacyDecision {
  let path = pathname;

  // Trailing slash (Next's own redirect is switched off so this and any other
  // fix land in ONE hop: see next.config.ts skipTrailingSlashRedirect).
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "") || "/";

  if (LOWERCASE_PREFIX.test(path)) path = path.toLowerCase();

  for (const re of GONE) if (re.test(path)) return { kind: "gone" };

  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/collections\/[^/]+\/products\/([^/]+)$/))) {
    path = `/products/${m[1]}`;
  } else if ((m = path.match(/^\/collections\/([^/]+)\/[^/]+$/))) {
    // A Shopify tag-filtered collection ("/collections/roses/red").
    path = `/collections/${m[1]}`;
  } else if ((m = path.match(/^\/policies\/([^/]+)$/)) && POLICY_MAP[m[1]]) {
    path = `/policies/${POLICY_MAP[m[1]]}`;
  } else if (/^\/sitemap_[a-z0-9_]+\.xml$/.test(path)) {
    path = "/sitemap.xml";
  }

  const cleanSearch = path === "/" || /^\/(products|collections)(\/|$)/.test(path) ? stripShopifyParams(search) : search;

  if (path === pathname && cleanSearch === search) return null;
  return { kind: "redirect", path, search: cleanSearch };
}
