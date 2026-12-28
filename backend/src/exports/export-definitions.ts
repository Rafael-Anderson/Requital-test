import { BadRequestException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import type { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import type { QueryParam } from '../database/database.service';
import { PRODUCT_IMPORT_HEADERS } from '../products/products-import';
import { buildVariantLabel } from '../products/variant-generator';
import { toMajorUnitString } from '../common/currency-minor-units';
import { COST_KNOWN_SQL } from '../common/report-currency';
import { queryAttributionRows } from '../reports/attribution-report';
import { loadSegmentPredicate } from '../customer-segments/segment-store';

// ANL-11: one definition per exportable report. Adding an export is adding an
// entry here - the controller, the streaming, the paging, the escaping and the
// tenant scoping are all shared, which is the whole point of replacing five
// separate client-side implementations.
//
// Every query MUST be shop-scoped and MUST have a deterministic ORDER BY:
// paging with LIMIT/OFFSET over an unordered result set can repeat or skip
// rows between pages, which in an export shows up as a duplicated or missing
// line rather than an error.

export interface ExportContext {
  db: DatabaseService;
  ctx: TenantContext;
  outletId?: number;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  model?: 'first' | 'last';
  segmentId?: number;
}

export interface ExportDefinition {
  // Roles allowed to run it, checked on top of the controller's own guard.
  roles: readonly string[];
  filenamePrefix: string;
  // True when the file holds customer personal data (names, phones, emails,
  // addresses): running it writes a customer-data access-log row.
  personalData?: boolean;
  headers: readonly string[];
  fetchPage(
    env: ExportContext,
    limit: number,
    offset: number,
  ): Promise<unknown[][]>;
}

// A cell that starts with = + - @ (or tab / CR) is executed as a formula by Excel
// and Sheets. Prefixing an apostrophe makes it plain text. Applied only to the
// attribution export, whose text is visitor-supplied (utm parameters).
export function neutraliseFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

// A phone number is the one cell that legitimately starts with `+`; it is left
// alone when it is nothing but digits, spaces and hyphens (it cannot be a formula),
// and neutralised like every other text cell otherwise.
function neutralisePhone(value: string): string {
  return /^\+?[0-9][0-9\s-]*$/.test(value) ? value : neutraliseFormula(value);
}

function yesNo(value: unknown): string {
  return value ? 'TRUE' : 'FALSE';
}

function isoOrEmpty(value: unknown): string {
  return value instanceof Date ? value.toISOString() : '';
}

// What each customer on this page spent, one "AED 120.00" per currency.
async function spendPerCurrency(
  db: DatabaseService,
  shopId: number,
  customers: RowDataPacket[],
): Promise<Map<number, string[]>> {
  const spend = new Map<number, string[]>();
  if (customers.length === 0) return spend;
  const sums = await db.query<RowDataPacket[]>(
    `SELECT customerId, currency, SUM(total) AS spend
       FROM \`order\`
      WHERE awaitingPayment = 0 AND shopId = ? AND status <> 'cancelled' AND customerId IN (${customers.map(() => '?').join(', ')})
      GROUP BY customerId, currency
      ORDER BY currency`,
    [shopId, ...customers.map((c) => c.id as number)],
  );
  for (const s of sums) {
    const list = spend.get(s.customerId as number) ?? [];
    list.push(
      `${s.currency as string} ${toMajorUnitString(Number(s.spend), s.currency as string)}`,
    );
    spend.set(s.customerId as number, list);
  }
  return spend;
}

export const EXPORT_DEFINITIONS: Record<string, ExportDefinition> = {
  // Matches the columns the in-page button produced, so a merchant's existing
  // spreadsheet templates keep working - the difference is that this one is
  // every customer, not whichever page happened to be on screen.
  customers: {
    roles: ['admin', 'manager', 'viewer', 'order_manager'],
    filenamePrefix: 'customers',
    personalData: true,
    headers: [
      'Name',
      'Phone',
      'Orders',
      'Lifetime Value',
      'Currency',
      'Last Order',
      'Other Currencies',
    ],
    async fetchPage({ db, ctx, search }, limit, offset) {
      // Same OR-across-name-and-phone shape as CustomersService, so the file
      // matches what the page was showing.
      const searchSql = search ? 'AND (c.name LIKE ? OR c.phone LIKE ?)' : '';
      const searchParams: QueryParam[] = search
        ? [`%${search}%`, `%${search}%`]
        : [];
      const rows = await db.query<RowDataPacket[]>(
        `SELECT c.id, c.name, c.phone,
                COUNT(o.id) AS orderCount,
                -- The value in the shop's own currency; what was spent in any other
                -- has a column of its own and is never added in.
                COALESCE(SUM(IF(o.currency = s.currency, o.total, 0)), 0) AS ltv,
                MAX(o.createdAt) AS lastOrderDate,
                IF(COUNT(o.id) = 0, NULL, s.currency) AS currency
           FROM customer c
           JOIN shop s ON s.id = c.shopId
           LEFT JOIN \`order\` o
             ON o.awaitingPayment = 0 AND o.customerId = c.id AND o.status <> 'cancelled'
          WHERE c.shopId = ? ${searchSql}
          GROUP BY c.id
          ORDER BY c.id
          LIMIT ? OFFSET ?`,
        [ctx.shopId, ...searchParams, limit, offset],
      );
      const spend = await spendPerCurrency(db, ctx.shopId, rows);
      return rows.map((r): unknown[] => [
        r.name,
        r.phone,
        Number(r.orderCount),
        toMajorUnitString(Number(r.ltv), r.currency as string | null),
        (r.currency as string | null) ?? '',
        isoOrEmpty(r.lastOrderDate),
        (spend.get(r.id as number) ?? [])
          .filter((amount) => !amount.startsWith(`${r.currency as string} `))
          .join('; '),
      ]);
    },
  },

  // CUS-1: the members of one saved segment, evaluated live. Name, email and phone
  // are customer-supplied text, so every text cell is formula-neutralised.
  'customer-segment': {
    roles: ['admin', 'manager', 'viewer'],
    filenamePrefix: 'customer-segment',
    personalData: true,
    headers: [
      'Name',
      'Phone',
      'Email',
      'Orders',
      'Spend (per currency)',
      'Last Order',
    ],
    async fetchPage({ db, ctx, segmentId }, limit, offset) {
      if (segmentId === undefined) {
        throw new BadRequestException('segmentId is required for this export');
      }
      // A segment of another shop is a 404 (loadSegmentPredicate is shop-scoped).
      const predicate = await loadSegmentPredicate(db, ctx.shopId, segmentId);
      const rows = await db.query<RowDataPacket[]>(
        `SELECT c.id, c.name, c.phone, c.email,
                (SELECT COUNT(*) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.customerId = c.id AND o.shopId = c.shopId AND o.status <> 'cancelled') AS orderCount,
                (SELECT MAX(o.createdAt) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.customerId = c.id AND o.shopId = c.shopId AND o.status <> 'cancelled') AS lastOrderDate
           FROM customer c
          WHERE c.shopId = ? AND ${predicate.sql}
          ORDER BY c.id
          LIMIT ? OFFSET ?`,
        [ctx.shopId, ...predicate.params, limit, offset],
      );
      const spend = await spendPerCurrency(db, ctx.shopId, rows);
      return rows.map((r): unknown[] => [
        neutraliseFormula(String(r.name)),
        neutralisePhone(String(r.phone)),
        r.email ? neutraliseFormula(String(r.email)) : '',
        Number(r.orderCount),
        (spend.get(r.id as number) ?? []).join('; '),
        isoOrEmpty(r.lastOrderDate),
      ]);
    },
  },

  orders: {
    roles: ['admin', 'manager', 'viewer', 'order_manager', 'branch'],
    filenamePrefix: 'orders',
    personalData: true,
    headers: [
      'Ref No',
      'Status',
      'Customer',
      'Type',
      'Payment Status',
      'Total',
      // A money column with no currency is only readable while every shop
      // shares one. Spreadsheets outlive that assumption.
      'Currency',
      'Channel',
      'Placed At',
    ],
    async fetchPage({ db, ctx, outletId }, limit, offset) {
      const outletSql = outletId !== undefined ? 'AND o.outletId = ?' : '';
      const outletParam = outletId !== undefined ? [outletId] : [];
      const rows = await db.query<RowDataPacket[]>(
        `SELECT o.id, o.shopOrderNumber, o.status, o.customerName, o.orderType,
                o.paymentStatus, o.total, o.currency, o.channel, o.createdAt
           FROM \`order\` o
          WHERE o.awaitingPayment = 0 AND o.shopId = ? ${outletSql}
          ORDER BY o.id DESC
          LIMIT ? OFFSET ?`,
        [ctx.shopId, ...outletParam, limit, offset],
      );
      return rows.map((r): unknown[] => [
        // The merchant's own order number, not the global id - see migration
        // 20260923130000. Exports are read by humans and pasted into
        // spreadsheets, so they carry the same number the admin shows.
        r.shopOrderNumber,
        r.status,
        r.customerName,
        r.orderType ?? '',
        r.paymentStatus,
        r.total,
        r.currency,
        r.channel ?? '',
        isoOrEmpty(r.createdAt),
      ]);
    },
  },

  // Ingredients, which is what the Inventory page actually lists. Stock is
  // summed across every outlet when no outlet is requested rather than being
  // silently taken from one - "Stock" on a multi-branch shop's export has to
  // mean the same thing as the page's "all branches" view.
  inventory: {
    roles: ['admin', 'manager', 'viewer', 'branch'],
    filenamePrefix: 'ingredients',
    headers: ['Name', 'Unit', 'Track Inventory', 'Stock'],
    async fetchPage({ db, ctx, outletId }, limit, offset) {
      const stockJoin =
        outletId !== undefined
          ? `LEFT JOIN outletingredientstock s
               ON s.ingredientId = i.id AND s.outletId = ?`
          : `LEFT JOIN outletingredientstock s ON s.ingredientId = i.id`;
      const params: QueryParam[] =
        outletId !== undefined
          ? [outletId, ctx.shopId, limit, offset]
          : [ctx.shopId, limit, offset];
      const rows = await db.query<RowDataPacket[]>(
        `SELECT i.name, i.unit, i.trackInventory,
                SUM(COALESCE(s.stockQuantity, 0)) AS stockQuantity,
                COUNT(s.ingredientId) AS stockRows
           FROM ingredient i
           ${stockJoin}
          WHERE i.shopId = ?
          GROUP BY i.id
          ORDER BY i.id
          LIMIT ? OFFSET ?`,
        params,
      );
      return rows.map((r): unknown[] => [
        r.name,
        r.unit,
        yesNo(r.trackInventory),
        // No stock row at all is "not stocked here", which is different from a
        // real zero - matching GET /products' own null-not-zero rule.
        Number(r.stockRows) === 0 ? '' : Number(r.stockQuantity),
      ]);
    },
  },

  'newsletter-subscribers': {
    roles: ['admin', 'manager', 'viewer'],
    filenamePrefix: 'newsletter-subscribers',
    personalData: true,
    headers: ['Email', 'Source', 'Subscribed'],
    async fetchPage({ db, ctx, search }, limit, offset) {
      const searchSql = search ? 'AND email LIKE ?' : '';
      const searchParams: QueryParam[] = search ? [`%${search}%`] : [];
      const rows = await db.query<RowDataPacket[]>(
        `SELECT email, source, createdAt
           FROM newslettersubscriber
          WHERE shopId = ? ${searchSql}
          ORDER BY id
          LIMIT ? OFFSET ?`,
        [ctx.shopId, ...searchParams, limit, offset],
      );
      return rows.map((r): unknown[] => [
        r.email,
        r.source,
        isoOrEmpty(r.createdAt),
      ]);
    },
  },

  // Variant-expanded, one row per variant, because this file IS the CSV import
  // format's round trip: headers come from PRODUCT_IMPORT_HEADERS itself rather
  // than a copy, so the two cannot drift, and products.e2e re-imports a file
  // this produces and asserts nothing changed.
  //
  // Collections and tags join with "; " (not a comma or a pipe) because that is
  // what the importer splits on.
  products: {
    roles: ['admin', 'manager', 'viewer'],
    filenamePrefix: 'products',
    headers: PRODUCT_IMPORT_HEADERS,
    async fetchPage({ db, ctx, outletId }, limit, offset) {
      // Pages over PRODUCTS and expands each into its variant rows, so a
      // product's variants can never be split across two pages - which would
      // corrupt the round trip by orphaning variants from their Handle.
      const products = await db.query<RowDataPacket[]>(
        `SELECT p.id, p.slug, p.name, p.description, p.sku, p.barcode, p.price,
                p.compareAtPrice, p.costPrice, p.status, p.trackInventory,
                p.chargeTax, p.vendor, p.productType, p.thumbnail
           FROM product p
          WHERE p.shopId = ? AND p.systemRole IS NULL
          ORDER BY p.id
          LIMIT ? OFFSET ?`,
        [ctx.shopId, limit, offset],
      );
      if (products.length === 0) return [];

      const ids = products.map((p) => p.id as number);
      const placeholders = ids.map(() => '?').join(', ');
      const stockSum = outletId !== undefined ? 'AND ois.outletId = ?' : '';
      const stockParams: QueryParam[] =
        outletId !== undefined ? [outletId] : [];

      const [
        variants,
        collections,
        tags,
        productStock,
        variantStock,
        arabic,
      ] =
        await Promise.all([
          db.query<RowDataPacket[]>(
            `SELECT v.id, v.productId, v.sku, v.price, v.compareAtPrice,
                    ov1.value AS optionValue1, ov2.value AS optionValue2,
                    ov3.value AS optionValue3
               FROM productvariant v
               LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
               LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
               LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
              WHERE v.productId IN (${placeholders})
              ORDER BY v.productId, v.id`,
            ids,
          ),
          db.query<RowDataPacket[]>(
            `SELECT pc.productId, c.name
               FROM productcollection pc
               JOIN collection c ON c.id = pc.collectionId
              WHERE pc.productId IN (${placeholders})
              ORDER BY pc.productId, c.name`,
            ids,
          ),
          db.query<RowDataPacket[]>(
            `SELECT pt.productId, t.name
               FROM producttag pt
               JOIN tag t ON t.id = pt.tagId
              WHERE pt.productId IN (${placeholders})
              ORDER BY pt.productId, t.name`,
            ids,
          ),
          // Stock lives on the SHADOW ingredient, never on product (see
          // "Stock" in CLAUDE.md). A simple product resolves
          // through ingredient.shadowProductId; a variant through
          // shadowVariantId. Summed across outlets when none is requested, so
          // the number means the same thing the "all branches" view shows.
          db.query<RowDataPacket[]>(
            `SELECT ing.shadowProductId AS productId,
                    SUM(ois.stockQuantity) AS stockQuantity
               FROM ingredient ing
               JOIN outletingredientstock ois ON ois.ingredientId = ing.id ${stockSum}
              WHERE ing.shadowProductId IN (${placeholders})
              GROUP BY ing.shadowProductId`,
            [...stockParams, ...ids],
          ),
          db.query<RowDataPacket[]>(
            `SELECT ing.shadowVariantId AS variantId,
                    SUM(ois.stockQuantity) AS stockQuantity
               FROM ingredient ing
               JOIN productvariant v ON v.id = ing.shadowVariantId
               JOIN outletingredientstock ois ON ois.ingredientId = ing.id ${stockSum}
              WHERE v.productId IN (${placeholders})
              GROUP BY ing.shadowVariantId`,
            [...stockParams, ...ids],
          ),
          db.query<RowDataPacket[]>(
            `SELECT entityId, field, value FROM contenttranslation
              WHERE shopId = ? AND entityType = 'product' AND field IN ('name', 'description')
                AND entityId IN (${placeholders})`,
            [ctx.shopId, ...ids],
          ),
        ]);
      const arabicOf = (id: number, field: string) =>
        (arabic.find((a) => a.entityId === id && a.field === field)?.value as
          | string
          | undefined) ?? '';

      const groupBy = <T extends RowDataPacket>(rows: T[], key: string) => {
        const map = new Map<number, T[]>();
        for (const r of rows) {
          const id = r[key] as number;
          const list = map.get(id);
          if (list) list.push(r);
          else map.set(id, [r]);
        }
        return map;
      };
      const variantsBy = groupBy(variants, 'productId');
      const collectionsBy = groupBy(collections, 'productId');
      const tagsBy = groupBy(tags, 'productId');
      const productStockBy = new Map(
        productStock.map((r) => [
          r.productId as number,
          Number(r.stockQuantity),
        ]),
      );
      const variantStockBy = new Map(
        variantStock.map((r) => [
          r.variantId as number,
          Number(r.stockQuantity),
        ]),
      );

      const out: unknown[][] = [];
      for (const p of products) {
        const id = p.id as number;
        const base: unknown[] = [
          p.slug,
          p.name,
          p.description ?? '',
          p.sku ?? '',
          p.barcode ?? '',
          p.price,
          p.compareAtPrice ?? '',
          p.costPrice ?? '',
          p.status,
          yesNo(p.trackInventory),
          yesNo(p.chargeTax),
          p.vendor ?? '',
          p.productType ?? '',
          p.thumbnail ?? '',
          (collectionsBy.get(id) ?? []).map((c) => c.name as string).join('; '),
          (tagsBy.get(id) ?? []).map((t) => t.name as string).join('; '),
        ];

        const productVariants = variantsBy.get(id) ?? [];
        if (productVariants.length === 0) {
          out.push([
            ...base,
            '',
            '',
            '',
            '',
            productStockBy.get(id) ?? '',
            arabicOf(id, 'name'),
            arabicOf(id, 'description'),
          ]);
          continue;
        }
        for (const v of productVariants) {
          const label = buildVariantLabel([
            v.optionValue1 as string | undefined,
            v.optionValue2 as string | undefined,
            v.optionValue3 as string | undefined,
          ]);
          out.push([
            ...base,
            label ?? '',
            v.sku ?? '',
            v.price ?? '',
            v.compareAtPrice ?? '',
            variantStockBy.get(v.id as number) ?? '',
            arabicOf(id, 'name'),
            arabicOf(id, 'description'),
          ]);
        }
      }
      return out;
    },
  },

  // Part A's margin report (A4). Uses orderitem.unitCost - the cost captured
  // at order time - and keeps that report's own null-not-zero rule: an
  // uncosted line is excluded from the money and counted in its own column,
  // never folded in as a zero.
  margin: {
    roles: ['admin', 'manager', 'viewer'],
    filenamePrefix: 'margin-by-product',
    headers: [
      'Product',
      'Revenue',
      'Cost',
      'Margin',
      'Margin %',
      'Currency',
      'Uncosted Lines',
    ],
    async fetchPage({ db, ctx, outletId }, limit, offset) {
      const outletSql = outletId !== undefined ? 'AND o.outletId = ?' : '';
      const outletParam = outletId !== undefined ? [outletId] : [];
      const rows = await db.query<RowDataPacket[]>(
        `SELECT oi.productName AS label,
                COALESCE(SUM(CASE WHEN ${COST_KNOWN_SQL}
                                  THEN oi.quantity * oi.priceAtPurchase END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN ${COST_KNOWN_SQL}
                                  THEN oi.quantity * oi.unitCost END), 0) AS cost,
                COALESCE(SUM(CASE WHEN ${COST_KNOWN_SQL} THEN 0 ELSE 1 END), 0) AS linesWithoutCost,
                -- One row per currency: two are never added together.
                o.currency AS currency
           FROM orderitem oi
           JOIN \`order\` o ON o.id = oi.orderId
          WHERE o.awaitingPayment = 0 AND o.shopId = ? ${outletSql}
          GROUP BY oi.productId, oi.productName, o.currency
          ORDER BY oi.productId, oi.productName, o.currency
          LIMIT ? OFFSET ?`,
        [ctx.shopId, ...outletParam, limit, offset],
      );
      return rows.map((r): unknown[] => {
        const revenue = Number(r.revenue);
        const cost = Number(r.cost);
        const margin = revenue - cost;
        const currency = r.currency as string | null;
        return [
          r.label,
          toMajorUnitString(revenue, currency),
          toMajorUnitString(cost, currency),
          toMajorUnitString(margin, currency),
          // Blank, not 0, when nothing costed sold: "0%" and "nothing to
          // measure" are different answers.
          revenue > 0 ? ((margin / revenue) * 100).toFixed(1) : '',
          currency ?? '',
          Number(r.linesWithoutCost),
        ];
      });
    },
  },

  // MKT-14: orders and revenue by source / medium / campaign. Same query as the
  // on-screen report (reports/attribution-report.ts), one currency per row.
  attribution: {
    roles: ['admin', 'manager', 'viewer'],
    filenamePrefix: 'attribution',
    headers: ['Source', 'Medium', 'Campaign', 'Orders', 'Revenue', 'Currency'],
    async fetchPage(
      { db, ctx, outletId, dateFrom, dateTo, model },
      limit,
      offset,
    ) {
      const rows = await queryAttributionRows(
        db,
        { shopId: ctx.shopId, outletId, dateFrom, dateTo, model },
        limit,
        offset,
      );
      return rows.map((r): unknown[] => [
        // source / medium / campaign come from a visitor's own URL (utm_*), so
        // they are attacker-controlled text headed for a merchant's spreadsheet.
        neutraliseFormula(r.source),
        neutraliseFormula(r.medium),
        neutraliseFormula(r.campaign),
        r.orders,
        toMajorUnitString(r.revenue, r.currency),
        r.currency,
      ]);
    },
  },
};

export const EXPORT_KINDS = Object.keys(EXPORT_DEFINITIONS);
