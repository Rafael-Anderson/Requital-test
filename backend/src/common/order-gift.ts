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

// Paying at the door shows the person at the door the price.
export const PAID_AT_THE_DOOR = ['cash_on_delivery', 'card_on_delivery'];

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
