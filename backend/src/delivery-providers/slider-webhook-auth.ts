import { timingSafeEqual } from 'crypto';

// Fail closed, not open: an unconfigured SLIDER_WEBHOOK_TOKEN used to mean
// "auth is optional, proceed unauthenticated" (see this file's own git
// history) — that let a forged webhook for a guessed order id process for
// real, including the collectCashIfCod cascade in
// SliderWebhookJobHandler.handle, if the env var was ever left unset. An
// unconfigured token now means every request is rejected, never accepted.
//
// Checked here, in the controller, before SliderWebhookController.handleWebhook
// enqueues anything — previously the token was only checked inside the
// queued job handler, so a forged request with no valid token still wrote a
// row into the job table before ever being rejected (see this file's own
// git history / the security audit finding this fixes).
export function verifySliderWebhookToken(
  providedToken: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (!expectedToken || !providedToken) return false;
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  const providedBuf = Buffer.from(providedToken, 'utf8');
  // timingSafeEqual throws on a length mismatch rather than returning false
  // — checked explicitly first so a wrong-length token can't crash the
  // webhook endpoint or be distinguished from a wrong-value one by error
  // shape, matching the same pattern payments/webhook-signature.ts already
  // uses for Tabby/Tamara's HMAC comparison.
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

// Slider's partner dashboard lets the partner CHOOSE the header the webhook
// token is sent in ("Token Header ... Common examples: Authorization,
// X-API-Key, X-Webhook-Token"), and authentication is optional there. This code
// used to read only x-slider-webhook-token, so a token configured under any
// other header name was rejected on every call. These are the header names
// accepted now; the token must still match exactly (constant time). An
// Authorization value may carry a "Bearer " or "Token " prefix.
export const SLIDER_WEBHOOK_TOKEN_HEADERS = [
  'x-slider-webhook-token',
  'x-webhook-token',
  'x-api-key',
  'x-slider-token',
  'authorization',
] as const;

export type SliderWebhookAuthResult =
  | { ok: true; header: string }
  | {
      ok: false;
      reason: 'token_not_configured' | 'missing_token' | 'wrong_token';
    };

export function checkSliderWebhookAuth(
  headers: Record<string, string | string[] | undefined>,
  expectedToken: string | undefined,
): SliderWebhookAuthResult {
  const candidates: { header: string; value: string }[] = [];
  for (const header of SLIDER_WEBHOOK_TOKEN_HEADERS) {
    const raw = headers[header];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string' || !value.trim()) continue;
    candidates.push({ header, value: value.trim() });
    if (header === 'authorization') {
      const m = /^(?:bearer|token)\s+(.+)$/i.exec(value.trim());
      if (m) candidates.push({ header, value: m[1].trim() });
    }
  }
  if (!expectedToken) return { ok: false, reason: 'token_not_configured' };
  if (candidates.length === 0) return { ok: false, reason: 'missing_token' };
  // Every candidate is compared (no early exit on the first header), so the
  // time taken does not say which header was checked.
  let matched: string | null = null;
  for (const c of candidates) {
    if (verifySliderWebhookToken(c.value, expectedToken) && !matched) {
      matched = c.header;
    }
  }
  return matched
    ? { ok: true, header: matched }
    : { ok: false, reason: 'wrong_token' };
}
