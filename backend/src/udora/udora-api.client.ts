import { Injectable } from '@nestjs/common';
import { UdoraHttp } from './udora-http';

// Udora answered 401 or 403: the saved API token was refused (or revoked by a
// "Refresh token" in the Udora account). Never retried blindly: repeated 401s
// can get the source address temporarily blocked (Udora API FAQ).
export class UdoraUnauthorizedError extends Error {
  constructor(readonly status: number) {
    super(`Udora refused the API token (${status})`);
  }
}

// 429. `retryAfterMs` from Retry-After (seconds) when present, else a default.
export class UdoraThrottledError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Udora rate limit reached');
  }
}

// Any other non-2xx. `message` is Udora's own text, clipped, never a token;
// `path` is the endpoint without its query string ("orders/list").
export class UdoraApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly path: string = '',
    readonly udoraMessage: string | null = null,
  ) {
    super(message);
  }
}

// The endpoint part of a request path, for diagnostics: "/apiseller/orders/list?x"
// gives "orders/list". Never carries the query string.
export function udoraCallPath(path: string): string {
  return path
    .replace(/^\/apiseller\//, '')
    .replace(/\?.*$/, '')
    .slice(0, 64);
}

// A call that Requital refuses to send: the token was refused (a 401/403 stops
// EVERY call for the token until it is replaced or Test connection succeeds:
// Udora blocks the source IP after repeated 401s), or the connection is gone.
export class UdoraPausedError extends Error {
  constructor(readonly reason: 'rejected' | 'disconnected') {
    super(
      reason === 'rejected'
        ? 'Udora refused the saved API token; calls are paused until it is replaced or Test connection succeeds'
        : 'Udora is not connected',
    );
  }
}

export const DEFAULT_RETRY_AFTER_MS = 60_000;
const MAX_RETRY_AFTER_MS = 60 * 60_000;

export function retryAfterMs(header: string | null): number {
  if (header !== null && /^\d{1,6}$/.test(header.trim())) {
    return Math.min(Number(header.trim()) * 1000, MAX_RETRY_AFTER_MS);
  }
  return DEFAULT_RETRY_AFTER_MS;
}

// Udora's error body (docs: { message, fields: [{ path, messages[] }] }) as one
// short line: "Validation failed (page: must be at least 1)". Field errors are
// kept because they are what says WHICH parameter Udora refused.
export function udoraErrorText(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; fields?: unknown };
    const parts: string[] = [];
    if (typeof parsed?.message === 'string' && parsed.message.trim())
      parts.push(parsed.message.trim());
    if (Array.isArray(parsed?.fields)) {
      const fields = (parsed.fields as Record<string, unknown>[])
        .slice(0, 5)
        .map((f) => {
          const path = typeof f?.path === 'string' ? f.path : '?';
          const msgs = Array.isArray(f?.messages)
            ? (f.messages as unknown[]).filter((m) => typeof m === 'string')
            : [];
          return `${path}: ${msgs.join(', ')}`;
        });
      if (fields.length) parts.push(`(${fields.join('; ')})`);
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 240) : null;
  } catch {
    return null;
  }
}

function errorMessage(body: string, status: number): string {
  const text = udoraErrorText(body);
  return text ? `Udora: ${text.slice(0, 200)}` : `Udora answered ${status}`;
}

export interface UdoraShop {
  shopId: number;
  name: string;
  status: string;
  currency: string | null;
}

export type UdoraRefuseReason = 1 | 2 | 3 | 4 | 5 | 6;

// Thin typed wrapper over the documented endpoints (Udora Seller API 0.0.1). The
// token is passed per call and only ever placed in the Authorization header.
@Injectable()
export class UdoraApiClient {
  constructor(private readonly http: UdoraHttp) {}

  private async call(
    token: string | null,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    let payload: string | FormData | undefined;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await this.http.request(path, {
      method,
      headers,
      body: payload,
    });
    if (res.status === 401 || res.status === 403) {
      throw new UdoraUnauthorizedError(res.status);
    }
    if (res.status === 429) {
      throw new UdoraThrottledError(retryAfterMs(res.retryAfter));
    }
    if (res.status < 200 || res.status >= 300) {
      throw new UdoraApiError(
        res.status,
        errorMessage(res.body, res.status),
        udoraCallPath(path),
        udoraErrorText(res.body),
      );
    }
    if (!res.body) return null;
    try {
      return JSON.parse(res.body) as unknown;
    } catch {
      return res.body;
    }
  }

  // GET /apiseller/ping/check: no authentication (docs: "security": []).
  async ping(): Promise<boolean> {
    const r = (await this.call(
      null,
      'GET',
      '/apiseller/ping/check?say=hello',
    )) as {
      say?: unknown;
    } | null;
    return typeof r?.say === 'string';
  }

