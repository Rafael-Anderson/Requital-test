import { Injectable } from '@nestjs/common';
import { outboundFetch } from '../common/outbound-guard';

export type UdoraFetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string | FormData;
    signal?: AbortSignal;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

// The only Udora API host (docs: "servers": live https://apis.udora.com). Never
// configurable: the API token is only ever sent here.
export const UDORA_API_ORIGIN = 'https://apis.udora.com';
export const UDORA_HTTP_TIMEOUT_MS = 15_000;

// The ONE place a request leaves for Udora. Only paths under /apiseller/ on the
// fixed origin are reachable. Under NODE_ENV=test nothing is sent unless a test
// installed a fake with `useFetch`: no test can reach the real API by accident,
// with or without credentials.
@Injectable()
export class UdoraHttp {
  private fake: UdoraFetchLike | null = null;

  useFetch(fn: UdoraFetchLike | null): void {
    this.fake = fn;
  }

  async request(
    path: string,
    init: {
      method: 'GET' | 'POST';
      headers: Record<string, string>;
      body?: string | FormData;
    },
  ): Promise<{ status: number; body: string; retryAfter: string | null }> {
    if (!/^\/apiseller\/[A-Za-z0-9/]+(\?[A-Za-z0-9=&%._-]*)?$/.test(path)) {
      throw new Error('refusing a non-apiseller path');
    }
    const impl: UdoraFetchLike | null =
      this.fake ?? (process.env.NODE_ENV === 'test' ? null : outboundFetch('udora'));
    if (!impl) throw new Error('Udora HTTP is disabled under test');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), UDORA_HTTP_TIMEOUT_MS);
    try {
      const res = await impl(`${UDORA_API_ORIGIN}${path}`, {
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
