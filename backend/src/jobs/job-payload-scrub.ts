// The text of a message is kept only while it is still needed to send it.
//   - Sent or dismissed: the text of every email and WhatsApp message goes.
//   - Failed for good: it goes at once when the job was enqueued with
//     `sensitive: true` (a sign-in link, a one-time code). Any other message keeps
//     its text in the table so "Retry" still works.
// GET /jobs/failed never returns the text at all (publicPayload below).
export const SCRUBBED = '[scrubbed]';
const SENSITIVE_TEXT_KEYS = ['body', 'bodyText', 'html'];

export function isSensitivePayload(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { sensitive?: unknown }).sensitive === true
  );
}

export function isScrubbedPayload(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { scrubbed?: unknown }).scrubbed === true
  );
}

// An email or a WhatsApp message: something with a recipient and a text.
function isMessage(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'to' in payload &&
    ('bodyText' in payload || 'body' in payload)
  );
}

// What the failed-jobs list may show: who a message was for and its subject.
export function publicPayload(payload: unknown): Record<string, unknown> {
  if (!isMessage(payload)) return {};
  const { to, subject } = payload as { to: unknown; subject?: unknown };
  return { to, ...(subject !== undefined ? { subject } : {}) };
}

// Returns the payload unchanged unless it is sensitive.
export function scrubSensitivePayload<T>(payload: T): T {
  return isSensitivePayload(payload) ? scrub(payload) : payload;
}

// Returns the payload unchanged unless it is a message (or sensitive).
export function scrubMessagePayload<T>(payload: T): T {
  return isSensitivePayload(payload) || isMessage(payload)
    ? scrub(payload)
    : payload;
}

function scrub<T>(payload: T): T {
  const out: Record<string, unknown> = {
    ...(payload as Record<string, unknown>),
    scrubbed: true,
  };
  for (const k of SENSITIVE_TEXT_KEYS) if (k in out) out[k] = SCRUBBED;
  return out as T;
}
