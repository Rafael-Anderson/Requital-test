// A failed call to Meta's Graph API, turned into something a merchant can act
// on. Meta answers { error: { message, type, code, error_subcode, fbtrace_id } }.
// What reaches the merchant: a friendly sentence for the common cases plus,
// under "details", Meta's own message and the fbtrace_id. Never the token (Meta
// does not echo it, and nothing here reads the request).

export interface MetaErrorDetails {
  metaMessage: string | null;
  fbtraceId: string | null;
  code: number | null;
  subcode: number | null;
  status: number;
}

export interface FriendlyMetaError {
  // A stable reason for the client to branch on.
  reason:
    | 'invalid_token'
    | 'phone_number_id_not_found'
    | 'missing_permission'
    | 'api_access_blocked'
    | 'template_not_found'
    | 'template_parameters'
    | 'template_paused'
    | 'not_on_whatsapp'
    | 'recipient_not_allowed'
    | 'rate_limited'
    | 'unknown';
  message: string;
  details: MetaErrorDetails;
}

interface MetaErrorBody {
  error?: {
    message?: unknown;
    code?: unknown;
    error_subcode?: unknown;
    fbtrace_id?: unknown;
  };
}

const MAX_META_MESSAGE = 300;

export function parseMetaError(
  status: number,
  rawBody: string,
): MetaErrorDetails {
  let body: MetaErrorBody | null = null;
  try {
    body = JSON.parse(rawBody) as MetaErrorBody;
  } catch {
    body = null;
  }
  const e = body?.error;
  const num = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const message = str(e?.message);
  return {
    metaMessage: message ? message.slice(0, MAX_META_MESSAGE) : null,
    fbtraceId: str(e?.fbtrace_id),
    code: num(e?.code),
    subcode: num(e?.error_subcode),
    status,
  };
}

// The exact steps for a token that cannot send (shown by the admin's permission
// guide; kept here so the message and the guide never disagree).
export const PERMISSION_STEPS =
  'In Meta Business Settings > Users > System users, select the system user, Assign assets > WhatsApp accounts > your account with Full control. Then Generate new token for your app with the whatsapp_business_messaging and whatsapp_business_management permissions and expiry Never. Paste it here (Replace token) and press Test connection.';

export function friendlyMetaError(
  details: MetaErrorDetails,
): FriendlyMetaError {
  const { code, subcode, status } = details;
  const metaText = (details.metaMessage ?? '').toLowerCase();
  if (code === 190 || status === 401) {
    return {
      reason: 'invalid_token',
      message:
        'Meta rejected the access token: it is invalid or has expired. Create a new permanent token in Meta Business Manager and paste it again.',
      details,
    };
  }
  if (code === 100 && subcode === 33) {
    return {
      reason: 'phone_number_id_not_found',
      message:
        'Meta could not find this Phone Number ID, or this token cannot see it. Copy the Phone Number ID (digits only) from WhatsApp Manager > API Setup.',
      details,
    };
  }
  // Template errors (Cloud API error codes 132000-132016).
  if (code === 132001) {
    return {
      reason: 'template_not_found',
      message:
        'WhatsApp has no APPROVED template with this name in this language. Check the template name and language code match WhatsApp Manager exactly, and that the template is approved.',
      details,
    };
  }
  if (
    code === 132000 ||
    code === 132012 ||
    code === 132018 ||
    code === 131008
  ) {
    return {
      reason: 'template_parameters',
      message:
        'The template in WhatsApp Manager does not match the expected format: the body needs exactly 3 variables and a URL button with a dynamic suffix. See Template setup.',
      details,
    };
  }
  if (code === 132015 || code === 132016 || code === 132007) {
    return {
      reason: 'template_paused',
      message:
        'This template is paused, disabled or was rejected for policy reasons. Check its status in WhatsApp Manager > Message templates.',
      details,
    };
  }
  if (code === 131026) {
    return {
      reason: 'not_on_whatsapp',
      message:
        'The message could not be delivered: the customer number is not on WhatsApp, or has not accepted the latest WhatsApp terms.',
      details,
    };
  }
  if (code === 131030) {
    return {
      reason: 'recipient_not_allowed',
      message:
        'This number is not in the allowed list of your test WhatsApp number. Add it in the Meta app dashboard, or use your live business number.',
      details,
    };
  }
  if (
    code === 4 ||
    code === 80007 ||
    code === 130429 ||
    code === 131048 ||
    code === 131056
  ) {
    return {
      reason: 'rate_limited',
      message:
        'Meta is limiting how fast this number can send. It is retried shortly.',
      details,
    };
  }
  if (metaText.includes('api access blocked') || code === 131031) {
    return {
      reason: 'api_access_blocked',
      message: `Meta blocked API access for this number or app. ${PERMISSION_STEPS} If it is still blocked, check that the phone number and the app belong to the same business, and check WhatsApp Manager > Account quality for a restriction.`,
      details,
    };
  }
  if (
    code === 10 ||
    code === 200 ||
    (code !== null && code >= 200 && code <= 299) ||
    status === 403
  ) {
    return {
      reason: 'missing_permission',
      message: `The access token does not have permission for this phone number. ${PERMISSION_STEPS}`,
      details,
    };
  }
  return {
    reason: 'unknown',
    message: 'Meta could not complete the request. See the details below.',
    details,
  };
}

// A failure worth retrying later (Meta busy or rate limiting), not a
// configuration problem the merchant has to fix.
export function isRetryableMetaError(f: FriendlyMetaError): boolean {
  return (
    f.reason === 'rate_limited' ||
    f.details.status >= 500 ||
    f.details.code === 131016 ||
    f.details.code === 2
  );
}

// Thrown by MetaWhatsAppProvider for a non-2xx Graph API answer. `message` is
// the friendly sentence (safe to log and show); `friendly` carries the rest.
export class MetaGraphError extends Error {
  constructor(readonly friendly: FriendlyMetaError) {
    super(friendly.message);
    this.name = 'MetaGraphError';
  }
}
