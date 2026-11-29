// The variant part of an order line's name, or null when it adds nothing.
// Shopify sends a variant title for every line: "Default Title" for a product
// with no options, and for some apps (selling plans) the product title again,
// which printed "Selling Plans Ski Wax · Selling Plans Ski Wax". Hidden when it
// is empty, equals the product name (trimmed, case-insensitive) or is
// "Default Title". Mirrored by hand in admin/lib/variant-label.ts (the apps
// share no code); the storefront gets it already applied from the API.
export function meaningfulVariantLabel(productName: string | null | undefined, variantLabel: string | null | undefined): string | null {
  const v = (variantLabel ?? '').trim();
  if (!v) return null;
  const key = v.toLocaleLowerCase();
  if (key === 'default title') return null;
  if (key === (productName ?? '').trim().toLocaleLowerCase()) return null;
  return v;
}

// "Roses (Red)" for one-line lists (driver run sheet / driver app), "Roses" when
// the variant adds nothing.
export function nameWithVariant(productName: string, variantLabel: string | null | undefined): string {
  const v = meaningfulVariantLabel(productName, variantLabel);
  return v ? `${productName} (${v})` : productName;
}
