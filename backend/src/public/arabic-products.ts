import type { ArabicContentService } from '../translations/arabic-content.service';
import { phraseLabel } from '../translations/arabic-content.service';
import type { DatabaseService } from '../database/database.service';
import type { RowDataPacket } from 'mysql2/promise';

type Named = { id: number; name: string };

interface PublicProductTexts {
  id: number;
  name: string;
  description: string | null;
  collections: Named[];
  images: { alt: string | null }[];
  attributes: { name: string; value: string }[];
  faqs: { question: string; answer: string }[];
  brand: { name: string } | null;
  options: { name: string; values: { value: string }[] }[];
  variants: { label?: string | null }[];
  metafields: Record<string, unknown>;
  [field: string]: unknown;
}

const PRODUCT_FIELDS = [
  'name',
  'description',
  'shortSummary',
  'longSummary',
  'additionalInfo',
] as const;

// The Arabic page of a product. Ids, slugs, prices and stock are untouched: only what
// a shopper reads is replaced, and what has no Arabic stays in English.
export async function putProductsInArabic(
  arabic: ArabicContentService,
  shopId: number,
  products: Map<number, unknown>,
  shorten: (description: string | null) => string | null,
): Promise<void> {
  const phrase = await arabic.forRequest(shopId);
  if (!phrase || products.size === 0) return;
  const rows = [...products.values()] as PublicProductTexts[];
  const collectionIds = rows.flatMap((p) => p.collections.map((c) => c.id));
  const [texts, collectionTexts] = await Promise.all([
    arabic.entities(shopId, 'product', [...products.keys()]),
    arabic.entities(shopId, 'collection', collectionIds),
  ]);
  for (const p of rows) {
    const ar = texts.get(p.id) ?? {};
    for (const f of PRODUCT_FIELDS) if (ar[f]) p[f] = ar[f];
    if (ar.metaTitle ?? ar.name) p.metaTitle = ar.metaTitle ?? ar.name;
    if (ar.metaDescription) p.metaDescription = ar.metaDescription;
    else if (ar.description) p.metaDescription = shorten(ar.description);
    // An English photo description read aloud on an Arabic page is noise: without
    // Arabic of its own, the photo is described by the product's name.
    for (const i of p.images) {
      if (!i.alt) continue;
      const alt = phrase(i.alt);
      i.alt = alt === i.alt && ar.name ? null : alt;
    }
    for (const c of p.collections)
      c.name = collectionTexts.get(c.id)?.name ?? c.name;
    for (const a of p.attributes) {
      a.name = phrase(a.name);
      a.value = phrase(a.value);
    }
    for (const f of p.faqs) {
      f.question = phrase(f.question);
      f.answer = phrase(f.answer);
    }
    if (p.brand) p.brand = { ...p.brand, name: phrase(p.brand.name) };
    for (const o of p.options) {
      o.name = phrase(o.name);
      for (const v of o.values) v.value = phrase(v.value);
    }
    for (const v of p.variants)
      if (v.label) v.label = phraseLabel(phrase, v.label);
    p.metafields = Object.fromEntries(
      Object.entries(p.metafields).map(([k, v]) => [
        k,
        typeof v === 'string' ? phrase(v) : v,
      ]),
    );
  }
}

// The names of what is already in a shopper's cart, in the language they read now: the
// cart keeps the words it had when each thing was added.
export async function cartNames(
  db: DatabaseService,
  arabic: ArabicContentService,
  shopId: number,
  productIds: number[],
  variantIds: number[],
) {
  const marks = (ids: number[]) => ids.map(() => '?').join(', ');
  const [products, variants, phrase] = await Promise.all([
    productIds.length
      ? db.query<RowDataPacket[]>(
          `SELECT id, name FROM product WHERE shopId = ? AND id IN (${marks(productIds)})`,
          [shopId, ...productIds],
        )
      : ([] as RowDataPacket[]),
    variantIds.length
      ? db.query<RowDataPacket[]>(
          `SELECT v.id, CONCAT_WS(' / ', o1.value, o2.value, o3.value) AS label
             FROM productvariant v JOIN product p ON p.id = v.productId AND p.shopId = ?
             LEFT JOIN productoptionvalue o1 ON o1.id = v.optionValue1Id
             LEFT JOIN productoptionvalue o2 ON o2.id = v.optionValue2Id
             LEFT JOIN productoptionvalue o3 ON o3.id = v.optionValue3Id
            WHERE v.id IN (${marks(variantIds)})`,
          [shopId, ...variantIds],
        )
      : ([] as RowDataPacket[]),
    arabic.forRequest(shopId),
  ]);
  const named = await arabic.overlay(
    shopId,
    'product',
    products.map((p) => ({ id: p.id as number, name: p.name as string })),
    ['name'],
  );
  return {
    products: named,
    variants: variants.map((v) => ({
      id: v.id as number,
      label: phrase
        ? phraseLabel(phrase, v.label as string)
        : (v.label as string),
    })),
  };
}

interface MenuLink {
  label: string;
  collection: Named | null;
  product: Named | null;
}

interface PublicMenuItem {
  label: string;
  collection?: Named | null;
  collections?: { collection?: Named | null }[];
  columns?: { title: string; links: MenuLink[] }[];
}

// A menu line shows its own label; the collection and product names in it are shown
// where the label was left as the name.
export async function menuInArabic<T>(
  arabic: ArabicContentService,
  shopId: number,
  menu: T[],
): Promise<T[]> {
  const items = structuredClone(menu) as unknown as PublicMenuItem[];
  const phrase = await arabic.phrases(shopId);
  const links = items.flatMap((i) => i.columns ?? []).flatMap((c) => c.links);
  const collections = [
    ...items.map((i) => i.collection),
    ...items.flatMap((i) => i.collections ?? []).map((c) => c.collection ?? (c as unknown as Named)),
    ...links.map((l) => l.collection),
  ].filter((c): c is Named => !!c && typeof c.name === 'string');
  const products = links
    .map((l) => l.product)
    .filter((p): p is Named => !!p);
  const [collectionTexts, productTexts] = await Promise.all([
    arabic.entities(shopId, 'collection', collections.map((c) => c.id)),
    arabic.entities(shopId, 'product', products.map((p) => p.id)),
  ]);
  // The label often repeats the name of what it opens: then that name's Arabic is used.
  const label = (text: string, target?: Named | null, texts = collectionTexts) => {
    const own = phrase(text);
    if (own !== text) return own;
    return target && target.name === text
      ? (texts.get(target.id)?.name ?? text)
      : text;
  };
  for (const i of items) {
    i.label = label(i.label, i.collection);
    for (const c of i.columns ?? []) {
      c.title = phrase(c.title);
      for (const l of c.links)
        l.label = l.product
          ? label(l.label, l.product, productTexts)
          : label(l.label, l.collection);
    }
  }
  for (const c of collections)
    c.name = collectionTexts.get(c.id)?.name ?? c.name;
  for (const p of products) p.name = productTexts.get(p.id)?.name ?? p.name;
  return items as unknown as T[];
}
