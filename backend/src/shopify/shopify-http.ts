import { Injectable } from '@nestjs/common';
import { isMyshopifyDomain } from './shopify-domain';
import { outboundFetch } from '../common/outbound-guard';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export const SHOPIFY_HTTP_TIMEOUT_MS = 15_000;

// The ONE place a request leaves for Shopify. Only https://<name>.myshopify.com
// is reachable from here (the host is re-checked on every call). Under
// NODE_ENV=test nothing is sent unless a test installed a fake with `useFetch`:
// no test can reach a real store by accident.
@Injectable()
export class ShopifyHttp {
  private fake: FetchLike | null = null;

  useFetch(fn: FetchLike | null): void {
    this.fake = fn;
  }

  async request(
    shopDomain: string,
    path: string,
    init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string },
  ): Promise<{ status: number; body: string; retryAfter: string | null }> {
    if (!isMyshopifyDomain(shopDomain)) {
      throw new Error('refusing a non-myshopify host');
    }
    if (!path.startsWith('/admin/')) throw new Error('refusing a non-admin path');
    const impl: FetchLike | null =
      this.fake ??
      (process.env.NODE_ENV === 'test' ? null : (outboundFetch('shopify') as unknown as FetchLike));
    if (!impl) throw new Error('Shopify HTTP is disabled under test');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), SHOPIFY_HTTP_TIMEOUT_MS);
    try {
      const res = await impl(`https://${shopDomain}${path}`, {
        ...init,
        signal: ac.signal,
      });
      return {
        status: res.status,
        body: await res.text(),
        retryAfter: res.headers.get('retry-after'),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
