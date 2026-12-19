// Mirror of backend/src/products/product-tags.ts; change both together.
export const MAX_TAGS_PER_PRODUCT = 50;
export const MAX_TAG_LENGTH = 191;

export const TAGS_HELP =
  "Tags help customers find products in your store's search and help you organise collections. Google doesn't use keyword tags for ranking.";

// Adds `raw` to `tags` unless it is blank, too long, already there in any
// letter case, or the product is at the limit. Returns the new list and, when
// refused, why.
export function addTagTo(tags: readonly string[], raw: string): { tags: string[]; error: string | null } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { tags: [...tags], error: null };
  if (name.length > MAX_TAG_LENGTH) {
    return { tags: [...tags], error: `A tag can be at most ${MAX_TAG_LENGTH} characters.` };
  }
  if (tags.some((t) => t.toLowerCase() === name.toLowerCase())) return { tags: [...tags], error: null };
  if (tags.length >= MAX_TAGS_PER_PRODUCT) {
    return { tags: [...tags], error: `A product can have at most ${MAX_TAGS_PER_PRODUCT} tags.` };
  }
  return { tags: [...tags, name], error: null };
}
