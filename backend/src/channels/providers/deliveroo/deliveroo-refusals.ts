import { errorCodeOf, suiteRefusalMessage } from './deliveroo-api.client';

// Deliveroo's refusals in plain words (no I/O). Codes are VERIFIED from the
// picking-v1 / picking-v2 references. The status and code stay at the end so
// support can look them up; nothing else of the response is shown.
const BY_CODE: Record<string, string> = {
  item_not_in_order: 'That item is no longer part of the order',
  invalid_final_quantity:
    'The new quantity must be lower than the ordered quantity',
  not_found: 'Deliveroo cannot find this order',
  order_not_found: 'Deliveroo cannot find this order',
  item_not_found: 'Deliveroo cannot find that item on this order',
  item_prep_state_not_found: 'Nobody has marked this item as picked yet',
  archived_item:
    'That item was already changed, replaced or removed, so it cannot be updated',
  order_not_pickable:
    'The order is already accepted, rejected or cancelled at Deliveroo',
  order_terminal_status:
    'The order is already accepted, rejected or cancelled at Deliveroo',
  rider_already_assigned:
    'A rider is already on the way, so Deliveroo gives no more time',
  nmt_not_enabled:
    'Deliveroo has not turned on asking for more time at this location',
  not_orca_order:
    'More time is only possible for orders where the rider comes while you pick',
  nmt_already_requested: 'More time was already asked for on this order',
  invalid_delay: 'Deliveroo did not accept that number of minutes',
  downstream_client_error:
    'The order has already moved on at Deliveroo, so this step no longer applies',
};

// Refusals whose code is only `bad_request`: Deliveroo says why in the message
// (sandbox, 2026-12-23). Matched, never shown as sent.
const BY_MESSAGE: [RegExp, string][] = [
  [/no needle/i, 'Type a word to search for, for example the kind of product'],
  [
    /substitutions? (are|is) not allowed/i,
    'Deliveroo allows no replacement for this item. An item can be changed only once',
  ],
];

function byMessage(json: unknown): string | undefined {
  const m = (json as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof m === 'string'
    ? BY_MESSAGE.find(([re]) => re.test(m))?.[1]
    : undefined;
}

function byStatus(status: number): string {
  if (status === 400 || status === 422)
    return 'Deliveroo said the request is not valid for this order';
  if (status === 401) return "Deliveroo did not accept Requital's sign-in";
  if (status === 404) return 'Deliveroo cannot find this order';
  if (status === 409) return 'The order has already moved on at Deliveroo';
  if (status === 429)
    return 'Deliveroo is getting too many requests. Wait a few seconds and try again';
  if (status >= 500)
    return 'Deliveroo has a problem on its side. Try again in a minute';
  return 'Deliveroo gave an unexpected answer';
}

export function refusalMessage(status: number, json: unknown): string {
  const code = errorCodeOf(json);
  if (status === 403) return suiteRefusalMessage(code);
  // An amendment refusal names the item's problem one level down.
  const nested = (json as { error?: { errors?: unknown } } | null)?.error
    ?.errors;
  const first: unknown = Array.isArray(nested) ? nested[0] : null;
  const itemCode = errorCodeOf({ error: first });
  const text =
    BY_CODE[itemCode?.toLowerCase() ?? ''] ??
    BY_CODE[code?.toLowerCase() ?? ''] ??
    byMessage(json) ??
    byStatus(status);
  const ref = itemCode ?? code;
  return `${text} (${status}${ref ? `, ${ref}` : ''})`;
}
