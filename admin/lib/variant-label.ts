// The variant part of an order line's name, or null when it adds nothing:
// empty, the product name again (trimmed, case-insensitive), or Shopify's
// "Default Title". Applied at display time, so orders imported before the
// import stopped storing these still read "Selling Plans Ski Wax", not
// "Selling Plans Ski Wax · Selling Plans Ski Wax". Mirrored by hand from
// backend/src/common/variant-label.ts (the apps share no code).
export function meaningfulVariantLabel(productName: string | null | undefined, variantLabel: string | null | undefined): string | null {
  const v = (variantLabel ?? "").trim();
  if (!v) return null;
  const key = v.toLocaleLowerCase();
  if (key === "default title") return null;
  if (key === (productName ?? "").trim().toLocaleLowerCase()) return null;
  return v;
}

// "Roses · Red", or just "Roses" when the variant adds nothing.
export function orderItemName(item: { productName: string; variantLabel?: string | null }): string {
  const v = meaningfulVariantLabel(item.productName, item.variantLabel);
  return v ? `${item.productName} · ${v}` : item.productName;
}
