import { AsyncLocalStorage } from 'async_hooks';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export type ShopperLanguage = 'en' | 'ar';

const store = new AsyncLocalStorage<ShopperLanguage>();

// The language the shopper is reading, for a request of the storefront. 'en' for
// everything else: the admin, jobs and webhooks have none.
export function requestLanguage(): ShopperLanguage {
  return store.getStore() ?? 'en';
}

export function runWithLanguage<T>(language: ShopperLanguage, fn: () => T): T {
  return store.run(language, fn);
}

// The storefront adds `lang=ar` to every call it makes for an Arabic page. It is taken
// off the address here, before a query DTO sees it: every route would otherwise need
// the field, and the validation pipe answers 400 to one it does not know.
@Injectable()
export class RequestLanguageMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    const at = req.url.indexOf('?');
    if (at === -1) return next();
    const parts = req.url.slice(at + 1).split('&');
    const kept = parts.filter((p) => !p.startsWith('lang='));
    if (kept.length === parts.length) return next();
    req.url = req.url.slice(0, at) + (kept.length ? `?${kept.join('&')}` : '');
    store.run(parts.includes('lang=ar') ? 'ar' : 'en', next);
  }
}
