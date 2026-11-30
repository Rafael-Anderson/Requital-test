import { Injectable } from '@nestjs/common';
import { ShopifyHttp } from './shopify-http';
import {
  SHOPIFY_API_VERSION,
  readShopifyConfig,
  type ShopifyConfig,
} from './shopify-config';

// A token Shopify no longer accepts (revoked, uninstalled, expired and not
// refreshable). The caller marks the store needs_reauth.
export class ShopifyUnauthorizedError extends Error {
  constructor(message = 'Shopify refused the access token') {
    super(message);
  }
}

// Shopify answered 400 to a token exchange: the ID token is expired or invalid.
// ID tokens live about a minute, so this is routine: the App Home asks App
// Bridge for a fresh token and retries (X-Shopify-Retry-Invalid-Session-Request).
export class ShopifyInvalidIdTokenError extends Error {
  constructor() {
    super('Shopify refused the ID token');
  }
}

// Shopify refused a FIELD or an operation, not the token: a missing scope, or
// protected customer data the app is not approved for (GraphQL ACCESS_DENIED,
// HTTP 403). The token is still good, so this must never mark the store
// needs_reauth (doing so made a working store flap between Connected and
// Needs reconnecting, 2026-11-30).
export class ShopifyAccessDeniedError extends Error {
  constructor(message = 'Shopify denied access to part of this request') {
    super(message);
  }
}

// Shopify's cost-based limit was hit; retry after `retryAfterMs`.
export class ShopifyThrottledError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Shopify rate limit reached');
  }
}

export interface ShopifyTokenGrant {
  accessToken: string;
  scope: string;
  // null for a non-expiring (legacy) token
  expiresAt: Date | null;
  refreshToken: string | null;
  refreshTokenExpiresAt: Date | null;
}

export interface GraphqlResult<T> {
  data: T;
  cost: {
    requested: number | null;
    actual: number | null;
    available: number | null;
    restoreRate: number | null;
  };
  // Paths Shopify withheld with ACCESS_DENIED while still answering the rest
  // (protected customer data not approved): those fields come back null.
  denied?: string[];
}

function seconds(v: unknown): Date | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
    ? new Date(Date.now() + v * 1000)
    : null;
}

function parseGrant(body: string): ShopifyTokenGrant {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new Error('Shopify token response was not JSON');
  }
  if (typeof j.access_token !== 'string' || j.access_token.length === 0) {
    throw new Error('Shopify token response had no access token');
  }
  return {
    accessToken: j.access_token,
    scope: typeof j.scope === 'string' ? j.scope : '',
    expiresAt: seconds(j.expires_in),
    refreshToken:
      typeof j.refresh_token === 'string' && j.refresh_token.length > 0
        ? j.refresh_token
        : null,
    refreshTokenExpiresAt: seconds(j.refresh_token_expires_in),
  };
}

// Admin API calls. Never logs a token, a code or a body; errors carry Shopify's
// status and short message only.
@Injectable()
export class ShopifyApiClient {
  constructor(private readonly http: ShopifyHttp) {}

  private config(): ShopifyConfig {
    const cfg = readShopifyConfig();
    if (!cfg) throw new Error('Shopify is not configured on this platform');
    return cfg;
  }

