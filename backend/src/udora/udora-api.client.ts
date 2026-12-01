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

// Any other non-2xx. `message` is Udora's own text, clipped, never a token.
export class UdoraApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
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

function errorMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (typeof parsed?.message === 'string' && parsed.message.trim()) {
      return `Udora: ${parsed.message.trim().slice(0, 200)}`;
    }
  } catch {
    // not JSON
  }
  return `Udora answered ${status}`;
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
      throw new UdoraApiError(res.status, errorMessage(res.body, res.status));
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
  ): Promise<{ items: unknown[]; total: number }> {
    if (
      q.createdDate !== undefined &&
      !/^\d{4}-\d{2}-\d{2}$/.test(q.createdDate)
    )
      throw new Error('bad date');
    const params = new URLSearchParams({ shopId: String(shopId) });
    if (q.id !== undefined) params.set('id', String(q.id));
    if (q.createdDate !== undefined) params.set('createdDate', q.createdDate);
    if (q.status !== undefined) params.set('status', String(q.status));
    params.set('page', String(q.page));
    params.set('limit', String(Math.min(100, Math.max(1, q.limit))));
    const r = (await this.call(
      token,
      'GET',
      `/apiseller/orders/list?${params.toString()}`,
    )) as { items?: unknown; total?: unknown } | null;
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
