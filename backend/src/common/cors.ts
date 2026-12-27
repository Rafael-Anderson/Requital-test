import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

const REQUITAL_SUBDOMAIN_ORIGIN = /^https:\/\/([a-z0-9-]+\.)?requital\.io$/;
// Custom response headers are not readable by fetch() cross-origin unless
// listed: every app reads its CSRF token from X-CSRF-Token (common/csrf.ts).
const EXPOSED = ['X-CSRF-Token', 'Retry-After'];
const ADMIN_ORIGIN = 'https://admin.requital.io';

const originOf = (url: string | undefined): string | null => {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
};

// Which pages may call this API from a browser, and with whose sign-in.
//   - The admin's own address (ADMIN_ORIGINS, ADMIN_URL): everything, with cookies.
//   - A shop page (*.requital.io or a connected domain): the public shop routes
//     and uploaded files (fonts) only, and never with cookies. The storefront itself calls same-origin
//     through its /api proxy, so a shopper's session never needs this.
//   - Anything else, and a request with no Origin (a server): no CORS headers.
export function corsFor(isCustomDomain: (host: string) => Promise<boolean>) {
  const admin = new Set(
    [
      ...(
        process.env.ADMIN_ORIGINS ??
        'http://localhost:3001,http://localhost:3002'
      ).split(','),
      process.env.ADMIN_URL,
      ADMIN_ORIGIN,
    ]
      .map((o) => originOf(o?.trim()))
      .filter((o): o is string => o !== null && !isShopOrigin(o)),
  );
  return (
    req: Request,
    done: (err: Error | null, options: CorsOptions) => void,
  ) => {
    // Answers differ per page, so a shared cache must keep them apart.
    req.res?.vary('Origin');
    const origin = req.headers.origin;
    const none: CorsOptions = { origin: false };
    if (!origin) return done(null, none);
    if (admin.has(origin)) {
      return done(null, {
        origin,
        credentials: true,
        exposedHeaders: EXPOSED,
      });
    }
    const path = (req.originalUrl ?? req.url).split('?')[0];
    if (!/^\/(public|uploads)\//.test(path)) return done(null, none);
    const shop: CorsOptions = { origin, exposedHeaders: EXPOSED };
    if (REQUITAL_SUBDOMAIN_ORIGIN.test(origin)) return done(null, shop);
    isCustomDomain(origin.replace(/^https?:\/\//, ''))
      .then((ok) => done(null, ok ? shop : none))
      .catch(() => done(null, none));
  };
}

// A shop's own page must never be let in as "the admin" by a setting.
function isShopOrigin(origin: string): boolean {
  return REQUITAL_SUBDOMAIN_ORIGIN.test(origin) && origin !== ADMIN_ORIGIN;
}