  // Authorization code grant, asking for an EXPIRING offline token (required for
  // new public apps since 2026-04-01).
  async exchangeCode(shopDomain: string, code: string): Promise<ShopifyTokenGrant> {
    const cfg = this.config();
    const res = await this.http.request(shopDomain, '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: cfg.apiKey,
        client_secret: cfg.apiSecret,
        code,
        expiring: 1,
      }),
    });
    if (res.status !== 200) {
      throw new Error(`Shopify refused the authorization code (HTTP ${res.status})`);
    }
    return parseGrant(res.body);
  }

  // Token exchange (embedded apps, Shopify managed installation): trade the App
  // Bridge ID token for an EXPIRING offline access token. Form-encoded, exactly
  // as shopify.dev documents it (implement-token-exchange, Nov 2026). The ID
  // token must already be verified by the caller.
  async exchangeIdToken(shopDomain: string, idToken: string): Promise<ShopifyTokenGrant> {
    const cfg = this.config();
    const res = await this.http.request(shopDomain, '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: cfg.apiKey,
        client_secret: cfg.apiSecret,
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: idToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
        requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
        expiring: '1',
      }).toString(),
    });
    if (res.status === 400) throw new ShopifyInvalidIdTokenError();
    if (res.status !== 200) {
      throw new Error(`Shopify token exchange failed (HTTP ${res.status})`);
    }
    return parseGrant(res.body);
  }

  // Refresh-token grant. The new pair must be stored atomically by the caller; a
  // 400/401 means the refresh token is dead and the merchant must re-authorise.
  async refresh(shopDomain: string, refreshToken: string): Promise<ShopifyTokenGrant> {
    const cfg = this.config();
    const res = await this.http.request(shopDomain, '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: cfg.apiKey,
        client_secret: cfg.apiSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new ShopifyUnauthorizedError('Shopify refused the refresh token');
    }
    if (res.status !== 200) {
      throw new Error(`Shopify token refresh failed (HTTP ${res.status})`);
    }
    return parseGrant(res.body);
  }

  async graphql<T>(
    shopDomain: string,
    accessToken: string,
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<GraphqlResult<T>> {
    const res = await this.http.request(
      shopDomain,
      `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({ query, variables }),
      },
    );
    if (res.status === 401) throw new ShopifyUnauthorizedError();
    if (res.status === 403) throw new ShopifyAccessDeniedError('Shopify refused this request (HTTP 403)');
    if (res.status === 429) {
      const s = Number(res.retryAfter);
      throw new ShopifyThrottledError(Number.isFinite(s) && s > 0 ? s * 1000 : 2000);
    }
    if (res.status !== 200) throw new Error(`Shopify API error (HTTP ${res.status})`);
    let j: {
      data?: T;
      errors?: { message?: string; path?: (string | number)[]; extensions?: { code?: string } }[];
      extensions?: {
        cost?: {
          requestedQueryCost?: number;
          actualQueryCost?: number;
          throttleStatus?: { currentlyAvailable?: number; restoreRate?: number };
        };
      };
    };
    try {
      j = JSON.parse(res.body) as typeof j;
    } catch {
      throw new Error('Shopify API response was not JSON');
    }
    const cost = {
      requested: j.extensions?.cost?.requestedQueryCost ?? null,
      actual: j.extensions?.cost?.actualQueryCost ?? null,
      available: j.extensions?.cost?.throttleStatus?.currentlyAvailable ?? null,
      restoreRate: j.extensions?.cost?.throttleStatus?.restoreRate ?? null,
    };
    if (j.errors?.length) {
      if (j.errors.some((e) => e.extensions?.code === 'THROTTLED')) {
        const need = cost.requested ?? 100;
        const have = cost.available ?? 0;
        const rate = cost.restoreRate && cost.restoreRate > 0 ? cost.restoreRate : 50;
        throw new ShopifyThrottledError(Math.max(1000, Math.ceil(((need - have) / rate) * 1000)));
      }
      if (j.errors.some((e) => e.extensions?.code === 'UNAUTHORIZED')) {
        throw new ShopifyUnauthorizedError();
      }
      if (j.errors.every((e) => e.extensions?.code === 'ACCESS_DENIED')) {
        const denied = j.errors.map((e) => (Array.isArray(e.path) ? e.path.join('.') : '')).filter(Boolean);
        // Partial answer: keep what Shopify did return, the withheld fields are null.
        if (j.data !== undefined && j.data !== null) return { data: j.data, cost, denied };
        throw new ShopifyAccessDeniedError(
          `Shopify denied access: ${String(j.errors[0]?.message ?? 'access denied').slice(0, 200)}`,
        );
      }
      throw new Error(
        `Shopify API error: ${String(j.errors[0]?.message ?? 'unknown').slice(0, 200)}`,
      );
    }
    if (j.data === undefined) throw new Error('Shopify API response had no data');
    return { data: j.data, cost };
  }
}
