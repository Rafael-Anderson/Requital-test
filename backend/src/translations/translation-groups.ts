import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import {
  POLICY_PAGE_LABELS,
  type PolicyPageType,
} from '../policy-pages/policy-page-constants';
import { topBarLines } from './shop-lines';
import {
  FIELD_LABELS,
  REQUIRED_FIELDS,
  TRANSLATED_FIELDS,
  sourceHash,
  type TranslatedType,
} from './translation-fields';

export const GROUPS = {
  products: 'Products',
  collections: 'Collections',
  options: 'Sizes, colours and other choices',
  details: 'Product details and questions',
  menu: 'Menus',
  areas: 'Delivery areas and special days',
  pages: 'Policy pages',
  groups: 'Product groups',
  shop: 'Shop name and texts',
} as const;

export type GroupKey = keyof typeof GROUPS;
export const GROUP_KEYS = Object.keys(GROUPS) as GroupKey[];

// One English text the owner can write in Arabic.
export interface Unit {
  key: string;
  group: GroupKey;
  // Whose text it is, in the owner's words: "Red roses", "Menu".
  where: string;
  label: string;
  en: string;
  long: boolean;
  html: boolean;
  // Google titles and descriptions: without Arabic, the name and the description are used.
  optional: boolean;
  type?: TranslatedType;
  id?: number;
  field?: string;
}

const HTML_FIELDS = new Set([
  'description',
  'longSummary',
  'additionalInfo',
  'content',
]);
const LONG = 90;

interface EntitySource {
  group: GroupKey;
  type: TranslatedType;
  sql: string;
  where: (row: RowDataPacket) => string;
}

const ENTITIES: EntitySource[] = [
  {
    group: 'products',
    type: 'product',
    sql: `SELECT id, ${TRANSLATED_FIELDS.product.join(', ')} FROM product
           WHERE shopId = ? AND systemRole IS NULL AND status <> 'Archived'`,
    where: (r) => r.name as string,
  },
  {
    group: 'collections',
    type: 'collection',
    sql: `SELECT id, ${TRANSLATED_FIELDS.collection.join(', ')} FROM collection WHERE shopId = ?`,
    where: (r) => r.name as string,
  },
  {
    group: 'pages',
    type: 'policypage',
    sql: `SELECT id, type, ${TRANSLATED_FIELDS.policypage.join(', ')} FROM policypage WHERE shopId = ?`,
    where: (r) =>
      POLICY_PAGE_LABELS[r.type as PolicyPageType] ?? (r.type as string),
  },
  {
    group: 'groups',
    type: 'template',
    sql: `SELECT id, ${TRANSLATED_FIELDS.template.join(', ')} FROM template WHERE shopId = ? AND isActive = 1`,
    where: (r) => r.title as string,
  },
];

export async function entityUnits(
  db: DatabaseService,
  shopId: number,
  only?: { type: TranslatedType; id: number },
  groups?: GroupKey[],
): Promise<Unit[]> {
  const sources = ENTITIES.filter(
    (e) =>
      (!only || e.type === only.type) && (!groups || groups.includes(e.group)),
  );
  const lists = await Promise.all(
    sources.map((e) =>
      db.query<RowDataPacket[]>(
        `${e.sql}${only ? ' AND id = ?' : ''} ORDER BY id`,
        only ? [shopId, only.id] : [shopId],
      ),
    ),
  );
  return sources.flatMap((e, i) =>
    lists[i].flatMap((row) =>
      (TRANSLATED_FIELDS[e.type] as readonly string[]).flatMap(
        (field): Unit[] => {
          const values = row as Record<string, string | number | null>;
          const en = String(values[field] ?? '').trim();
          if (!en || !needsArabic(en.replace(/<[^>]*>|&\w+;/g, ' '))) return [];
          return [
            {
              key: `${e.type}:${String(values.id)}:${field}`,
              group: e.group,
              where: e.where(row),
              label: FIELD_LABELS[field],
              en,
              long: HTML_FIELDS.has(field) || en.length > LONG,
              html: HTML_FIELDS.has(field),
              optional: !REQUIRED_FIELDS.has(field),
              type: e.type,
              id: Number(values.id),
              field,
            },
          ];
        },
      ),
    ),
  );
}

