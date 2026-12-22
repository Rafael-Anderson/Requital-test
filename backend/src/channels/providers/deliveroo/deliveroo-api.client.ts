import { createHash } from 'crypto';
import {
  DELIVEROO_HOSTS,
  platformCredentialsFor,
  type DeliverooCredentials,
  type DeliverooEnv,
} from './deliveroo-environment';
import {
  OutboundBlockedError,
  outboundFetch,
} from '../../../common/outbound-guard';

export type { DeliverooCredentials } from './deliveroo-environment';

// Deliveroo HTTP client. Every request is checked against the hosts of ONE
// environment before it leaves (sandbox or production, from
// deliveroo-environment.ts), so a sandbox credential can never reach a
// production host or the other way round, and nothing reaches any other host.
// Hosts and the token flow are VERIFIED from the public docs (authentication.md
// AUTH_HOST table; Picking / Catalogue reference `servers`).
export interface DeliverooBases {
  tokenUrl: string;
  apiBase: string;
  orderBase: string;
  menuBase: string;
}

export function deliverooBases(env: DeliverooEnv): DeliverooBases {
  const h = DELIVEROO_HOSTS[env];
  return {
    tokenUrl: `https://${h.auth}/oauth2/token`,
    apiBase: `https://${h.api}`,
    orderBase: `https://${h.api}/order`,
    menuBase: `https://${h.api}/menu`,
  };
}

export const DELIVEROO_SANDBOX = deliverooBases('sandbox');
export const DELIVEROO_PRODUCTION = deliverooBases('production');

function hostsOf(env: DeliverooEnv): Set<string> {
  return new Set([DELIVEROO_HOSTS[env].auth, DELIVEROO_HOSTS[env].api]);
}

export interface DeliverooResponse {
  status: number;
  // Parsed JSON body or null. Never logged or surfaced to a merchant.
  json: unknown;
  retryAfterSeconds: number | null;
}

// A failure that is safe to show: fixed wording, no URL, no body, no token.
export class DeliverooCallError extends Error {
  // uncertain: the request may have reached Deliveroo, so it is not a refusal.
  constructor(
    message?: string,
    readonly uncertain = false,
  ) {
    super(message);
  }
}

// Deliveroo's own short error code (`{"error":{"code":"..."}}`), only if it looks
// like a code. Everything else in a response body is ignored.
export function errorCodeOf(json: unknown): string | null {
  const e = (json as { error?: { code?: unknown } } | null)?.error;
  return typeof e?.code === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(e.code)
    ? e.code
    : null;
}

// A 403 from Deliveroo with working credentials means the endpoint is not part
// of the API suite those credentials were issued for (seen live: the Retail
// Platform Suite sandbox credentials get 403 invalid_credentials from the
// Partner Platform Order API while the token and the Site API work). The code
// Deliveroo sends ("invalid_credentials") is misleading, so the message says
// what it really means. Fixed wording, no URL, no body.
export function suiteRefusalMessage(code: string | null): string {
  return `Deliveroo refused this request (403${code ? `, ${code}` : ''}): this endpoint is not included in the Deliveroo API suite Requital's credentials are enabled for`;
}

export function assertDeliverooUrl(url: string, env: DeliverooEnv): URL {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !hostsOf(env).has(u.hostname) || u.port) {
    throw new DeliverooCallError(`Refusing to call a non-${env} host`);
  }
  return u;
}

export function assertSandboxUrl(url: string): URL {
  return assertDeliverooUrl(url, 'sandbox');
}

// Requital's integrator credentials for an environment (Platform admin >
// Settings). Which environment a shop may use is decided by shopEnvironment()
// (the per-shop sandbox flag and DELIVEROO_ENVIRONMENT), never by NODE_ENV.
export function platformCredentials(
  env: DeliverooEnv = 'sandbox',
): DeliverooCredentials | null {
  return platformCredentialsFor(env);
}

// The connection's own credentials win. A half-filled pair (one declared key
// missing) is NOT usable and never completed from the platform fallback; the
// platform credentials of the connection's environment apply only to a
// connection that sets neither key.
export function resolveCredentials(
  own: Record<string, string> | null,
  env: DeliverooEnv = 'sandbox',
): DeliverooCredentials | null {
  const hasId = !!own?.clientId;
  const hasSecret = !!own?.clientSecret;
  if (hasId && hasSecret) {
    return { clientId: own.clientId, clientSecret: own.clientSecret };
  }
  if (hasId || hasSecret) return null;
  return platformCredentials(env);
}

interface CachedToken {
  token: string;
  expiresAtMs: number;
}

const TOKEN_SAFETY_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 60_000;

// Keep the guard's own explanation instead of "could not reach".
function throwIfBlocked(err: unknown): void {
  if (err instanceof OutboundBlockedError)
    throw new DeliverooCallError(err.message);
}

