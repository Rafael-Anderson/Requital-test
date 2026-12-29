import { lineAmount, pickListPrice, sumMoney, taxAmount, type BuyingItem, type OrderLineInput, type SupplierPrice } from "./buying";

// One row of an order, a price request, an agreement or a template while it is typed.
export interface LineDraft {
  key: string;
  ingredientId: string;
  // "" is the item's own stock unit.
  unitId: string;
  quantity: string;
  price: string;
  discount: string;
  tax: string;
  agreementLineId?: number;
}

let counter = 0;
export const newLine = (partial: Partial<LineDraft> = {}): LineDraft => ({ key: `b${(counter += 1)}`, ingredientId: "", unitId: "", quantity: "", price: "", discount: "", tax: "", ...partial });

export const unitOf = (item: BuyingItem | undefined, unitId: string) => item?.units.find((u) => String(u.id) === unitId) ?? null;

// The saved line says which unit it had by name and size; find it again among the item's units.
export const unitIdFor = (item: BuyingItem | undefined, name: string | null, factor: number | null) =>
  name ? String(item?.units.find((u) => u.name === name && u.factor === factor)?.id ?? "") : "";

export interface LineOptions {
  // The price must be typed (agreements), may be left to the supplier's list (orders), or
  // is not asked at all (requests, templates).
  price: "needed" | "optional" | "none";
}

const number = (text: string) => Number(text.replace(/,/g, ""));

// Empty rows are skipped. The first row that is not right is named with what to do.
export function readLines(rows: LineDraft[], items: Map<number, BuyingItem>, options: LineOptions): { lines: OrderLineInput[] } | { error: string } {
  const lines: OrderLineInput[] = [];
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (!r.ingredientId && !r.quantity && !r.price) continue;
    const name = items.get(Number(r.ingredientId))?.name ?? `Line ${i + 1}`;
    if (!r.ingredientId) return { error: `Line ${i + 1}: choose an item.` };
    if (seen.has(r.ingredientId)) return { error: `${name} is on the list twice.` };
    seen.add(r.ingredientId);
    const quantity = number(r.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `${name}: the quantity must be a whole number, 1 or more.` };
    const line: OrderLineInput = { ingredientId: Number(r.ingredientId), quantity };
    if (r.unitId) line.unitId = Number(r.unitId);
    if (r.agreementLineId) line.agreementLineId = r.agreementLineId;
    if (options.price !== "none") {
      if (r.price.trim() !== "") {
        const price = number(r.price);
        if (!Number.isFinite(price) || price < 0) return { error: `${name}: the price must be a number.` };
        line.unitPrice = price;
      } else if (options.price === "needed") return { error: `${name}: enter the agreed price.` };
      if (r.discount.trim() !== "") {
        const discount = number(r.discount);
        if (!Number.isFinite(discount) || discount < 0 || discount > 100) return { error: `${name}: the discount must be between 0 and 100.` };
        line.discountPercent = discount;
      }
      if (r.tax.trim() !== "") {
        const tax = number(r.tax);
        if (!Number.isFinite(tax) || tax < 0 || tax > 100) return { error: `${name}: the tax must be between 0 and 100.` };
        line.taxRate = tax;
      }
    }
    lines.push(line);
  }
  if (!lines.length) return { error: "Add at least one item." };
  return { lines };
}

export interface RowFigures {
  // What the supplier's list says for this many, when no price is typed.
  list: SupplierPrice | null;
  price: number | null;
  discount: number;
  amount: number | null;
  tax: number | null;
}

// What a row comes to, to show while typing. The server works out its own.
export function rowFigures(r: LineDraft, item: BuyingItem | undefined, prices: SupplierPrice[], currency: string | null, day: string): RowFigures {
  const quantity = number(r.quantity);
  const factor = unitOf(item, r.unitId)?.factor ?? 1;
  const ok = Number.isFinite(quantity) && quantity > 0;
  const list = item ? pickListPrice(prices, { ingredientId: item.id, stockQuantity: ok ? quantity * factor : Number.MAX_SAFE_INTEGER, unitFactor: factor, day, currency }) : null;
  const typed = r.price.trim() !== "" ? number(r.price) : null;
  const price = typed ?? (list && ok ? (Number(list.price) / list.unitFactor) * factor : null);
  const discount = r.discount.trim() !== "" ? number(r.discount) : typed === null && list ? Number(list.discountPercent) : 0;
  const amount = ok && price !== null && Number.isFinite(price) && currency ? lineAmount(quantity, price, discount, currency) : null;
  const tax = r.tax.trim() !== "" && amount !== null && currency ? taxAmount(amount, number(r.tax), currency) : null;
  return { list: ok ? list : null, price, discount, amount, tax };
}

export function totals(figures: RowFigures[], currency: string | null) {
  const used = figures.filter((f) => f.amount !== null);
  if (!currency || !used.length) return null;
  const goods = sumMoney(used.map((f) => f.amount!), currency);
  const taxed = used.every((f) => f.tax !== null);
  const tax = taxed ? sumMoney(used.map((f) => f.tax!), currency) : null;
  return { goods, tax, total: sumMoney([goods, tax ?? 0], currency) };
}
