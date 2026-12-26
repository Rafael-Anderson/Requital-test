import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { PublicService } from '../public/public.service';
import { publicProductSql } from '../public/public-visibility';
import { resolveCanonicalOrigin } from '../common/storefront-url';
import type { ShopRow } from '../db/types';
import {
  inBothLanguages,
  indexXml,
  MAX_BYTES_PER_FILE,
  MAX_URLS_PER_FILE,
  pathSegment,
  splitEntries,
  urlsetXml,
  type SitemapEntry,
} from './sitemap-xml';

// Per-shop sitemap and robots.txt, served on every storefront host through the
// storefront's /sitemap*.xml and /robots.txt routes (see storefront/proxy.ts).
//
// Visibility: products by publicProductSql (the one rule every public read
// uses); every collection (the storefront renders each one); policy pages that
// exist (findPublic 404s the rest); brand pages for brands with a public
// product (the listPublicBrands rule). Never cart, checkout, account, orders,
// pay, previews, API or filtered URLs: only those three page kinds and home.
//
// URLs: absolute, on resolveCanonicalOrigin(shop), the same host the pages'
// canonical tags use (verified custom domain, else the subdomain).
//
// Cache: per shop, keyed by a fingerprint of everything that can change a URL
// (cheap aggregates over the shop's own rows), so any product, collection,
// policy, brand, image or domain change rebuilds on the next request whatever
// write path made it; a built entry also expires after CACHE_TTL_MS.

// URL segment of each policy type: mirrors storefront components/Footer.tsx
// POLICY_URL_SLUGS by hand (the two apps share no code; change both together).
export const POLICY_URL_SLUGS: Record<string, string> = {
  TERMS: 'terms',
  PRIVACY: 'privacy',
  REFUND: 'refund',
  PAYMENT: 'payment',
  SHIPPING: 'shipping',
};