// Short texts, kept by their English. Each is asked for once, however many products,
// menu lines or outlets use it.
const PHRASE_SOURCES: { group: GroupKey; label: string; sql: string }[] = [
  {
    group: 'options',
    label: 'Choice',
    sql: `SELECT o.name AS t FROM productoption o JOIN product p ON p.id = o.productId
           WHERE p.shopId = ? AND p.status <> 'Archived'`,
  },
  {
    group: 'options',
    label: 'Choice value',
    sql: `SELECT v.value AS t FROM productoptionvalue v JOIN productoption o ON o.id = v.optionId
            JOIN product p ON p.id = o.productId WHERE p.shopId = ? AND p.status <> 'Archived'`,
  },
  {
    group: 'options',
    label: 'Question at the till',
    sql: `SELECT name AS t FROM poschoicegroup WHERE shopId = ?`,
  },
  {
    group: 'options',
    label: 'Answer at the till',
    sql: `SELECT c.name AS t FROM poschoice c JOIN poschoicegroup g ON g.id = c.groupId
           WHERE g.shopId = ? AND c.name IS NOT NULL`,
  },
  {
    group: 'details',
    label: 'Detail',
    sql: `SELECT a.name AS t FROM productattribute a JOIN product p ON p.id = a.productId
           WHERE p.shopId = ? AND p.showAttributes = 1 AND p.status <> 'Archived'`,
  },
  {
    group: 'details',
    label: 'Detail value',
    sql: `SELECT a.value AS t FROM productattribute a JOIN product p ON p.id = a.productId
           WHERE p.shopId = ? AND p.showAttributes = 1 AND p.status <> 'Archived'`,
  },
  {
    group: 'details',
    label: 'Question',
    sql: `SELECT f.question AS t FROM productfaq f JOIN product p ON p.id = f.productId
           WHERE p.shopId = ? AND p.showFaqs = 1 AND p.status <> 'Archived'`,
  },
  {
    group: 'details',
    label: 'Answer',
    sql: `SELECT f.answer AS t FROM productfaq f JOIN product p ON p.id = f.productId
           WHERE p.shopId = ? AND p.showFaqs = 1 AND p.status <> 'Archived'`,
  },
  {
    group: 'details',
    label: 'Brand',
    sql: `SELECT name AS t FROM brand WHERE shopId = ?`,
  },
  {
    group: 'details',
    label: 'Extra field',
    sql: `SELECT JSON_UNQUOTE(v.value) AS t FROM metafieldvalue v
            JOIN metafielddefinition d ON d.id = v.definitionId AND d.visibleOnStorefront = 1
           WHERE v.shopId = ? AND v.ownerType = 'product' AND JSON_TYPE(v.value) = 'STRING'`,
  },
  {
    group: 'menu',
    label: 'Menu line',
    sql: `SELECT label AS t FROM menuitem WHERE shopId = ?`,
  },
  {
    group: 'menu',
    label: 'Menu heading',
    sql: `SELECT c.title AS t FROM menucolumn c JOIN menuitem m ON m.id = c.menuItemId WHERE m.shopId = ?`,
  },
  {
    group: 'menu',
    label: 'Menu line',
    sql: `SELECT l.label AS t FROM menucolumnlink l JOIN menucolumn c ON c.id = l.menuColumnId
            JOIN menuitem m ON m.id = c.menuItemId WHERE m.shopId = ?`,
  },
  {
    group: 'menu',
    label: 'Bio page button',
    sql: `SELECT label AS t FROM biolink WHERE shopId = ? AND active = 1`,
  },
  {
    group: 'areas',
    label: 'Delivery area',
    sql: `SELECT z.name AS t FROM deliveryzone z JOIN outlet o ON o.id = z.outletId
           WHERE o.shopId = ? AND z.isActive = 1`,
  },
  {
    group: 'areas',
    label: 'Special day',
    sql: `SELECT name AS t FROM fulfilmentday WHERE shopId = ?`,
  },
  ...(
    [
      ['name', 'Shop name'],
      ['displayName', 'Shop name'],
      ['description', 'About the shop'],
      ['taxDisplayText', 'Tax note'],
    ] as const
  ).map(([column, label]) => ({
    group: 'shop' as const,
    label,
    sql: `SELECT ${column} AS t FROM shop WHERE id = ?`,
  })),
  ...(
    [
      ['heroText', 'Home page heading'],
      ['footerDescription', 'Text at the bottom'],
    ] as const
  ).map(([column, label]) => ({
    group: 'shop' as const,
    label,
    sql: `SELECT ${column} AS t FROM themesettings WHERE shopId = ?`,
  })),
  ...(
    [
      ['metaTitle', 'Google title of the home page'],
      ['metaDescription', 'Google description of the home page'],
    ] as const
  ).map(([column, label]) => ({
    group: 'shop' as const,
    label,
    sql: `SELECT ${column} AS t FROM shopseosettings WHERE shopId = ?`,
  })),
  {
    group: 'shop',
    label: 'Bio page text',
    sql: `SELECT description AS t FROM biolinkpageconfig WHERE shopId = ?`,
  },
];

export async function phraseUnits(
  db: DatabaseService,
  shopId: number,
  groups?: GroupKey[],
): Promise<Unit[]> {
  const sources = PHRASE_SOURCES.filter(
    (s) => !groups || groups.includes(s.group),
  );
  const lists = await Promise.all([
    ...sources.map((s) => db.query<RowDataPacket[]>(s.sql, [shopId])),
    ...(!groups || groups.includes('shop')
      ? [
          db.query<RowDataPacket[]>(
            `SELECT notificationText AS t FROM themesettings WHERE shopId = ?`,
            [shopId],
          ),
        ]
      : []),
  ]);
  const units = new Map<string, Unit>();
  const add = (group: GroupKey, label: string, text: unknown) => {
    if (typeof text !== 'string' || !needsArabic(text)) return;
    const key = `phrase:${sourceHash(text)}`;
    if (units.has(key)) return;
    units.set(key, {
      key,
      group,
      where: label,
      label,
      en: text.trim(),
      long: text.length > LONG,
      html: false,
      optional: false,
    });
  };
  sources.forEach((s, i) =>
    lists[i].forEach((r) => add(s.group, s.label, r.t)),
  );
  for (const row of lists[sources.length] ?? [])
    for (const line of topBarLines(row.t)) add('shop', 'Top bar', line);
  return [...units.values()];
}

// "50 cm" needs Arabic, "50" and "12-14" do not, and a text already in Arabic is done.
export function needsArabic(text: string): boolean {
  return (
    /\p{L}/u.test(text) &&
    (/[A-Za-z]/.test(text) || !/[\u0600-\u06ff]/.test(text))
  );
}
