import type { Bill } from '../draft-orders/draft-pricing.service';
import type { DraftOrderFieldsDto } from '../draft-orders/dto/draft-order-fields.dto';
import { roundMoney } from '../common/currency-minor-units';

// What a quote says. Staff work on it as one document; sending it freezes a copy, and the
// customer only ever sees a frozen copy.

export interface QuoteLine {
  // Short and stable: the customer chooses extras by it.
  id: string;
  kind: 'item' | 'section' | 'note';
  // The words of a section or a note, or an extra line under an item.
  text: string | null;
  productId: number | null;
  variantId: number | null;
  // A typed item, or the product's name when it was last priced.
  name: string | null;
  variantLabel: string | null;
  photo: string | null;
  quantity: number;
  // For one piece before the line's own discount.
  price: number;
  // Follows the price list and the shop's price until the quote is sent.
  autoPrice: boolean;
  discountPercent: number;
  // The customer decides.
  optional: boolean;
  taxable: boolean;
}

export interface QuoteContent {
  v: 1;
  intro: string | null;
  terms: string | null;
  lines: QuoteLine[];
  // Off: the customer sees only the price after discount.
  showDiscounts: boolean;
  discount: { type: 'percent' | 'fixed'; value: number } | null;
  deposit: { type: 'percent' | 'amount'; value: number } | null;
  photos: string[];
  orderType: 'delivery' | 'pickup';
  address: string | null;
  regionId: number | null;
  area: string | null;
  deliveryDate: string | null;
  deliveryTimeSlot: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
  note: string | null;
  poNumber: string | null;
  // NULL: worked out from the delivery zones.
  deliveryFee: number | null;
}

export interface QuoteParties {
  company: {
    name: string;
    legalName: string | null;
    trn: string | null;
    address: string | null;
  };
  person: { name: string; email: string | null; phone: string | null } | null;
}

// A version as it was sent.
export interface SentQuote {
  v: 1;
  number: string;
  title: string | null;
  validUntil: string;
  content: QuoteContent;
  // Without any extras.
  bill: Bill;
  parties: QuoteParties;
  language: 'en' | 'ar';
}

export const unitPrice = (
  l: Pick<QuoteLine, 'price' | 'discountPercent'>,
  currency: string,
) => roundMoney((l.price * (100 - l.discountPercent)) / 100, currency);

export const itemsOf = (content: QuoteContent, extras: string[] = []) =>
  content.lines.filter(
    (l) => l.kind === 'item' && (!l.optional || extras.includes(l.id)),
  );

// The same document as the fields of a custom order: every price typed in, so what was
// quoted is what is charged. `fee` is the delivery fee that was agreed.
export function draftFields(
  // Why the prices are what they are: "Quote Q-0001".
  reason: string,
  content: QuoteContent,
  extras: string[],
  currency: string,
  buyer: { name: string; phone: string; email: string | null },
  outletId: number,
  fee: number | null = content.deliveryFee,
): DraftOrderFieldsDto {
  const pickup = content.orderType === 'pickup';
  return {
    outletId,
    customerName: buyer.name,
    customerPhone: buyer.phone,
    customerEmail: buyer.email ?? '',
    customerAddress: pickup ? '' : (content.address ?? ''),
    regionId: content.regionId,
    area: content.area ?? '',
    orderType: content.orderType,
    deliveryDate: content.deliveryDate,
    deliveryTimeSlot: content.deliveryTimeSlot ?? '',
    receiverName: content.receiverName,
    receiverPhone: content.receiverPhone,
    customerNote: content.note ?? '',
    deliveryFeeOverride: pickup ? null : fee,
    deliveryFeeOverrideReason: reason,
    orderDiscountType: content.discount?.type ?? null,
    orderDiscountValue: content.discount?.value,
    orderDiscountReason: reason,
    items: itemsOf(content, extras).map((l) =>
      l.productId
        ? {
            productId: l.productId,
            variantId: l.variantId ?? undefined,
            quantity: l.quantity,
            price: unitPrice(l, currency),
            priceReason: reason,
          }
        : {
            customName: l.name ?? 'Item',
            quantity: l.quantity,
            price: unitPrice(l, currency),
            taxable: l.taxable,
          },
    ),
  } as DraftOrderFieldsDto;
}

// What is asked before the work starts.
export function depositAmount(
  deposit: QuoteContent['deposit'],
  total: number,
  currency: string,
): number {
  if (!deposit) return 0;
  return deposit.type === 'percent'
    ? roundMoney((total * deposit.value) / 100, currency)
    : Math.min(total, roundMoney(deposit.value, currency));
}

// A drawn signature is a list of strokes, each a list of x, y between 0 and 1000. Anything
// else is not one.
export type Strokes = [number, number][][];

export function cleanStrokes(value: unknown): Strokes | null {
  if (!Array.isArray(value) || !value.length || value.length > 200) return null;
  let points = 0;
  const out: Strokes = [];
  for (const stroke of value) {
    if (!Array.isArray(stroke) || !stroke.length) return null;
    const line: [number, number][] = [];
    for (const p of stroke) {
      if (!Array.isArray(p) || p.length !== 2) return null;
      const [x, y] = p.map(Number);
      if (![x, y].every((n) => n >= 0 && n <= 1000)) return null;
      line.push([Math.round(x), Math.round(y)]);
    }
    points += line.length;
    if (points > 4000) return null;
    out.push(line);
  }
  // A single dot is not a signature.
  return points >= 5 ? out : null;
}

export const TEMPLATE_CONTENT: QuoteContent = {
  v: 1,
  intro: null,
  terms: null,
  lines: [],
  showDiscounts: true,
  discount: null,
  deposit: null,
  photos: [],
  orderType: 'delivery',
  address: null,
  regionId: null,
  area: null,
  deliveryDate: null,
  deliveryTimeSlot: null,
  receiverName: null,
  receiverPhone: null,
  note: null,
  poNumber: null,
  deliveryFee: null,
};
