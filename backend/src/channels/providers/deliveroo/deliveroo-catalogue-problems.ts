// Deliveroo's catalogue answers in plain language, with the product's name.
//
// A rejection is one string of nested "field: message" pairs, items named by
// their position in the document we sent (seen live 2026-12-22):
//   catalogue: (hero_image: (url: cannot be blank.); id: must only contain ...;
//   items: (0: (tax_rate: cannot be blank.)))

// One item of the last upload, in the order it was sent.
export interface SentItem {
  id: string;
  productId: number;
  name: string;
  image: string | null;
  barcode: string | null;
}

export interface CatalogueProblem {
  productId: number | null;
  name: string | null;
  message: string;
}

export interface CatalogueWarning {
  type: string | null;
  value: string | null;
  message: string | null;
}

interface Leaf {
  path: string[];
  message: string;
}

const KEY = /^\s*([A-Za-z0-9_-]+):\s*/;
const MAX_PROBLEMS = 50;

// Tolerant by design: a cut-off or unknown text still gives readable leaves.
export function parseValidationErrors(text: string): Leaf[] {
  const out: Leaf[] = [];
  let i = 0;
  const pairs = (path: string[], depth: number) => {
    while (i < text.length && text[i] !== ')') {
      const start = i;
      const m = depth < 12 ? KEY.exec(text.slice(i, i + 200)) : null;
      const here = m ? [...path, m[1]] : path;
      if (m) i += m[0].length;
      if (m && text[i] === '(') {
        i++;
        pairs(here, depth + 1);
        if (text[i] === ')') i++;
      } else {
        const message = leafText();
        if (message) out.push({ path: here, message });
      }
      while (/[;.\s]/.test(text[i] ?? '')) i++;
      if (i === start) i++;
    }
  };
  // Up to the closing bracket of this level, or a ";" that starts a new pair.
  const leafText = () => {
    const from = i;
    let depth = 0;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      } else if (
        c === ';' &&
        depth === 0 &&
        KEY.test(text.slice(i + 1, i + 90))
      )
        break;
    }
    return text.slice(from, i).trim().replace(/\.$/, '');
  };
  while (i < text.length) {
    pairs([], 0);
    if (text[i] === ')') i++;
  }
  return out;
}

const ITEM_FIELDS: Record<string, { label: string; fix: string }> = {
  tax_rate: {
    label: 'The tax rate',
    fix: "Check the product's tax class, then sync again.",
  },
  name: { label: 'The name', fix: 'Edit the product name, then sync again.' },
  description: {
    label: 'The description',
    fix: 'Edit the description, then sync again.',
  },
  media: {
    label: 'The photo',
    fix: "Replace the product's main photo, then sync again.",
  },
  price_info: { label: 'The price', fix: 'Check the price, then sync again.' },
  barcodes: {
    label: 'The barcode',
    fix: 'Correct or remove the barcode, then sync again.',
  },
};
const CATALOGUE_FIELDS: Record<string, { label: string; fix: string }> = {
  hero_image: {
    label: 'The cover image',
    fix: 'Upload another cover image, then sync again.',
  },
};
const SUPPORT = 'Contact Requital support.';

const words = (s: string) => s.replace(/_/g, ' ');

// Item ids in a message become the product's name.
function withNames(message: string, byId: Map<string, SentItem>): string {
  return message.replace(
    /\brq-\d+(?:-\d+)?\b/g,
    (id) => byId.get(id)?.name ?? id,
  );
}

function sentence(
  field: { label: string; fix: string },
  message: string,
): string {
  if (/^(cannot|can't|must not) be (blank|empty)$|is required$/i.test(message))
    return `${field.label} is missing. ${field.fix}`;
  return `${field.label} was not accepted: ${message}. ${field.fix}`;
}

function toProblem(
  leaf: Leaf,
  sent: SentItem[],
  byId: Map<string, SentItem>,
): CatalogueProblem {
  const path = leaf.path[0] === 'catalogue' ? leaf.path.slice(1) : leaf.path;
  const message = withNames(leaf.message, byId);
  if (path[0] === 'items' && path[1] !== undefined) {
    const item = /^\d+$/.test(path[1])
      ? sent[Number(path[1])]
      : byId.get(path[1]);
    const key = path[2] ?? '';
    const field = ITEM_FIELDS[key] ?? {
      label: key ? `The ${words(key)}` : 'This product',
      fix: SUPPORT,
    };
    return {
      productId: item?.productId ?? null,
      name: item?.name ?? `Product number ${Number(path[1]) + 1 || path[1]}`,
      message: sentence(field, message),
    };
  }
  const named = /\brq-\d+(?:-\d+)?\b/.exec(leaf.message);
  const item = named ? byId.get(named[0]) : undefined;
  const base = {
    productId: item?.productId ?? null,
    name: item?.name ?? null,
  };
  if (path.length === 0)
    return { ...base, message: `Deliveroo said: ${message}.` };
  const field = CATALOGUE_FIELDS[path[0]] ?? {
    label: `The catalogue ${words(path.filter((p) => !/^\d+$/.test(p)).join(' '))}`,
    fix: SUPPORT,
  };
  return { ...base, message: sentence(field, message) };
}

function dedupe(list: CatalogueProblem[]): CatalogueProblem[] {
  const seen = new Set<string>();
  return list
    .filter((p) => {
      const k = `${p.productId}|${p.name}|${p.message}`;
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .slice(0, MAX_PROBLEMS);
}

export function explainErrors(
  errors: string[],
  sent: SentItem[],
): CatalogueProblem[] {
  const byId = new Map(sent.map((s) => [s.id, s]));
  return dedupe(
    errors
      .flatMap(parseValidationErrors)
      .map((leaf) => toProblem(leaf, sent, byId)),
  );
}

// Accepted, but Deliveroo could not use something: a photo it failed to
// download, or a barcode it does not recognise.
export function explainWarnings(
  warnings: CatalogueWarning[],
  sent: SentItem[],
  coverUrl: string | null,
): CatalogueProblem[] {
  return dedupe(
    warnings.flatMap((w): CatalogueProblem[] => {
      const value = w.value ?? '';
      if (/image|url/i.test(w.type ?? '')) {
        if (coverUrl && value === coverUrl)
          return [
            {
              productId: null,
              name: null,
              message:
                'Deliveroo could not load the cover image. Upload another one, then sync again.',
            },
          ];
        const items = sent.filter((s) => s.image === value);
        const message =
          'Deliveroo could not load the photo. Replace the main photo, then sync again.';
        return items.length
          ? items.map((s) => ({
              productId: s.productId,
              name: s.name,
              message,
            }))
          : [{ productId: null, name: null, message }];
      }
      if (/barcode/i.test(w.type ?? '')) {
        const items = sent.filter((s) => s.barcode === value);
        const message = `Deliveroo does not recognise the barcode ${value}. The product is still listed.`;
        return items.length
          ? items.map((s) => ({
              productId: s.productId,
              name: s.name,
              message,
            }))
          : [{ productId: null, name: null, message }];
      }
      return w.message
        ? [
            {
              productId: null,
              name: null,
              message: `Deliveroo said: ${w.message}.`,
            },
          ]
        : [];
    }),
  );
}
