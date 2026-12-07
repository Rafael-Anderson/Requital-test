// Why a scan was read by the basic scanner instead of the AI reader, and the
// line the review screen shows for it. Fixed reasons only: no error text from
// the provider ever reaches the merchant.

export type AiSkipReason =
  | 'disabled'
  | 'not_configured'
  | 'too_many_pages'
  | 'limit_reached'
  | 'invalid_output'
  | 'refused'
  | 'timeout'
  | 'rate_limited'
  | 'api_error'
  | 'auth_error'
  | 'network_error';

export function aiSkipMessage(
  reason: AiSkipReason,
  detail: { used?: number; limit?: number; pages?: number } = {},
): string {
  switch (reason) {
    case 'disabled':
      return 'AI scanning is turned off in Scan settings.';
    case 'not_configured':
      return 'AI scanning is not set up yet.';
    case 'too_many_pages':
      return `This PDF has ${detail.pages} pages. AI scanning reads up to ${detail.limit}.`;
    case 'limit_reached':
      return detail.limit !== undefined
        ? `Monthly AI scan limit reached (${detail.used ?? detail.limit} of ${detail.limit}).`
        : 'Monthly AI scan limit reached.';
    case 'invalid_output':
      return 'The AI reader gave an answer that did not pass our checks, so it was not used.';
    case 'refused':
      return 'The AI reader declined this document.';
    case 'timeout':
      return 'The AI reader took too long to answer.';
    case 'rate_limited':
      return 'The AI reader is busy right now. Try again in a minute.';
    case 'auth_error':
    case 'api_error':
    case 'network_error':
      return 'The AI reader could not be reached.';
  }
}
