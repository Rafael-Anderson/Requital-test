// Google Merchant Center product feed: RSS 2.0 with the g: namespace, the XML
// form of a "product file" (support.google.com/merchants/answer/12631822) using
// the attributes of the product data specification
// (support.google.com/merchants/answer/7052112), as read on 2026-12-12:
//   id max 50 characters; title max 150; description plain text max 5000;
//   additional_image_link up to 10, each max 2000 characters; availability
//   in_stock / out_of_stock; price "<amount> <ISO currency>", VAT INCLUDED for
//   every country except the US and Canada, never 0; sale_price with
//   sale_price_effective_date "<ISO start>/<ISO end>"; brand: the shop's own
//   name is allowed for private-label goods, never "N/A"; identifier_exists
//   "no" when there is no GTIN or MPN; gift cards only under Google product
//   category 53 (Gift Cards & Certificates).
// Pure: no I/O. The service feeds it rows and streams the strings.

import { crawlersMayOpen } from '../sitemap/crawlable-photo';

export const GOOGLE_NS = 'http://base.google.com/ns/1.0';
export const GIFT_CARD_CATEGORY = '53';

export const LIMITS = {
  id: 50,
  title: 150,
  description: 5000,
  url: 2000,
  additionalImages: 10,
  // product_type is a repeated field: up to 5 values, each 0-750 characters;
  // Google Ads uses only the first (support.google.com/merchants/answer/6324406).
  productType: 750,
  productTypes: 5,
} as const;

// XML 1.0 forbids most control characters even when escaped.
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function escapeXml(s: string): string {
  return s
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

// HTML to plain text: tags dropped (block tags become spaces), entities
// decoded, whitespace collapsed, cut at a word boundary within `max`.
export function plainText(
  html: string | null | undefined,
  max: number,
): string {
  if (!html) return '';
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
      if (ent[0] === '#') {
        const code =
          ent[1] === 'x' || ent[1] === 'X'
            ? parseInt(ent.slice(2), 16)
            : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : '';
      }
      return NAMED[ent.toLowerCase()] ?? m;
    })
    .replace(INVALID_XML, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncate(text, max);
}

