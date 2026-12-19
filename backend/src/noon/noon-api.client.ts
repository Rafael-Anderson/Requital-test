import { Injectable } from '@nestjs/common';
import { createLogger } from '../common/logging/logger';
import { NOON_API_ORIGIN, NOON_USER_AGENT } from './noon-config';
import { NoonHttp, type NoonRawResponse } from './noon-http';
import { buildLoginJwt, type NoonKeyFile } from './noon-key';

const logger = createLogger('NoonApi');

// What every caller gets back: never the raw body of a failure (it may echo
// request data), only a status, a short noon code and message.
export class NoonApiError extends Error {
  constructor(
    readonly kind: 'credentials_rejected' | 'rate_limited' | 'http' | 'network',
    readonly httpStatus: number | null,
    message: string,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

export interface NoonSession {
  shopId: number;
  key: NoonKeyFile;
  projectCode: string;
}

const MAX_ATTEMPTS = 4;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// noon's error body: { status_id, code, message, fields, doc_url }. Only a short
// code and message are kept.
function describe(res: NoonRawResponse): string {
  try {
    const b = JSON.parse(res.body) as {
      code?: unknown;
      message?: unknown;
      status_code?: unknown;
    };
    const code =
      typeof b.code === 'string'
        ? b.code
        : typeof b.status_code === 'string'
          ? b.status_code
          : '';
    const msg = typeof b.message === 'string' ? b.message : '';
    return `HTTP ${res.status}${code ? ` ${code}` : ''}${msg ? `: ${msg}` : ''}`.slice(
      0,
      300,
    );
  } catch {
    return `HTTP ${res.status}`;
  }
}

// Session cookie per shop (key_id + project), kept in memory; a 401 logs in
// again once. Rate limits: noon's X-Ratelimit-Retry-After (seconds) is waited
// out on a 429 when short, otherwise exponential backoff with jitter on 429 and
// 5xx, at most MAX_ATTEMPTS tries. 401/403 after a fresh login is
// credentials_rejected (the caller trips the circuit breaker).
@Injectable()
export class NoonApiClient {
  private readonly cookies = new Map<string, string>();
  // Sleep hook for tests (no real waiting under jest).
  wait: (ms: number) => Promise<void> = sleep;

  constructor(private readonly http: NoonHttp) {}

  private cacheKey(s: NoonSession) {
    return `${s.shopId}:${s.key.keyId}:${s.projectCode}`;
  }

  forget(shopId: number) {
    for (const k of [...this.cookies.keys()])
      if (k.startsWith(`${shopId}:`)) this.cookies.delete(k);
  }

  async login(s: NoonSession): Promise<string> {
    const res = await this.http.request(
      NOON_API_ORIGIN,
      '/identity/public/v1/api/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': NOON_USER_AGENT,
        },
        body: JSON.stringify({
          token: buildLoginJwt(s.key),
          default_project_code: s.projectCode,
        }),
      },
    );
    if (res.status === 401 || res.status === 403 || res.status === 400) {
      throw new NoonApiError(
        'credentials_rejected',
        res.status,
        `noon refused the key: ${describe(res)}`,
      );
    }
    if (res.status === 429) {
      throw new NoonApiError(
        'rate_limited',
        429,
        'noon rate limit on login',
        Number(res.retryAfter) || null,
      );
    }
    if (res.status < 200 || res.status >= 300 || !res.setCookie) {
      throw new NoonApiError(
        'http',
        res.status,
        `noon login failed: ${describe(res)}`,
      );
    }
    // Keep only name=value pairs (drop attributes).
    const cookie = res.setCookie
      .split(/,(?=\s*[A-Za-z0-9_-]+=)/)
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
    this.cookies.set(this.cacheKey(s), cookie);
    return cookie;
  }

