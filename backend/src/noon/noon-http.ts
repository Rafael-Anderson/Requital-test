import { Injectable } from '@nestjs/common';
import { NOON_API_ORIGIN, NOON_SANDBOX_ORIGIN } from './noon-config';
import { outboundFetch } from '../common/outbound-guard';

export type NoonFetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export const NOON_HTTP_TIMEOUT_MS = 20_000;
const ALLOWED_ORIGINS = new Set([NOON_API_ORIGIN, NOON_SANDBOX_ORIGIN]);
const SAFE_PATH = /^\/[A-Za-z0-9/_-]+$/;

export interface NoonRawResponse {
  status: number;
  body: string;
  setCookie: string | null;
  retryAfter: string | null;
  remaining: string | null;
}

// The ONLY outbound path to noon. Fixed origins, path shape checked, a timeout,
// and under NODE_ENV=test nothing is sent unless a test installed a fake.
@Injectable()
export class NoonHttp {
  private fake: NoonFetchLike | null = null;

  useFetch(fn: NoonFetchLike | null): void {
    this.fake = fn;
  }

  async request(
    origin: string,
    path: string,
    init: {
      method: 'GET' | 'POST';
      headers: Record<string, string>;
      body?: string;
    },
  ): Promise<NoonRawResponse> {
    if (!ALLOWED_ORIGINS.has(origin))
      throw new Error('refusing a non-noon host');
    if (!SAFE_PATH.test(path))
      throw new Error('refusing an unexpected noon path');
    const impl: NoonFetchLike | null =
      this.fake ?? (process.env.NODE_ENV === 'test' ? null : outboundFetch('noon'));
    if (!impl) throw new Error('noon HTTP is disabled under test');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), NOON_HTTP_TIMEOUT_MS);
    try {
      const res = await impl(`${origin}${path}`, {
        ...init,
        signal: ac.signal,
      });
      return {
        status: res.status,
        body: await res.text(),
        setCookie: res.headers.get('set-cookie'),
        retryAfter:
          res.headers.get('x-ratelimit-retry-after') ??
          res.headers.get('retry-after'),
        remaining: res.headers.get('x-ratelimit-remaining'),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
