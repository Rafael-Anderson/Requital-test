import { inEnglish, type Say } from "./i18n/text";

// Shared "In stock / Only N left / Out of stock" line — the PDP
// (ProductDetailClient) and the product_stock card sub-block (§8.13.C item
// 18) render the same three states off `product.stockQuantity`.
// null ⇒ unlimited / no outlet context ⇒ treated as in stock.
export type StockTone = "ok" | "low" | "out";

export function stockLabel(stock: number | null, t: Say = inEnglish): { text: string; tone: StockTone } {
  if (stock === null) return { text: t("In stock"), tone: "ok" };
  if (stock <= 0) return { text: t("Out of stock"), tone: "out" };
  if (stock <= 5) return { text: t("Only {n} left", { n: stock }), tone: "low" };
  return { text: t("In stock"), tone: "ok" };
}