// Paths crawlers are asked to stay out of: transactional, personal or
// token-bearing pages (and the same-origin API proxy).
export const ROBOTS_DISALLOW = [
  '/cart',
  '/checkout',
  '/account',
  '/search',
  '/orders',
  '/pay',
  '/survey',
  '/unsubscribe',
  '/unsubscribe-notify',
  '/newsletter',
  '/api/',
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_SHOPS = 500;

export interface SitemapFile {
  body: string;
  etag: string;
}

interface Built {
  key: string;
  builtAt: number;
  files: Map<string, SitemapFile>;
}

function etagOf(body: string): string {
  return `"${createHash('sha1').update(body).digest('hex').slice(0, 27)}"`;
}

function isoOrUndefined(d: unknown): string | undefined {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function absoluteImage(url: unknown): string | undefined {
  return typeof url === 'string' && /^https?:\/\/[^\s]+$/i.test(url)
    ? url
    : undefined;
}

// File limits. Tests may lower them (NODE_ENV=test only) to exercise splitting.
function limits(): { maxUrls: number; maxBytes: number } {
  if (process.env.NODE_ENV === 'test') {
    const u = Number(process.env.SITEMAP_TEST_MAX_URLS);
    const b = Number(process.env.SITEMAP_TEST_MAX_BYTES);
    return {
      maxUrls: Number.isInteger(u) && u > 0 ? u : MAX_URLS_PER_FILE,
      maxBytes: Number.isInteger(b) && b > 0 ? b : MAX_BYTES_PER_FILE,
    };
  }
  return { maxUrls: MAX_URLS_PER_FILE, maxBytes: MAX_BYTES_PER_FILE };
}

@Injectable()
export class SitemapService {
  private readonly cache = new Map<number, Built>();

  constructor(
    private readonly db: DatabaseService,
    private readonly publicService: PublicService,
  ) {}

  // `file` is 'index', 'pages', 'collections' or 'products-<n>'. Unknown,
  // unpublished or suspended shop, or a file that does not exist: 404.
  async getFile(shopSlug: string, file: string): Promise<SitemapFile> {
    const shop = await this.publicService.resolvePublicShop(shopSlug);
    if (!shop.published) throw new NotFoundException('Not found');
    const built = await this.build(shop);
    const out = built.files.get(file);
    if (!out) throw new NotFoundException('Not found');
    return out;
  }

  async robots(shopSlug: string): Promise<string> {
    const shop = await this.publicService.resolvePublicShop(shopSlug);
    // Not published yet ("coming soon"): nothing to index.
    if (!shop.published) return 'User-agent: *\nDisallow: /\n';
    const origin = resolveCanonicalOrigin(shop);
    return [
      'User-agent: *',
      'Allow: /',
      ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
      ...(shop.arabicEnabled
        ? ROBOTS_DISALLOW.filter((p) => p !== '/api/').map(
            (p) => `Disallow: /ar${p}`,
          )
        : []),
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ].join('\n');
  }

  // Drops a shop's cached files (also happens by itself on the next request
  // after any change, see the fingerprint).
  invalidate(shopId: number): void {
    this.cache.delete(shopId);
  }

  private async fingerprint(shop: ShopRow): Promise<string> {
    const id = shop.id;
    const [row] = await this.db.query<RowDataPacket[]>(
      `SELECT
         (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, slug, status, IFNULL(brandId, '')))), 0)) FROM product WHERE shopId = ?) AS p,
         (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, slug))), 0)) FROM collection WHERE shopId = ?) AS c,
         (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', type, updatedAt))), 0)) FROM policypage WHERE shopId = ?) AS pp,
         (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, updatedAt))), 0)) FROM brand WHERE shopId = ?) AS b,
         (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', pi.productId, pi.url, pi.\`order\`))), 0))
            FROM productimage pi JOIN product p ON p.id = pi.productId WHERE p.shopId = ?) AS i`,
      [id, id, id, id, id],
    );
    const { maxUrls, maxBytes } = limits();
    return [
      resolveCanonicalOrigin(shop),
      shop.arabicEnabled ? `ar${Number(shop.arabicFirst)}` : '',
      row?.p,
      row?.c,
      row?.pp,
      row?.b,
      row?.i,
      maxUrls,
      maxBytes,
    ].join('#');
  }

  private async build(shop: ShopRow): Promise<Built> {
    const key = await this.fingerprint(shop);
    const hit = this.cache.get(shop.id);
    if (hit && hit.key === key && Date.now() - hit.builtAt < CACHE_TTL_MS)
      return hit;

    const origin = resolveCanonicalOrigin(shop);
    const [products, images, collections, policies, brands] = await Promise.all(
      [
        this.db.query<RowDataPacket[]>(
          `SELECT id, slug FROM product WHERE shopId = ? AND ${publicProductSql()} ORDER BY id ASC`,
          [shop.id],
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT pi.productId, pi.url FROM productimage pi
           JOIN product p ON p.id = pi.productId
          WHERE p.shopId = ? AND ${publicProductSql('p')}
          ORDER BY pi.productId ASC, pi.\`order\` ASC, pi.id ASC`,
          [shop.id],
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT slug FROM collection WHERE shopId = ? ORDER BY displayOrder ASC, name ASC, id ASC`,
          [shop.id],
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT type, updatedAt FROM policypage WHERE shopId = ? ORDER BY type ASC`,
          [shop.id],
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT b.id, b.updatedAt FROM brand b
          WHERE b.shopId = ?
            AND EXISTS (SELECT 1 FROM product p WHERE p.brandId = b.id AND p.shopId = b.shopId AND ${publicProductSql('p')})
          ORDER BY b.id ASC`,
          [shop.id],
        ),
      ],
    );

    const mainImage = new Map<number, string>();
    for (const r of images) {
      const pid = r.productId as number;
      if (mainImage.has(pid)) continue;
      const abs = absoluteImage(r.url);
      // Only the first image by order counts; a relative one gives no entry.
      mainImage.set(pid, abs ?? '');
    }

    const pageEntries: SitemapEntry[] = [{ loc: `${origin}/` }];
    for (const p of policies) {
      const slug = POLICY_URL_SLUGS[p.type as string];
      if (!slug) continue;
      pageEntries.push({
        loc: `${origin}/policies/${slug}`,
        lastmod: isoOrUndefined(p.updatedAt),
      });
    }
    for (const b of brands) {
      pageEntries.push({
        loc: `${origin}/brands/${pathSegment(b.id as number)}`,
        lastmod: isoOrUndefined(b.updatedAt),
      });
    }

    const collectionEntries: SitemapEntry[] = collections
      .filter((c) => typeof c.slug === 'string' && c.slug !== '')
      .map((c) => ({
        loc: `${origin}/collections/${pathSegment(c.slug as string)}`,
      }));

    const productEntries: SitemapEntry[] = products
      .filter((p) => typeof p.slug === 'string' && p.slug !== '')
      .map((p) => {
        const image = mainImage.get(p.id as number);
        return {
          loc: `${origin}/products/${pathSegment(p.slug as string)}`,
          ...(image ? { image } : {}),
        };
      });

    const both = (entries: SitemapEntry[]) =>
      shop.arabicEnabled
        ? inBothLanguages(origin, entries, shop.arabicFirst ? 'ar' : 'en')
        : entries;
    const { maxUrls, maxBytes } = limits();
    const files = new Map<string, SitemapFile>();
    const put = (name: string, body: string) =>
      files.set(name, { body, etag: etagOf(body) });

    put('pages', urlsetXml(both(pageEntries)));
    const childLocs = [`${origin}/sitemap-pages.xml`];
    // One collections file in practice; a shop beyond the per-file limit gets
    // sitemap-collections-2.xml and on, so nothing is ever dropped.
    splitEntries(both(collectionEntries), maxUrls, maxBytes).forEach(
      (part, i) => {
        const name = i === 0 ? 'collections' : `collections-${i + 1}`;
        put(name, urlsetXml(part));
        childLocs.push(`${origin}/sitemap-${name}.xml`);
      },
    );
    splitEntries(both(productEntries), maxUrls, maxBytes).forEach((part, i) => {
      put(`products-${i + 1}`, urlsetXml(part));
      childLocs.push(`${origin}/sitemap-products-${i + 1}.xml`);
    });
    put('index', indexXml(childLocs));

    const built: Built = { key, builtAt: Date.now(), files };
    this.cache.delete(shop.id);
    this.cache.set(shop.id, built);
    // Oldest build first: a Map iterates in insertion order (rebuilt = re-inserted).
    for (const oldest of this.cache.keys()) {
      if (this.cache.size <= MAX_CACHED_SHOPS) break;
      this.cache.delete(oldest);
    }
    return built;
  }
}
