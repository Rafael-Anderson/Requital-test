import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import type { RowDataPacket } from 'mysql2/promise';
import { createLogger } from '../common/logging/logger';
import { resolveCanonicalOrigin } from '../common/storefront-url';

// Same STOREFRONT_ROOT_DOMAIN as ShopService (duplicated, not shared — this
// codebase already duplicates STOREFRONT_URL across half a dozen services
// rather than centralizing a one-line env read, see e.g. payments.service.ts).
const STOREFRONT_ROOT_DOMAIN =
  process.env.STOREFRONT_ROOT_DOMAIN ?? 'requital.io';

const logger = createLogger('DomainsService');

export interface ResolvedHost {
  subdomain: string;
  // Host (no scheme) every public storefront URL of this shop should be on.
  canonicalHost: string;
  // Set only when the shop sells in Arabic: its pages are then also at /ar/...
  // (first = the home page opens in Arabic). See docs/reference/arabic.md.
  arabic?: { first: boolean };
}

// resolveSubdomain is hit on EVERY storefront request (storefront/proxy.ts) and
// every uncached TLS handshake for a custom domain (Caddy `ask`). A 30s
// in-memory TTL turns that into at most one DB query per host per 30s. Chosen
// short on purpose: a connect / disconnect / verify must reflect quickly, and
// those three write paths call invalidate() so they're immediate anyway — the
// TTL only bounds staleness from something this service can't see (a direct DB
// edit, a sweep on another instance). docs/plans/custom-domain-resolver.md P6.
const RESOLVE_CACHE_TTL_MS = 30_000;
const RESOLVE_CACHE_MAX = 1_000;

@Injectable()
export class DomainsService {
  constructor(private readonly db: DatabaseService) {}

  private readonly resolveCache = new Map<
    string,
    { hit: ResolvedHost | null; expires: number }
  >();
  private cacheHits = 0;
  private cacheMisses = 0;

  // Backs Caddy's on-demand TLS `ask` config — called on every TLS handshake
  // for a hostname Caddy hasn't already got a cert for, so this needs to
  // stay a single indexed lookup and nothing heavier.
  async isKnownDomain(domain: string): Promise<boolean> {
    return (await this.resolveSubdomain(domain)) !== null;
  }

  // Backs the storefront's own middleware (see storefront/proxy.ts) — it needs
  // the shop's real subdomain to rewrite an incoming request onto the existing
  // /[shop]/... route tree, not just a yes/no. Two shapes of "known" domain,
  // matching the two site blocks that both point Caddy's `ask` at
  // isKnownDomain above (see the Caddyfile): a `{subdomain}.requital.io`
  // wildcard host (real for any shop with that subdomain, regardless of its
  // current domainType — a shop that switched to a custom domain shouldn't
  // suddenly break its old default URL), or a shop's own connected
  // customDomain, which resolves back to that same shop's subdomain (the app's
  // internal routing key is always the subdomain, never the custom domain
  // itself). Result is TTL-cached — see RESOLVE_CACHE_TTL_MS.
  async resolveSubdomain(domain: string): Promise<string | null> {
    return (await this.resolveHost(domain))?.subdomain ?? null;
  }

  // The same lookup plus the shop's CANONICAL host (resolveCanonicalOrigin: the
  // verified custom domain, else the subdomain host). proxy.ts 301s any other
  // host of the shop to it, so a shop is indexed under one host only. A
  // "www." twin of a verified custom domain (or the bare twin of a verified
  // "www." domain) also resolves, only so it can be redirected there.
  async resolveHost(domain: string): Promise<ResolvedHost | null> {
    const host = domain.toLowerCase();
    const cached = this.resolveCache.get(host);
    if (cached && cached.expires > Date.now()) {
      this.cacheHits++;
      return cached.hit;
    }
    this.cacheMisses++;
    const hit = await this.lookupHost(host);
    this.putCache(host, hit);
    return hit;
  }