export class DeliverooApiClient {
  // Overridable seams for tests.
  fetchImpl: typeof fetch = outboundFetch('deliveroo');
  now: () => number = () => Date.now();

  private readonly tokens = new Map<string, CachedToken>();
  private readonly inflight = new Map<string, Promise<string>>();

  // The cache key is a hash of the client id AND secret, so a rotated secret
  // never reuses a token minted with the old one.
  private keyOf(c: DeliverooCredentials, env: DeliverooEnv): string {
    return createHash('sha256')
      .update(`${env}\u0000${c.clientId}\u0000${c.clientSecret}`)
      .digest('hex');
  }

  invalidate(c: DeliverooCredentials, env: DeliverooEnv = 'sandbox'): void {
    this.tokens.delete(this.keyOf(c, env));
  }

  // OAuth2 client credentials, cached until shortly before expires_in (300 s,
  // VERIFIED) and refreshed on demand. Concurrent callers share one request.
  async token(
    c: DeliverooCredentials,
    env: DeliverooEnv = 'sandbox',
  ): Promise<string> {
    const key = this.keyOf(c, env);
    const hit = this.tokens.get(key);
    if (hit && hit.expiresAtMs - TOKEN_SAFETY_MS > this.now()) return hit.token;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = this.fetchToken(c, env)
      .then((t) => {
        this.tokens.set(key, t);
        return t.token;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetchToken(
    c: DeliverooCredentials,
    env: DeliverooEnv,
  ): Promise<CachedToken> {
    const url = assertDeliverooUrl(deliverooBases(env).tokenUrl, env);
    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        },
        body: new URLSearchParams({
          client_id: c.clientId,
          client_secret: c.clientSecret,
          grant_type: 'client_credentials',
        }).toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throwIfBlocked(err);
      throw new DeliverooCallError(`Could not reach the Deliveroo ${env}`);
    }
    if (res.status === 400 || res.status === 401) {
      throw new DeliverooCallError('Deliveroo did not accept the credentials');
    }
    if (!res.ok) {
      throw new DeliverooCallError(
        `Deliveroo token request failed (${res.status})`,
      );
    }
    const body = (await res.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (typeof body?.access_token !== 'string' || !body.access_token) {
      throw new DeliverooCallError('Deliveroo sent no access token');
    }
    const ttl =
      typeof body.expires_in === 'number' && body.expires_in > 0
        ? body.expires_in
        : 300;
    return {
      token: body.access_token,
      expiresAtMs: this.now() + ttl * 1000,
    };
  }

  // Step 2 of a catalogue upload: PUT the catalogue JSON to the pre-signed
  // `upload_url` Deliveroo returned (VERIFIED: uploadurl reference, "No Auth",
  // single use, expires after 3600 s, max 200 MB). No Authorization header is
  // ever sent there. The URL comes from Deliveroo's own response, but it is
  // still checked: https, no port, and a host under amazonaws.com (the docs do
  // not name the host: TODO-CONFIRM, see deliveroo-retail.md).
  async uploadPresigned(url: string, body: string): Promise<number> {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new DeliverooCallError('Deliveroo sent an invalid upload URL');
    }
    if (
      u.protocol !== 'https:' ||
      u.port ||
      u.username ||
      u.password ||
      !/(^|\.)amazonaws\.com$/i.test(u.hostname)
    ) {
      throw new DeliverooCallError('Refusing to upload to an unexpected host');
    }
    try {
      const res = await this.fetchImpl(u.toString(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      return res.status;
    } catch (err) {
      throwIfBlocked(err);
      throw new DeliverooCallError('Could not upload the catalogue');
    }
  }

  // One authenticated call. A 401 drops the cached token and retries ONCE with a
  // fresh one (the token may have been revoked or expired early).
  async request(
    creds: DeliverooCredentials,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
    env: DeliverooEnv = 'sandbox',
  ): Promise<DeliverooResponse> {
    const target = assertDeliverooUrl(url, env);
    for (let attempt = 0; ; attempt++) {
      const token = await this.token(creds, env);
      let res: Response;
      try {
        res = await this.fetchImpl(target.toString(), {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            ...(body !== undefined
              ? { 'Content-Type': 'application/json' }
              : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (err) {
        throwIfBlocked(err);
        throw new DeliverooCallError(
          `Could not reach the Deliveroo ${env}`,
          true,
        );
      }
      if (res.status === 401 && attempt === 0) {
        this.invalidate(creds, env);
        continue;
      }
      const ra = Number(res.headers.get('retry-after'));
      return {
        status: res.status,
        json: await res.json().catch(() => null),
        retryAfterSeconds: Number.isFinite(ra) && ra > 0 ? ra : null,
      };
    }
  }
}
