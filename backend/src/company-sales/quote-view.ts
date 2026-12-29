import type { RowDataPacket } from 'mysql2/promise';
import { roundMoney } from '../common/currency-minor-units';
import type { ShopperLanguage } from '../common/request-language';
import type { DatabaseService } from '../database/database.service';
import type { Bill } from '../draft-orders/draft-pricing.service';
import { ArabicContentService } from '../translations/arabic-content.service';
import { depositAmount, unitPrice, type SentQuote } from './quote-content';

// What a customer may see of a quote, on the page and on paper. Every field is named here;
// costs, margin, price lists and who works on it are not.
export interface QuoteView {
  number: string;
  title: string | null;
  validUntil: string;
  intro: string | null;
  terms: string | null;
  photos: string[];
  currency: string;
  taxInclusive: boolean;
  company: {
    name: string;
    legalName: string | null;
    trn: string | null;
    address: string | null;
  };
  person: string | null;
  poNumber: string | null;
  lines: {
    id: string;
    kind: 'item' | 'section' | 'note';
    text: string | null;
    name: string | null;
    variantLabel: string | null;
    photo: string | null;
    quantity: number;
    // Before the line's own discount, only when the shop shows discounts.
    fullPrice: number | null;
    discountPercent: number | null;
    price: number;
    amount: number;
    optional: boolean;
  }[];
  delivery: {
    type: 'delivery' | 'pickup';
    address: string | null;
    area: string | null;
    region: string | null;
    day: string | null;
    slot: string | null;
  };
  bill: QuoteBill;
}

export interface QuoteBill {
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  total: number;
  deposit: number;
}

export function billOut(sent: SentQuote, bill: Bill): QuoteBill {
  const total = Number(bill.total);
  return {
    subtotal: Number(bill.subtotal),
    discount: Number(bill.discount.amount),
    deliveryFee: Number(bill.deliveryFee ?? 0),
    tax: Number(bill.taxAmount ?? 0),
    total,
    deposit: depositAmount(sent.content.deposit, total, bill.currency),
  };
}

export async function quoteView(
  db: Pick<DatabaseService, 'query'>,
  shopId: number,
  sent: SentQuote,
  bill: Bill,
  language: ShopperLanguage,
): Promise<QuoteView> {
  const { content: c } = sent;
  const { currency } = sent.bill;
  const items = c.lines.filter((l) => l.kind === 'item');
  const [names, regions] = await Promise.all([
    language === 'ar'
      ? ArabicContentService.on(db).orderLineNames(
          shopId,
          items.map((l) => ({
            productId: l.productId,
            productName: l.name ?? '',
            variantLabel: l.variantLabel,
          })),
        )
      : null,
    c.regionId
      ? db.query<RowDataPacket[]>(
          `SELECT nameEn, nameAr FROM region WHERE id = ?`,
          [c.regionId],
        )
      : ([] as RowDataPacket[]),
  ]);
  const region = regions[0];
  return {
    number: sent.number,
    title: sent.title,
    validUntil: sent.validUntil,
    intro: c.intro,
    terms: c.terms,
    photos: c.photos,
    currency,
    taxInclusive: sent.bill.taxInclusive,
    company: {
      name: sent.parties.company.name,
      legalName: sent.parties.company.legalName,
      trn: sent.parties.company.trn,
      address: sent.parties.company.address,
    },
    person: sent.parties.person?.name ?? null,
    poNumber: c.poNumber,
    lines: c.lines.map((l) => {
      const n = names?.[items.indexOf(l)];
      const price = unitPrice(l, currency);
      const shown = c.showDiscounts && l.discountPercent > 0;
      return {
        id: l.id,
        kind: l.kind,
        text: l.text,
        name: n?.productName ?? l.name,
        variantLabel: n ? n.variantLabel : l.variantLabel,
        photo: l.photo,
        quantity: l.quantity,
        fullPrice: shown ? l.price : null,
        discountPercent: shown ? l.discountPercent : null,
        price,
        amount: roundMoney(price * l.quantity, currency),
        optional: l.optional,
      };
    }),
    delivery: {
      type: c.orderType,
      address: c.address,
      area: c.area,
      region: region
        ? (((language === 'ar' ? region.nameAr : null) ??
            region.nameEn) as string)
        : null,
      day: c.deliveryDate,
      slot: c.deliveryTimeSlot,
    },
    bill: billOut(sent, bill),
  };
}
