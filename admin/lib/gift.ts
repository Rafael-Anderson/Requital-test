export interface GiftOrder {
  isGift?: boolean | number;
  giftHidePrices?: boolean | number;
  giftHideSender?: boolean | number;
}

// What the shop has to keep in mind, or null for an order that is not a gift.
// Same words as giftNote in backend/src/common/order-gift.ts.
export function giftNote(o: GiftOrder): string | null {
  if (!o.isGift) return null;
  const secrets = [o.giftHideSender && "who it is from", o.giftHidePrices && "what it cost"].filter(Boolean);
  if (secrets.length === 0) return "This is a gift";
  return `${o.giftHideSender ? "Surprise gift" : "Gift"}. Do not tell them ${secrets.join(" or ")}`;
}
