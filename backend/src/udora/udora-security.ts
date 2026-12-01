import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { sanitizeCredentialValue } from '../common/credential-sanitize';

// The merchant pastes two things from the Udora seller account:
//   - the API token (Profile > API integration > Create token), sent as
//     `Authorization: Bearer <token>` on every call. Required.
//   - the webhook signing secret. Optional: Udora signs a delivery with
//     `X-Webhook-Signature: sha256=<hex HMAC-SHA256 of the raw body>` only when
//     one was provided. When we hold one, an unsigned delivery is refused.
// Both are cleaned of invisible characters (credential-sanitize) and checked for
// shape on save: no URL, no whitespace, a sane length. Nothing else is assumed
// about their format (the docs call the token a JWT but do not promise it).

export interface UdoraCredentialErrors {
  apiToken?: string;
  webhookSecret?: string;
}

function shapeError(
  value: string,
  label: string,
  min: number,
  max: number,
): string | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^www\./i.test(value)) {
    return `${label} looks like a web address. Paste the ${label.toLowerCase()} itself.`;
  }
  if (/\s/.test(value))
    return `${label} must not contain spaces or line breaks.`;
  if (value.length < min) return `${label} is too short.`;
  if (value.length > max) return `${label} is too long.`;
  if (!/^[\x21-\x7e]+$/.test(value))
    return `${label} contains characters that are not allowed.`;
  return null;
}

export function validateUdoraCredentials(input: {
  apiToken: string;
  webhookSecret?: string | null;
}): {
  apiToken: string;
  webhookSecret: string | null;
  errors: UdoraCredentialErrors;
} {
  const apiToken = sanitizeCredentialValue(input.apiToken ?? '');
  const secretRaw =
    input.webhookSecret == null
      ? ''
      : sanitizeCredentialValue(input.webhookSecret);
  const errors: UdoraCredentialErrors = {};
  const tokenErr = shapeError(apiToken, 'API token', 16, 4096);
  if (tokenErr) errors.apiToken = tokenErr;
  if (secretRaw) {
    const secretErr = shapeError(secretRaw, 'Webhook secret', 8, 500);
    if (secretErr) errors.webhookSecret = secretErr;
  }
  return { apiToken, webhookSecret: secretRaw || null, errors };
}

// Constant time. `header` is the raw X-Webhook-Signature value. Udora documents
// the header as "sha256=" + the HMAC-SHA256 of the raw body with the secret, but
// not the digest's encoding: hex (64 characters) and base64 (44 characters) of
// the SAME 32-byte digest are both accepted. Anything else is refused. The
// prefix is required (case-insensitive).
export function verifyUdoraSignature(
  rawBody: Buffer,
  header: string | string[] | undefined,
  secret: string,
): boolean {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string') return false;
  const m = /^sha256=(.+)$/i.exec(value.trim());
  if (!m) return false;
  const enc = m[1];
  let given: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(enc)) {
    given = Buffer.from(enc.toLowerCase(), 'hex');
  } else if (/^[A-Za-z0-9+/]{43}=$/.test(enc)) {
    given = Buffer.from(enc, 'base64');
  } else {
    return false;
  }
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// For the Preview: a phone is shown only as present / absent and its last three
// digits ("•••• 567"), never in full.
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 3) return '••••';
  return `•••• ${digits.slice(-3)}`;
}

// The per-shop webhook URL token: 32 random bytes, base64url (43 chars). Only
// its SHA-256 is used for routing; an encrypted copy lets the merchant copy the
// URL again.
export function newWebhookToken(): string {
  return randomBytes(32).toString('base64url');
}

export function webhookTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const WEBHOOK_TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const UDORA_REFUSE_REASONS: Record<number, string> = {
  1: 'Product is out of stock',
  2: 'Delivery cannot be completed on time',
  3: 'Incorrect city',
  4: 'Customer refusal',
  5: 'CRM order refusal',
  6: 'Other reason',
};
