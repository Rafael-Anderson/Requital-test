// Where a link in a menu or a theme leads, decided from the shop's own data: nothing is
// fetched, because a visit to a missing page is itself recorded on the shop.

export interface FoundLink {
  // Where the owner sees it: "Menu: Roses".
  where: string;
  url: string;
}

export interface KnownPages {
  products: ReadonlySet<string>;
  collections: ReadonlySet<string>;
  brands: ReadonlySet<string>;
  policies: ReadonlySet<string>;
  // Old addresses the shop redirects.
  redirects: ReadonlySet<string>;
  // This shop's own hosts, and the path the shop sits under on a local address.
  hosts: readonly string[];
  subdomain: string;
}

const FIXED = new Set([
  '',
  'account',
  'bio',
  'book-a-table',
  'cart',
  'checkout',
  'newsletter',
  'orders',
  'pay',
  'survey',
  'sitemap.xml',
  'robots.txt',
]);
const LINK_FIELD = /^(url|linkUrl|link|href|emptyCartLink|buttonLink)$/;

// Every link typed into a theme, with the kind of section it sits in.
export function themeLinks(config: unknown): FoundLink[] {
  const found: FoundLink[] = [];
  const walk = (value: unknown, where: string) => {
    if (Array.isArray(value)) {
      for (const v of value) walk(v, where);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const node = value as Record<string, unknown>;
    // A hidden section or button is not on the page.
    if (node.visible === false || node.enabled === false) return;
    const here =
      typeof node.type === 'string' && node.settings
        ? node.type.replace(/[_-]+/g, ' ')
        : where;
    for (const [key, v] of Object.entries(node)) {
      if (typeof v !== 'string') walk(v, here);
      else if (LINK_FIELD.test(key) && v.trim() && !isFile(v))
        found.push({ where: `Look of the shop: ${here}`, url: v.trim() });
    }
  };
  walk(config, 'page');
  return found;
}

const isFile = (v: string) =>
  /^(data:|\/uploads\/)/i.test(v.trim()) ||
  /\.(jpe?g|png|webp|gif|svg|avif|mp4|webm)(\?.*)?$/i.test(v.trim());

const clean = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

// True when a shopper who taps it ends up nowhere. An address on another site is
// not judged.
export function goesNowhere(url: string, known: KnownPages): boolean {
  const link = url.trim();
  if (link === '' || link === '#') return true;
  if (/^(mailto:|tel:|#)/i.test(link)) return false;
  let path = link;
  if (/^https?:/i.test(link)) {
    let parsed: URL;
    try {
      parsed = new URL(link);
    } catch {
      return true;
    }
    if (!known.hosts.includes(parsed.hostname.toLowerCase())) return false;
    path = parsed.pathname;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) {
    // The storefront drops these (javascript: and friends).
    return true;
  } else if (!link.startsWith('/') && /^[^/\s]+\.[a-z]{2,}/i.test(link)) {
    return false;
  }
  const bare = `/${path.replace(/[?#].*$/, '')}`.replace(/\/+/g, '/');
  const trimmed = bare.length > 1 ? bare.replace(/\/$/, '') : bare;
  if (known.redirects.has(trimmed.toLowerCase())) return false;
  let parts = trimmed.split('/').slice(1).map(clean);
  if (parts[0] === known.subdomain) parts = parts.slice(1);
  if (parts[0] === 'ar') parts = parts.slice(1);
  const [first = '', second] = parts;
  if (first === 'products') return !second || !known.products.has(second);
  if (first === 'collections') return !second || !known.collections.has(second);
  if (first === 'brands') return !second || !known.brands.has(second);
  if (first === 'policies')
    return !second || !known.policies.has(second.toUpperCase());
  return !FIXED.has(first);
}
