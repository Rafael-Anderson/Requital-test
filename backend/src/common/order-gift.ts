// A gift: the recipient should not learn what it cost, or who sent it.
export interface GiftColumns {
  [key: string]: unknown;
  isGift?: unknown;
  giftHidePrices?: unknown;
  giftHideSender?: unknown;
}

// The three columns from what the shopper ticked. Neither promise means anything
// on an order that is not a gift.
export function giftColumns(dto: {
  isGift?: boolean;
  giftHidePrices?: boolean;
  giftHideSender?: boolean;
}): [number, number, number] {
  const on = (v?: boolean) => (dto.isGift && v ? 1 : 0);
  return [on(true), on(dto.giftHidePrices), on(dto.giftHideSender)];
}

// Whoever opens the door, or collects it, pays.
export const PAID_AT_THE_DOOR = [
  'cash_on_delivery',
  'card_on_delivery',
  'cash_on_pickup',
  'card_on_pickup',
];

// Why a gift for somebody else cannot be paid this way, or null when it can: the
// person receiving it would be asked for the money. Only a shop that has no way to
// be paid beforehand may do that, and then nothing can be kept from them.
export function giftPaymentProblem(gift: {
  isGift: boolean;
  // Somebody other than the buyer is at the door.
  hasReceiver: boolean;
  hidePrices: boolean;
  hideSender: boolean;
  paymentMethod: string | null | undefined;
  canPayBefore: boolean;
}): 'pay_before' | 'price' | 'sender' | null {
  if (!gift.isGift || !gift.hasReceiver) return null;
  if (!PAID_AT_THE_DOOR.includes(gift.paymentMethod ?? '')) return null;
  if (gift.canPayBefore) return 'pay_before';
  if (gift.hidePrices) return 'price';
  return gift.hideSender ? 'sender' : null;
}

// What whoever carries it has to know. null = not a gift.
export function giftNote(o: GiftColumns): string | null {
  if (!Number(o.isGift)) return null;
  const secrets = [
    Number(o.giftHideSender) ? 'who it is from' : null,
    Number(o.giftHidePrices) ? 'what it cost' : null,
  ].filter(Boolean);
  if (secrets.length === 0) return 'This is a gift';
  return `${Number(o.giftHideSender) ? 'Surprise gift' : 'Gift'}. Do not tell them ${secrets.join(' or ')}`;
}