  async call<T>(
    s: NoonSession,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let relogged = false;
    for (let attempt = 1; ; attempt++) {
      const cookie =
        this.cookies.get(this.cacheKey(s)) ?? (await this.login(s));
      let res: NoonRawResponse;
      try {
        res = await this.http.request(NOON_API_ORIGIN, path, {
          method,
          headers: {
            Accept: 'application/json',
            'User-Agent': NOON_USER_AGENT,
            'X-Project': s.projectCode,
            Cookie: cookie,
            ...(body !== undefined
              ? { 'Content-Type': 'application/json' }
              : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        if (attempt >= MAX_ATTEMPTS) {
          throw new NoonApiError(
            'network',
            null,
            `noon unreachable: ${e instanceof Error ? e.name : 'error'}`,
          );
        }
        await this.wait(this.backoff(attempt));
        continue;
      }
      if ((res.status === 401 || res.status === 403) && !relogged) {
        relogged = true;
        this.cookies.delete(this.cacheKey(s));
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new NoonApiError(
          'credentials_rejected',
          res.status,
          describe(res),
        );
      }
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.retryAfter);
        if (attempt >= MAX_ATTEMPTS) {
          throw new NoonApiError(
            res.status === 429 ? 'rate_limited' : 'http',
            res.status,
            describe(res),
            Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
          );
        }
        const waitMs =
          res.status === 429 &&
          Number.isFinite(retryAfter) &&
          retryAfter > 0 &&
          retryAfter <= 30
            ? retryAfter * 1000
            : this.backoff(attempt);
        logger.warn('noon call retried', {
          shopId: s.shopId,
          path,
          status: res.status,
          attempt,
        });
        await this.wait(waitMs);
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        throw new NoonApiError('http', res.status, describe(res));
      }
      if (!res.body) return {} as T;
      try {
        return JSON.parse(res.body) as T;
      } catch {
        throw new NoonApiError(
          'http',
          res.status,
          'noon answered with something that is not JSON',
        );
      }
    }
  }

  // 1s, 2s, 4s ... with +-30% jitter.
  private backoff(attempt: number): number {
    const base = 1000 * 2 ** (attempt - 1);
    return Math.round(base * (0.7 + Math.random() * 0.6));
  }

  // ---- endpoints (paths verified against noon's API reference, 2026-12-19) ----
  whoami(s: NoonSession) {
    return this.call<Record<string, unknown>>(s, 'GET', '/identity/v1/whoami');
  }
  listWarehouses(s: NoonSession, nextToken?: string) {
    return this.call<{
      warehouses?: {
        warehouse_code: string;
        display_name?: string;
        is_active?: boolean;
      }[];
      next_token?: string;
    }>(
      s,
      'POST',
      '/warehouse-platform/v1/warehouses/list',
      nextToken ? { next_token: nextToken } : {},
    );
  }
  listCategories(s: NoonSession, body: Record<string, unknown>) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/content/v1/categories/list',
      body,
    );
  }
  listCategoryAttributes(s: NoonSession, categoryCode: string) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/content/v1/categories/attributes/list',
      { category_code: categoryCode },
    );
  }
  upsertProduct(s: NoonSession, body: Record<string, unknown>) {
    return this.call<{ sku_parent?: string }>(
      s,
      'POST',
      '/content/v1/product/upsert',
      body,
    );
  }
  getContent(s: NoonSession, skuParent: string) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/content/v1/product/content/get',
      { sku_parent: skuParent },
    );
  }
  upsertPricing(s: NoonSession, items: NoonPriceItem[]) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/pricing/v1/pricing/upsert',
      { items },
    );
  }
  updateStock(s: NoonSession, items: NoonStockItem[]) {
    return this.call<{ items?: { partner_sku?: string; status?: string }[] }>(
      s,
      'POST',
      '/stock/v1/stock-update',
      { items },
    );
  }
  getStock(s: NoonSession, body: Record<string, unknown>) {
    return this.call<{
      items?: { warehouse_code?: string; partner_sku?: string; qty?: number }[];
    }>(s, 'POST', '/stock/v1/stock-list', body);
  }
  getOrder(s: NoonSession, orderNr: string) {
    return this.call<NoonFbpiOrder>(
      s,
      'GET',
      `/fbpi/v1/fbpi-order/${encodeOrderNr(orderNr)}/get`,
    );
  }
  getCustomer(s: NoonSession, orderNr: string) {
    return this.call<NoonFbpiCustomer>(
      s,
      'GET',
      `/fbpi/v1/fbpi-order/${encodeOrderNr(orderNr)}/customer-details/get`,
    );
  }
  markOutOfStock(s: NoonSession, orderNr: string, mpItemNrs: string[]) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/fbpi/v1/fbpi-order/update',
      {
        fbpi_order_nr: orderNr,
        items: mpItemNrs.map((n) => ({
          mp_item_nr: n,
          status: 'UPDATE_ORDER_REQUEST_ITEM_STATUS_OUT_OF_STOCK',
        })),
      },
    );
  }
  getNoonAwbs(s: NoonSession, countryCode: string, qty: number) {
    return this.call<{ awb_nrs?: string[] }>(
      s,
      'POST',
      '/fbpi/v1/shipment/noon-logistics-awbs/get',
      { country_code: countryCode, qty },
    );
  }
  createShipment(s: NoonSession, body: Record<string, unknown>) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/fbpi/v1/shipment/create',
      body,
    );
  }
  cancelShipment(
    s: NoonSession,
    warehouseCode: string,
    integrationShipmentNr: string,
  ) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/fbpi/v1/shipment/cancel',
      {
        warehouse_code: warehouseCode,
        integration_shipment_nr: integrationShipmentNr,
      },
    );
  }
  uploadOrderInvoice(
    s: NoonSession,
    body: {
      fbpi_order_nr: string;
      invoice: string;
      invoice_nr: string;
      issued_at: string;
      idempotency_key: string;
    },
  ) {
    return this.call<Record<string, unknown>>(
      s,
      'POST',
      '/fbpi/v1/fbpi-order/invoice/upload',
      body,
    );
  }
}

// An order number goes into a URL path: only the characters noon uses.
export function encodeOrderNr(orderNr: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderNr))
    throw new NoonApiError('http', null, 'unexpected noon order number');
  return orderNr;
}

export interface NoonPriceItem {
  partner_sku: string;
  country_code: string;
  price?: number | null;
  msrp?: number | null;
  is_active?: boolean | null;
}
export interface NoonStockItem {
  warehouse_code: string;
  partner_sku: string;
  qty: number;
}
export interface NoonFbpiOrderItem {
  mp_item_nr: string;
  partner_sku: string;
  mp_status: string;
  integration_status: string;
  delivered_invoice_price: number;
  cancellation_reason_code?: string | null;
  estimated_shipping_date?: string | null;
}
export interface NoonFbpiOrder {
  fbpi_order_nr: string;
  mp_code?: string;
  mp_order_nr?: string;
  mp_country_code: string;
  currency_code: string;
  warehouse_code: string;
  items: NoonFbpiOrderItem[];
  order_created_at?: string;
}
export interface NoonFbpiCustomer {
  first_name?: string;
  last_name?: string;
  city?: string;
  administrative_division?: string;
}
