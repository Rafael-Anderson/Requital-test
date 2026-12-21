import {
  DeliverooApiClient,
  DeliverooCallError,
  deliverooBases,
  type DeliverooResponse,
  errorCodeOf,
  suiteRefusalMessage,
} from './deliveroo-api.client';
import type {
  DeliverooCredentials,
  DeliverooEnv,
} from './deliveroo-environment';

// Deliveroo "Get Site Brand ID" (VERIFIED, read 2026-12-21:
// https://api-docs.deliveroo.com/reference/get_v2-site-brand-id):
//   GET {api host}/site/v1/restaurant_locations/{site_id}
//   200 {"id": "<site id>", "brand_id": ["<brand id>"]}  ("It always contains one element.")
//   400 bad_request, 401 unauthorized, 404 not_found, 500 internal_server_error
// OAuth2 client credentials (the same token as every other Deliveroo call), no
// documented scope. The site id is the Developer Portal's site / location id.
export const SITE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/;

export function siteBrandUrl(env: DeliverooEnv, siteId: string): string {
  return `${deliverooBases(env).apiBase}/site/v1/restaurant_locations/${encodeURIComponent(siteId)}`;
}

export type SiteBrandResult =
  | { ok: true; brandId: string; status: number }
  | {
      ok: false;
      reason:
        | 'invalid_site'
        | 'not_found'
        | 'auth'
        | 'forbidden'
        | 'rate_limited'
        | 'unexpected'
        | 'error'
        | 'network';
      status: number | null;
      code: string | null;
      retryAfterSeconds?: number | null;
    };

// The first brand id in the answer, only if it looks like an id (it is shown to
// the merchant and stored on the connection).
export function brandIdOf(json: unknown): string | null {
  const raw = (json as { brand_id?: unknown } | null)?.brand_id;
  const first: unknown = Array.isArray(raw) ? (raw as unknown[])[0] : raw;
  return typeof first === 'string' && SITE_ID_RE.test(first) ? first : null;
}

export async function lookupSiteBrand(
  api: DeliverooApiClient,
  env: DeliverooEnv,
  creds: DeliverooCredentials,
  siteId: string,
): Promise<SiteBrandResult> {
  if (!SITE_ID_RE.test(siteId))
    return { ok: false, reason: 'invalid_site', status: null, code: null };
  let res: DeliverooResponse;
  try {
    res = await api.request(
      creds,
      'GET',
      siteBrandUrl(env, siteId),
      undefined,
      env,
    );
  } catch (e) {
    const msg = e instanceof DeliverooCallError ? e.message : '';
    return {
      ok: false,
      reason: /credentials/.test(msg) ? 'auth' : 'network',
      status: null,
      code: null,
    };
  }
  const code = errorCodeOf(res.json);
  if (res.status === 200) {
    const brandId = brandIdOf(res.json);
    return brandId
      ? { ok: true, brandId, status: 200 }
      : { ok: false, reason: 'unexpected', status: 200, code };
  }
  if (res.status === 404 || res.status === 400)
    return { ok: false, reason: 'not_found', status: res.status, code };
  if (res.status === 401)
    return { ok: false, reason: 'auth', status: res.status, code };
  // 403 with a token that was just issued: the Site API is not in the suite.
  if (res.status === 403)
    return { ok: false, reason: 'forbidden', status: 403, code };
  if (res.status === 429)
    return {
      ok: false,
      reason: 'rate_limited',
      status: 429,
      code,
      retryAfterSeconds: res.retryAfterSeconds,
    };
  return { ok: false, reason: 'error', status: res.status, code };
}

// One line for the deploy report: never a credential, token or body. The brand
// id itself is not secret (it is shown in the admin and on Deliveroo URLs).
export function siteBrandReportLine(
  env: DeliverooEnv,
  siteId: string,
  r: SiteBrandResult | null,
): string {
  const prefix = `deliveroo ${env} brand lookup site ${SITE_ID_RE.test(siteId) ? siteId : '?'}:`;
  if (!r) return `${prefix} NOT CONFIGURED`;
  if (r.ok) return `${prefix} FOUND brand ${r.brandId} (HTTP ${r.status})`;
  const detail = [r.status !== null ? `HTTP ${r.status}` : r.reason, r.code]
    .filter(Boolean)
    .join(', ');
  return r.reason === 'not_found'
    ? `${prefix} NOT FOUND (${detail})`
    : `${prefix} FAIL (${detail})`;
}

export type RetailConnectionCheck =
  | { ok: true; brandId: string; status: number }
  | { ok: false; message: string; status: number | null; code: string | null };

// The "Turn on" connection test for a Retail Platform Suite location: a token
// plus Get Site Brand ID for the location's site (read-only, VERIFIED part of
// the Site API the Retail credentials can call), and, when a brand id is saved,
// that Deliveroo names the same brand. It never calls the Partner Platform
// Order API (its restaurant order list answers 403 to Retail credentials).
export async function retailConnectionCheck(
  api: DeliverooApiClient,
  env: DeliverooEnv,
  creds: DeliverooCredentials,
  siteId: string,
  expectedBrandId: string | null,
): Promise<RetailConnectionCheck> {
  const r = await lookupSiteBrand(api, env, creds, siteId);
  if (r.ok) {
    if (expectedBrandId && expectedBrandId !== r.brandId)
      return {
        ok: false,
        status: r.status,
        code: null,
        message: `Deliveroo says site ${siteId} belongs to brand ${r.brandId}, not the brand id saved for this location`,
      };
    return r;
  }
  const status = r.status;
  const code = r.code;
  switch (r.reason) {
    case 'invalid_site':
      return {
        ok: false,
        status,
        code,
        message: 'Invalid Deliveroo location id',
      };
    case 'not_found':
      return {
        ok: false,
        status,
        code,
        message: `Deliveroo could not find site ${siteId}`,
      };
    case 'auth':
      return {
        ok: false,
        status,
        code,
        message: 'Deliveroo did not accept the credentials',
      };
    case 'forbidden':
      return { ok: false, status, code, message: suiteRefusalMessage(code) };
    case 'rate_limited':
      return {
        ok: false,
        status,
        code,
        message: 'Deliveroo is busy, try again in a minute',
      };
    case 'network':
      return {
        ok: false,
        status,
        code,
        message: `Could not reach the Deliveroo ${env}`,
      };
    default:
      return {
        ok: false,
        status,
        code,
        message: `Deliveroo answered ${status ?? 'unexpectedly'}${code ? ` (${code})` : ''}`,
      };
  }
}

// One line for the deploy report: OK or FAIL with the HTTP status (and
// Deliveroo's short code). Never a credential, token or body.
export function connectionTestReportLine(
  env: DeliverooEnv,
  siteId: string,
  r: RetailConnectionCheck | null,
): string {
  const prefix = `deliveroo ${env} connection test site ${SITE_ID_RE.test(siteId) ? siteId : '?'}:`;
  if (!r) return `${prefix} NOT CONFIGURED`;
  if (r.ok) return `${prefix} OK (HTTP ${r.status})`;
  const detail = [
    r.status !== null ? `HTTP ${r.status}` : 'no response',
    r.code,
  ]
    .filter(Boolean)
    .join(', ');
  return `${prefix} FAIL (${detail})`;
}
