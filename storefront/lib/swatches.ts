import type { Product } from "@/lib/types";

export type Swatch = { color: string } | { image: string };

// What one option's values look like, by value id. A colour the merchant chose wins.
// A photo is used only when it tells the values of THIS option apart: every value
// that has variants shows exactly one photo and no two share it. So in Size x Colour the colours get
// photos and the sizes stay words.
export function optionSwatches(product: Product, optionIndex: number): Map<number, Swatch> {
  const option = product.options[optionIndex];
  const out = new Map<number, Swatch>();
  if (!option) return out;
  const photos = new Map<number, Set<string | null>>();
  for (const v of product.variants) {
    const id = [v.optionValue1Id, v.optionValue2Id, v.optionValue3Id][optionIndex];
    if (id != null) photos.set(id, (photos.get(id) ?? new Set()).add(v.imageUrl ?? null));
  }
  const single = [...photos.values()].map((s) => (s.size === 1 ? [...s][0] : null));
  const usePhotos = single.length > 1 && single.every(Boolean) && new Set(single).size === single.length;
  for (const value of option.values) {
    const photo = usePhotos ? [...(photos.get(value.id) ?? [])][0] : null;
    if (value.color) out.set(value.id, { color: value.color });
    else if (photo) out.set(value.id, { image: photo });
  }
  return out;
}
