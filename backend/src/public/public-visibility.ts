// THE storefront visibility rule for a product: one definition, used by every
// public read (listings, product pages, collection pages, brand pages, the
// checkout) and by the sitemap, so a sitemap can never list a product the
// storefront would 404 on, or miss one it renders.
//
// Collections have no visibility flag: every collection row of a published
// shop renders a page (getCollectionBySlug), so the sitemap lists them all.
export const PUBLIC_PRODUCT_STATUS = 'Available';

// SQL predicate for a public product. `alias` is the table alias ('p') or
// empty for an unaliased `product`. The value is a constant, never input.
export function publicProductSql(alias = ''): string {
  return `${alias ? `${alias}.` : ''}status = '${PUBLIC_PRODUCT_STATUS}'`;
}
