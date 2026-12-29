import { countText, currencyDecimalsOf, EXPENSE_LABELS, lineAmount, sumMoney, taxAmount, type BillDetail, type BillInput, type BuyingItem, type OpenLine, type ReadBill, type TaxKind } from "./buying";

// One row of a supplier bill while it is typed. `what` says what the line is for:
// "o:12" a line of an order, "i:5" an item, "e:rent" an expense.
export interface BillDraft {
  key: string;
  what: string;
  description: string;
  quantity: string;
  price: string;
  // "standard:5", "reverse:5", "zero", "exempt", "none"; "" while nobody said.
  tax: string;
}

let counter = 0;
export const newBillLine = (partial: Partial<BillDraft> = {}): BillDraft => ({ key: `l${(counter += 1)}`, what: "", description: "", quantity: "1", price: "", tax: "", ...partial });

export const taxCode = (kind: TaxKind, rate: number | string) => (kind === "standard" || kind === "reverse" ? `${kind}:${Number(rate)}` : kind);
export function taxOf(code: string): { taxKind: TaxKind; taxRate: number } | null {
  if (!code) return null;
  const [kind, rate] = code.split(":");
  return { taxKind: kind as TaxKind, taxRate: rate ? Number(rate) : 0 };
}

export const fromOrder = (l: OpenLine): Partial<BillDraft> => ({
  what: `o:${l.poLineId}`,
  description: l.description,
  quantity: l.quantity,
  price: String(Number(l.unitPrice)),
  tax: l.taxRate === null ? "" : Number(l.taxRate) > 0 ? taxCode("standard", l.taxRate) : "",
});

export const fromBill = (b: BillDetail): BillDraft[] =>
  b.lines.map((l) =>
    newBillLine({
      what: l.poLineId ? `o:${l.poLineId}` : l.ingredientId ? `i:${l.ingredientId}` : `e:${l.category ?? "other"}`,
      description: l.description,
      quantity: String(Number(l.quantity)),
      price: String(Number(l.unitPrice)),
      tax: taxCode(l.taxKind, l.taxRate),
    }),
  );

// What the reader saw. The order's line is a proposal: the figures stay those of the paper.
export const fromPaper = (r: ReadBill): BillDraft[] =>
  r.lines.map((l) =>
    newBillLine({
      ...(l.order ? fromOrder(l.order) : {}),
      description: l.description,
      quantity: l.quantity === null ? "" : String(l.quantity),
      price: l.unitPrice === null ? "" : String(l.unitPrice),
    }),
  );

export function whatText(what: string, items: Map<number, BuyingItem>, orders: Map<number, { description: string; poNumber: string | null }>): string {
  const [kind, id] = [what.slice(0, 1), what.slice(2)];
  if (kind === "o") return orders.get(Number(id))?.description ?? "Order line";
  if (kind === "i") return items.get(Number(id))?.name ?? "Item";
  return EXPENSE_LABELS[id] ?? "";
}

const number = (t: string) => Number(t.replace(/,/g, ""));

export function readBillLines(rows: BillDraft[]): { lines: BillInput["lines"] } | { error: string } {
  const lines: BillInput["lines"] = [];
  for (const [i, r] of rows.entries()) {
    if (!r.what && !r.description.trim() && !r.price) continue;
    const name = r.description.trim() || `Line ${i + 1}`;
    if (!r.what) return { error: `${name}: choose what it is for.` };
    if (!r.description.trim()) return { error: `Line ${i + 1}: write a description.` };
    const quantity = number(r.quantity);
    if (!r.quantity.trim() || !Number.isFinite(quantity) || quantity <= 0) return { error: `${name}: enter the quantity.` };
    const unitPrice = number(r.price);
    if (!r.price.trim() || !Number.isFinite(unitPrice) || unitPrice < 0) return { error: `${name}: enter the price.` };
    const tax = taxOf(r.tax);
    if (!tax) return { error: `${name}: choose the tax, as it is on the paper.` };
    const id = r.what.slice(2);
    lines.push({
      ...(r.what[0] === "o" ? { poLineId: Number(id) } : r.what[0] === "i" ? { ingredientId: Number(id) } : { category: id }),
      description: r.description.trim(),
      quantity,
      unitPrice,
      ...tax,
    });
  }
  return lines.length ? { lines } : { error: "Add at least one line." };
}

export const billAmount = (r: BillDraft, currency: string | null) => {
  const [q, p] = [number(r.quantity), number(r.price)];
  return currency && r.price.trim() && Number.isFinite(q) && Number.isFinite(p) && q > 0 ? lineAmount(q, p, 0, currency) : null;
};

// Reverse charge is worked out for the tax return; it is not part of what the shop pays.
export function billTotals(rows: BillDraft[], currency: string | null, taxOnPaper: string) {
  if (!currency) return null;
  const used = rows.map((r) => ({ amount: billAmount(r, currency), tax: taxOf(r.tax) })).filter((x) => x.amount !== null);
  if (!used.length) return null;
  const goods = sumMoney(used.map((x) => x.amount!), currency);
  const worked = sumMoney(used.filter((x) => x.tax?.taxKind === "standard").map((x) => taxAmount(x.amount!, x.tax!.taxRate, currency)), currency);
  const tax = taxOnPaper.trim() !== "" && Number.isFinite(number(taxOnPaper)) ? number(taxOnPaper) : worked;
  return { goods, tax, worked, total: sumMoney([goods, tax], currency) };
}

// Does the typed bill come to what the paper says?
export function paperCheck(total: number, onPaper: string, currency: string): { same: boolean; off: number } | null {
  if (!onPaper.trim() || !Number.isFinite(number(onPaper))) return null;
  const off = sumMoney([number(onPaper), -total], currency);
  return { same: Math.abs(off) < 0.5 / 10 ** currencyDecimalsOf(currency), off };
}

export const openLineHint = (l: OpenLine) => `${l.poNumber}, ${countText(l.quantity)} ${l.unitName ?? l.stockUnit ?? ""} to bill`;
