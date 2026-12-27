import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import {
  isPublicAddress,
  safeFetchImage,
  SafeFetchError,
} from '../common/safe-fetch';
import { certificateEnd } from '../platform-health/health-checks';

const PAGE_MS = 12_000;
const PAGE_BYTES = 2 * 1024 * 1024;
export const HEAVY_BYTES = 1024 * 1024;

export type ImageLook = 'ok' | 'heavy' | 'missing' | 'unsure';

// The few things that can only be seen from outside: is the shop's page there, is its
// certificate good, do photos kept on another site still load. Reads only.
@Injectable()
export class WebLook {
  // null = it could not be opened at all.
  async page(url: string): Promise<{ status: number; body: string } | null> {
    try {
      const target = new URL(url);
      const local = process.env.NODE_ENV !== 'production';
      const { address } = await lookup(target.hostname);
      if (!local && !isPublicAddress(address)) return null;
      const res = await globalThis.fetch(target, {
        redirect: 'follow',
        signal: AbortSignal.timeout(PAGE_MS),
        headers: { 'User-Agent': 'RequitalCheck/1.0' },
      });
      const body = (await res.text()).slice(0, PAGE_BYTES);
      return { status: res.status, body };
    } catch {
      return null;
    }
  }

  certificate(host: string): Promise<Date | null> {
    return certificateEnd(host);
  }

  async image(url: string): Promise<ImageLook> {
    try {
      const got = await safeFetchImage(url, {
        maxBytes: 8 * 1024 * 1024,
        timeoutMs: 8_000,
      });
      return got.buffer.length > HEAVY_BYTES ? 'heavy' : 'ok';
    } catch (err) {
      if (!(err instanceof SafeFetchError)) return 'unsure';
      if (err.reason === 'too_large') return 'heavy';
      // A slow or busy site is not a missing photo.
      return !err.retryable &&
        ['status', 'dns', 'bad_url', 'not_image'].includes(err.reason)
        ? 'missing'
        : 'unsure';
    }
  }
}
