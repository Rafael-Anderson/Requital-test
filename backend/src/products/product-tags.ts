// Product tags: limits and normalisation shared by the DTOs, the catalog writes
// and the CSV import. Mirrored by hand in admin/lib/product-tags.ts.
export const MAX_TAGS_PER_PRODUCT = 50;
// tag.name is VARCHAR(191).
export const MAX_TAG_LENGTH = 191;

// Trimmed, inner whitespace collapsed, blanks dropped, case-insensitive
// duplicates removed (first spelling kept).
export function normalizeTagNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}