  private async lookupHost(domain: string): Promise<ResolvedHost | null> {
    const suffix = `.${STOREFRONT_ROOT_DOMAIN}`;
    if (domain.endsWith(suffix)) {
      const subdomain = domain.slice(0, -suffix.length);
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT subdomain, customDomain, domainType, customDomainStatus, arabicEnabled, arabicFirst FROM shop WHERE subdomain = ? LIMIT 1`,
        [subdomain],
      );
      return rows.length > 0 ? this.hitOf({ ...rows[0], subdomain }) : null;
    }
    // A custom domain resolves ONLY once its DNS-TXT ownership check has passed
    // (customDomainStatus = 'verified' — see CustomDomainVerificationService).
    // A pending/verifying/failed claim must not route to any storefront. This
    // single clause also gates the Caddy on-demand-TLS `ask`
    // (GET /domains/verify), since isKnownDomain() above delegates here — an
    // unverified domain is neither served nor issued a cert. Its www/bare twin
    // is tried second and only ever answers for that same verified shop.
    const twin = domain.startsWith('www.') ? domain.slice(4) : `www.${domain}`;
    for (const candidate of [domain, twin]) {
      if (!candidate.includes('.')) continue;
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT subdomain, customDomain, domainType, customDomainStatus, arabicEnabled, arabicFirst FROM shop
         WHERE customDomain = ? AND domainType = 'custom' AND customDomainStatus = 'verified' LIMIT 1`,
        [candidate],
      );
      if (rows.length > 0) return this.hitOf(rows[0]);
    }
    return null;
  }

  private hitOf(row: Record<string, unknown>): ResolvedHost {
    const origin = resolveCanonicalOrigin({
      subdomain: row.subdomain as string,
      customDomain: (row.customDomain as string | null) ?? null,
      domainType: (row.domainType as string | null) ?? null,
      customDomainStatus: (row.customDomainStatus as string | null) ?? null,
    });
    return {
      subdomain: row.subdomain as string,
      canonicalHost: new URL(origin).host,
      ...(row.arabicEnabled
        ? { arabic: { first: Boolean(row.arabicFirst) } }
        : {}),
    };
  }

  private putCache(domain: string, hit: ResolvedHost | null): void {
    if (this.resolveCache.size >= RESOLVE_CACHE_MAX) {
      // Cheap FIFO eviction — a flood of junk hostnames can't grow it unbounded.
      for (const oldest of this.resolveCache.keys()) {
        this.resolveCache.delete(oldest);
        break;
      }
    }
    this.resolveCache.set(domain, {
      hit,
      expires: Date.now() + RESOLVE_CACHE_TTL_MS,
    });
  }

  // Called by ShopService.updateDomain (connect/disconnect) and
  // CustomDomainVerificationService.verifyClaim (verified/failed) so a domain
  // state change is reflected on the very next request, not after ≤30s. The
  // whole cache is dropped: a verify also changes the CANONICAL host cached
  // under the shop's subdomain host and under the www twin (rare, cheap).
  invalidate(domain?: string): void {
    if (domain) logger.debug('resolve-cache cleared', { domain });
    this.resolveCache.clear();
  }

  @Interval(60_000)
  logCacheStats(): void {
    if (process.env.NODE_ENV === 'test') return;
    const total = this.cacheHits + this.cacheMisses;
    if (total === 0) return;
    logger.info('resolve-cache stats (last 60s window)', {
      hits: this.cacheHits,
      misses: this.cacheMisses,
      hitRate: +(this.cacheHits / total).toFixed(3),
      size: this.resolveCache.size,
    });
    this.cacheHits = 0;
    this.cacheMisses = 0;
  }

  // Backs the CORS origin check in main.ts — narrower than isKnownDomain on
  // purpose: the *.requital.io shape is already covered by a static regex
  // there before this is ever called, so the only case worth a DB round-trip
  // is a merchant's own connected custom domain.
  async isCustomDomain(domain: string): Promise<boolean> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM shop WHERE customDomain = ? AND domainType = 'custom' LIMIT 1`,
      [domain],
    );
    return rows.length > 0;
  }
}