  // POST /apiseller/shops: the shops this token can see (one, or a holding's).
  async shops(token: string): Promise<UdoraShop[]> {
    const out: UdoraShop[] = [];
    for (let page = 0; page < 5; page++) {
      const r = (await this.call(token, 'POST', '/apiseller/shops', {
        status: 'active',
        page,
        limit: 50,
      })) as { shops?: unknown; total?: unknown } | null;
      const shops = Array.isArray(r?.shops) ? r.shops : [];
      for (const s of shops as Record<string, unknown>[]) {
        if (typeof s.shopId !== 'number' || !Number.isInteger(s.shopId))
          continue;
        out.push({
          shopId: s.shopId,
          name:
            typeof s.name === 'string'
              ? s.name.slice(0, 255)
              : `Shop ${s.shopId}`,
          status: typeof s.status === 'string' ? s.status : 'unknown',
          currency:
            typeof s.currency === 'string' && /^[A-Z]{3}$/.test(s.currency)
              ? s.currency
              : null,
        });
      }
      const total = typeof r?.total === 'number' ? r.total : out.length;
      if (shops.length < 50 || out.length >= total) break;
    }
    return out;
  }

  // GET /apiseller/orders/list. Phone fields are always '' here (Udora API FAQ).
  // Filters (all optional, docs): createdDate (Y-m-d), status, id; limit 1-100.
  async listOrders(
    token: string,
    shopId: number,
    q: {
      createdDate?: string;
      status?: number;
      id?: number;
      page: number;
      limit: number;
    },
  ): Promise<{ items: unknown[]; total: number; notFound?: string | null }> {
    if (
      q.createdDate !== undefined &&
      !/^\d{4}-\d{2}-\d{2}$/.test(q.createdDate)
    )
      throw new Error('bad date');
    const params = new URLSearchParams({ shopId: String(shopId) });
    if (q.id !== undefined) params.set('id', String(q.id));
    if (q.createdDate !== undefined) params.set('createdDate', q.createdDate);
    if (q.status !== undefined) params.set('status', String(q.status));
    // orders/list pages start at 1 (unlike /shops and /products, which start at
    // 0): Udora answers page=0 with 400 "Validation error (page: Page must be no
    // less than 1.)", seen live on 2026-12-03 through the poll diagnostics. The
    // docs do not say; callers keep a 0-based page index.
    params.set('page', String(q.page + 1));
    params.set('limit', String(Math.min(100, Math.max(1, q.limit))));
    let r: { items?: unknown; total?: unknown } | null;
    try {
      r = (await this.call(
        token,
        'GET',
        `/apiseller/orders/list?${params.toString()}`,
      )) as { items?: unknown; total?: unknown } | null;
    } catch (e) {
      // The docs list 404 for orders/list. Asked for one day's orders (a day
      // with none, such as tomorrow), it means "no orders", not a failure:
      // returned as an empty page with Udora's text kept for the diagnostics.
      if (e instanceof UdoraApiError && e.status === 404) {
        return { items: [], total: 0, notFound: e.udoraMessage };
      }
      throw e;
    }
    return {
      items: Array.isArray(r?.items) ? r.items : [],
      total: typeof r?.total === 'number' ? r.total : 0,
    };
  }

  // GET /apiseller/orders/view
  async viewOrder(
    token: string,
    shopId: number,
    orderId: number,
  ): Promise<unknown> {
    const params = new URLSearchParams({
      shopId: String(shopId),
      orderId: String(orderId),
    });
    return this.call(
      token,
      'GET',
      `/apiseller/orders/view?${params.toString()}`,
    );
  }

  async accept(token: string, orderId: number): Promise<void> {
    await this.call(token, 'POST', '/apiseller/orders/accept', { orderId });
  }

  async refuse(
    token: string,
    orderId: number,
    reason: UdoraRefuseReason,
    reasonText: string | null,
    commentClient: string | null,
  ): Promise<void> {
    await this.call(token, 'POST', '/apiseller/orders/refuse', {
      orderId,
      reason,
      ...(reasonText ? { reasonText } : {}),
      ...(commentClient ? { commentClient } : {}),
    });
  }

  async courierLeft(token: string, orderId: number): Promise<void> {
    await this.call(token, 'POST', '/apiseller/orders/courierLeft', {
      orderId,
    });
  }

  // "Order assembled" (postal status). Requital has no postal flow, so nothing
  // queues it today; it exists so the status gate covers every documented call.
  async pack(token: string, orderId: number): Promise<void> {
    await this.call(token, 'POST', '/apiseller/orders/pack', { orderId });
  }

  async finish(token: string, orderId: number): Promise<void> {
    await this.call(token, 'POST', '/apiseller/orders/finish', { orderId });
  }

  // POST /apiseller/orders/uploadPhoto (multipart). type 0 = before delivery,
  // 1 = after delivery. JPEG or PNG only (docs).
  async uploadPhoto(
    token: string,
    shopId: number,
    orderId: number,
    type: 0 | 1,
    photo: { bytes: Buffer; mime: 'image/jpeg' | 'image/png' },
  ): Promise<void> {
    const form = new FormData();
    form.append('orderId', String(orderId));
    form.append('shopId', String(shopId));
    form.append('type', String(type));
    form.append(
      'photo',
      new Blob([new Uint8Array(photo.bytes)], { type: photo.mime }),
      photo.mime === 'image/png' ? 'photo.png' : 'photo.jpg',
    );
    await this.call(token, 'POST', '/apiseller/orders/uploadPhoto', form);
  }
}
