import {
  UdoraApiError,
  UdoraPausedError,
  UdoraThrottledError,
  UdoraUnauthorizedError,
} from './udora-api.client';

// What a poll of one linked Udora shop ended with, stored on udorashoplink
// (lastOutcome, lastHttpStatus, lastCallPath, lastErrorDetail) and shown on the
// card instead of a generic "Could not reach Udora". Never contains a token or
// customer data: Udora's own error text, a network error class, or our error's
// name and message (which never carry either).
export type UdoraPollOutcome =
  | 'ok'
  | 'ok_not_found'
  | 'http_error'
  | 'network_error'
  | 'timeout'
  | 'throttled'
  | 'token_refused'
  | 'internal_error';

export interface UdoraPollDiagnosis {
  outcome: UdoraPollOutcome;
  // Did the request get an HTTP answer from Udora at all?
  reachedUdora: boolean;
  httpStatus: number | null;
  callPath: string | null;
  detail: string | null;
  // The card's one line (lastError).
  message: string;
}

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function clip(text: string, max = 300): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function utcClock(at: Date): string {
  return `${at.toISOString().slice(11, 16)} UTC`;
}

// Node's fetch wraps a network failure as TypeError("fetch failed") with the
// real reason on `cause` (a system error code, or an undici error code).
function networkCode(e: unknown): string | null {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && cur && typeof cur === 'object'; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{3,48}$/.test(code)) {
      if (NETWORK_CODES.has(code) || code.startsWith('UND_ERR_')) return code;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

export function diagnoseUdoraError(
  e: unknown,
  now: Date = new Date(),
): UdoraPollDiagnosis {
  if (e instanceof UdoraThrottledError) {
    const at = new Date(now.getTime() + Math.max(e.retryAfterMs, 60_000));
    return {
      outcome: 'throttled',
      reachedUdora: true,
      httpStatus: null,
      callPath: null,
      detail: `retry after ${Math.round(e.retryAfterMs / 1000)}s`,
      message: `Udora rate limit, retrying at ${utcClock(at)}`,
    };
  }
  if (e instanceof UdoraUnauthorizedError || e instanceof UdoraPausedError) {
    return {
      outcome: 'token_refused',
      reachedUdora: e instanceof UdoraUnauthorizedError,
      httpStatus: e instanceof UdoraUnauthorizedError ? e.status : null,
      callPath: null,
      detail: null,
      message: 'Udora refused the saved API token',
    };
  }
  if (e instanceof UdoraApiError) {
    const text = e.udoraMessage ? clip(e.udoraMessage, 200) : null;
    return {
      outcome: 'http_error',
      reachedUdora: true,
      httpStatus: e.status,
      callPath: e.path || null,
      detail: text,
      message: `Udora refused the request (${e.status}${e.path ? `, ${e.path}` : ''})${text ? `: ${text}` : ''}`,
    };
  }
  const name = e instanceof Error ? e.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') {
    return {
      outcome: 'timeout',
      reachedUdora: false,
      httpStatus: null,
      callPath: null,
      detail: 'no answer within 15 seconds',
      message: 'Udora did not answer within 15 seconds',
    };
  }
  const code = networkCode(e);
  if (code) {
    return {
      outcome: 'network_error',
      reachedUdora: false,
      httpStatus: null,
      callPath: null,
      detail: code,
      message: `Network error reaching Udora: ${code}`,
    };
  }
  // Ours: a bug or a database error while handling Udora's answer. The class
  // and message say where; neither ever holds a token.
  const detail = clip(
    e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    200,
  );
  return {
    outcome: 'internal_error',
    reachedUdora: false,
    httpStatus: null,
    callPath: null,
    detail,
    message: `Requital could not process Udora's answer (${clip(e instanceof Error ? e.name : 'Error', 40)})`,
  };
}
