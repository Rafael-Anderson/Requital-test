import type { AutoDiscount, LastGiftOrder, PaymentMethod } from "./types";
import type { CartItem } from "./cart";
import { computeAutoDiscountedPrice } from "./auto-discounts";

// Whoever opens the door, or collects it, pays. Mirrors PAID_AT_THE_DOOR in
// backend/src/common/order-gift.ts.
const PAID_AT_THE_DOOR: PaymentMethod[] = ["cash_on_delivery", "card_on_delivery", "cash_on_pickup", "card_on_pickup"];

export function methodsPaidBefore(methods: PaymentMethod[]): PaymentMethod[] {
  return methods.filter((m) => !PAID_AT_THE_DOOR.includes(m));
}

// The person this visit is shopping for, from the recipients page to checkout.
// Only their id: names and addresses stay on the server.
const key = (shopSlug: string) => `requital_gift_for:${shopSlug}`;

export function rememberGiftFor(shopSlug: string, recipientId: number): void {
  try {
    sessionStorage.setItem(key(shopSlug), String(recipientId));
  } catch {
    // Blocked storage: they pick the person again at checkout.
  }
}

export function readGiftFor(shopSlug: string): number | null {
  try {
    const id = Number(sessionStorage.getItem(key(shopSlug)));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function forgetGiftFor(shopSlug: string): void {
  try {
    sessionStorage.removeItem(key(shopSlug));
  } catch {
    // nothing was stored
  }
}

// Last time's order as cart lines at today's prices. What cannot be bought as it
// was (gone, sold out, its option gone, a gift card with an amount to choose) is
// left out and counted.
export function orderAgainLines(
  last: LastGiftOrder,
  autoDiscounts: AutoDiscount[],
): { lines: { item: Omit<CartItem, "quantity">; quantity: number }[]; missing: number } {
  const lines: { item: Omit<CartItem, "quantity">; quantity: number }[] = [];
  let missing = 0;
  for (const i of last.items) {
    const p = last.products.find((x) => x.id === i.productId);
    const variant = i.variantId === null ? null : p?.variants.find((v) => v.id === i.variantId);
    const stock = variant ? variant.stockQuantity : (p?.stockQuantity ?? null);
    if (!p || p.isGiftCard || variant === undefined || (p.hasVariants && !variant) || (stock !== null && stock <= 0)) {
      missing += 1;
      continue;
    }
    const price = String(variant?.price ?? p.price);
    lines.push({
      quantity: i.quantity,
      item: {
        productId: p.id,
        variantId: variant?.id,
        variantLabel: variant?.label ?? undefined,
        name: p.name,
        price: computeAutoDiscountedPrice({ id: p.id, price, collections: p.collections }, autoDiscounts)?.discountedPrice ?? Number(price),
        thumbnail: variant?.imageUrl ?? p.thumbnail,
        maxStock: stock,
        taxRate: p.taxRate,
      },
    });
  }
  return { lines, missing };
}