export function truncate(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

export function isAbsoluteHttps(url: string | null | undefined): url is string {
  return (
    typeof url === 'string' &&
    url.length <= LIMITS.url &&
    /^https:\/\/[^\s"<>]+$/i.test(url)
  );
}

export interface FeedItem {
  id: string;
  itemGroupId: string | null;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  availability: 'in_stock' | 'out_of_stock';
  price: string;
  salePrice: string | null;
  salePriceEffectiveDate: string | null;
  brand: string | null;
  gtin: string | null;
  mpn: string | null;
  googleProductCategory: string | null;
  // One value per collection, most specific first; never joined with " > "
  // (Google reads " > " as one category hierarchy).
  productTypes: string[];
  shipping: { country: string; price: string } | null;
  // Variant option values (Google reads color / size; the rest go to item_group).
  color: string | null;
  size: string | null;
}

function tag(name: string, value: string | null | undefined): string {
  return value ? `<g:${name}>${escapeXml(value)}</g:${name}>` : '';
}

export function feedHeader(shopName: string, origin: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<rss xmlns:g="${GOOGLE_NS}" version="2.0">\n<channel>\n` +
    `<title>${escapeXml(shopName)}</title>\n` +
    `<link>${escapeXml(origin)}</link>\n` +
    `<description>${escapeXml(`Products of ${shopName}`)}</description>\n`
  );
}

export const FEED_FOOTER = '</channel>\n</rss>\n';

export function itemXml(i: FeedItem): string {
  const parts = [
    tag('id', i.id),
    tag('item_group_id', i.itemGroupId),
    tag('title', i.title),
    tag('description', i.description),
    tag('link', i.link),
    tag('image_link', i.imageLink),
    ...i.additionalImageLinks
      .slice(0, LIMITS.additionalImages)
      .map((u) => tag('additional_image_link', u)),
    tag('availability', i.availability),
    tag('price', i.price),
    tag('sale_price', i.salePrice),
    tag('sale_price_effective_date', i.salePriceEffectiveDate),
    tag('condition', 'new'),
    tag('brand', i.brand),
    tag('gtin', i.gtin),
    tag('mpn', i.mpn),
    i.gtin || i.mpn ? '' : tag('identifier_exists', 'no'),
    tag('google_product_category', i.googleProductCategory),
    ...i.productTypes
      .slice(0, LIMITS.productTypes)
      .map((t) => tag('product_type', t)),
    tag('color', i.color),
    tag('size', i.size),
    i.shipping
      ? `<g:shipping><g:country>${escapeXml(i.shipping.country)}</g:country><g:price>${escapeXml(i.shipping.price)}</g:price></g:shipping>`
      : '',
  ].filter(Boolean);
  return `<item>${parts.join('')}</item>\n`;
}

// A GTIN is 8, 12, 13 or 14 digits (UPC, EAN, JAN, ISBN, ITF-14).
export function validGtin(code: string | null | undefined): string | null {
  const c = (code ?? '').replace(/[\s-]/g, '');
  return /^(\d{8}|\d{12,14})$/.test(c) ? c : null;
}

// "<amount> <CUR>" with the currency's own decimals.
export function money(
  amount: number,
  currency: string,
  decimals: number,
): string {
  return `${amount.toFixed(decimals)} ${currency}`;
}

// Our own check of what Google requires per item (the admin "Validate feed").
export function validateItem(i: FeedItem): string[] {
  const problems: string[] = [];
  if (!i.id || [...i.id].length > LIMITS.id)
    problems.push('id missing or over 50 characters');
  if (!i.title) problems.push('title missing');
  if ([...i.title].length > LIMITS.title)
    problems.push('title over 150 characters');
  if (!i.description) problems.push('description missing');
  if (!isAbsoluteHttps(i.link))
    problems.push('link is not an absolute https URL');
  if (!isAbsoluteHttps(i.imageLink))
    problems.push('image_link is not an absolute https URL');
  else if (!crawlersMayOpen(i.imageLink))
    problems.push('Google is not allowed to open the photo');
  if (
    !/^\d+(\.\d+)? [A-Z]{3}$/.test(i.price) ||
    Number(i.price.split(' ')[0]) <= 0
  )
    problems.push('price missing or zero');
  if (!i.brand && !i.gtin && !i.mpn) problems.push('no brand, GTIN or MPN');
  if (i.productTypes.length > LIMITS.productTypes)
    problems.push('more than 5 product_type values');
  if (i.productTypes.some((t) => [...t].length > LIMITS.productType))
    problems.push('product_type over 750 characters');
  return problems;
}

export interface FeedCollection {
  id: number;
  name: string;
  displayOrder?: number;
  parentCollectionId?: number | null;
}

// The product_type values for one product: one per collection, at most 5, each
// at most 750 characters, most specific first. "Specific" from what the product
// row knows: a collection that is the parent of another of its collections
// comes after it, a sub-collection comes before a top-level one; then the
// merchant's display order, then the name. Duplicate names are sent once.
export function productTypeValues(collections: FeedCollection[]): string[] {
  const parents = new Set(
    collections.map((c) => c.parentCollectionId).filter((x) => x != null),
  );
  const rank = (c: FeedCollection) =>
    (parents.has(c.id) ? 2 : 0) + (c.parentCollectionId == null ? 1 : 0);
  const sorted = [...collections].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.displayOrder ?? 0) - (b.displayOrder ?? 0) ||
      a.name.localeCompare(b.name) ||
      a.id - b.id,
  );
  const out: string[] = [];
  for (const c of sorted) {
    const name = truncate(
      plainText(c.name, LIMITS.productType),
      LIMITS.productType,
    );
    if (!name || out.includes(name)) continue;
    out.push(name);
    if (out.length === LIMITS.productTypes) break;
  }
  return out;
}
