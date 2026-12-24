import { HttpStatus, HttpException } from '@nestjs/common';
import { createLogger } from './logging/logger';

// The one gate between this backend and every third party it integrates with.
//
//   NODE_ENV=production  every call goes out, exactly as before this file existed.
//   NODE_ENV=test        nothing goes out. A spec installs a fake (each client's
//                        own seam, or a mocked globalThis.fetch).
//   anything else        a call goes out only when ALLOW_OUTBOUND_PROVIDERS names
//                        that provider, e.g. ALLOW_OUTBOUND_PROVIDERS=deliveroo,slider
//
// A local backend copies real or shared credentials easily and runs the same
// background jobs as production (polling, retries, order pushes), so having a
// credential is not a reason to call. Provider code never calls fetch directly:
// tools/check-outbound-guard.js fails CI if it does.
export const OUTBOUND_PROVIDERS = [
  'deliveroo',
  'noon',
  'udora',
  'shopify',
  'slider',
  'stripe',
  'tabby',
  'tamara',
  'paypal',
  'nomod',
  'whatsapp',
  'email',
  'anthropic',
  // Ad platforms' server-side conversion APIs.
  'meta_ads',
  'tiktok_ads',
  'snapchat_ads',
  // Browsers' own push services (phone notifications).
  'web_push',
  // The same in the phone app: Google for Android, Apple for iPhone.
  'firebase',
  'apple_push',
] as const;
export type OutboundProvider = (typeof OUTBOUND_PROVIDERS)[number];

export const OUTBOUND_ENV = 'ALLOW_OUTBOUND_PROVIDERS';

export class OutboundBlockedError extends HttpException {
  constructor(readonly provider: OutboundProvider) {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message:
          process.env.NODE_ENV === 'test'
            ? `Blocked a real call to ${provider}: tests never reach a third party. Install a fake.`
            : `Blocked a real call to ${provider}: this backend is not running in production. To allow it, add ${provider} to ${OUTBOUND_ENV} in backend/.env.`,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    this.name = 'OutboundBlockedError';
    this.message = (this.getResponse() as { message: string }).message;
  }
}

const logger = createLogger('OutboundGuard');
const warned = new Set<OutboundProvider>();
// What a mocked fetch is told apart from, under NODE_ENV=test only.
const nativeFetch = globalThis.fetch;

function allowedByEnv(provider: OutboundProvider): boolean {
  return (process.env[OUTBOUND_ENV] ?? '')
    .split(',')
    .some((p) => p.trim().toLowerCase() === provider);
}

// A fake server on this machine is not a third party.
function isLoopback(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function assertOutboundAllowed(
  provider: OutboundProvider,
  url?: string,
): void {
  if (process.env.NODE_ENV === 'production') return;
  if (isLoopback(url)) return;
  if (process.env.NODE_ENV === 'test') {
    if (globalThis.fetch !== nativeFetch) return;
  } else if (allowedByEnv(provider)) {
    return;
  }
  const err = new OutboundBlockedError(provider);
  // Several callers turn any failure into "could not reach ...", so the reason
  // is also logged, once per provider: a poller would repeat it every minute.
  if (!warned.has(provider)) {
    warned.add(provider);
    logger.warn(err.message);
  }
  throw err;
}

// fetch, for a third-party provider.
export function outboundFetch(provider: OutboundProvider): typeof fetch {
  return async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : (input as Request).url;
    assertOutboundAllowed(provider, url);
    return globalThis.fetch(input, init);
  };
}
