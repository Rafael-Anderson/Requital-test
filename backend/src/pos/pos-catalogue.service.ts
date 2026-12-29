import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { ProductsService } from '../products/products.service';
import { CollectionRulesService } from '../collections/collection-rules.service';
import { buildVariantLabel } from '../products/variant-generator';
import type { TenantContext } from '../common/tenant-context';
import { PosAccessService } from './pos-access.service';
import { PosChoicesService } from './pos-choices.service';
import { PosPriceListsService } from './pos-price-lists.service';

// More than this and the till says to use the search on the product pages instead of
// sending a list a cheap tablet cannot hold.
export const MAX_TILL_PRODUCTS = 5000;

interface Wanted {
  productId: number;
  variantId?: number;
  quantity: number;
}

// What the tiles show. Prices come from the same function that prices an order; the till
// shows them and never sends one back.
@Injectable()
export class PosCatalogueService {
  constructor(
    private readonly db: DatabaseService,
    private readonly products: ProductsService,
    private readonly collectionRules: CollectionRulesService,
    private readonly access: PosAccessService,
    private readonly choices: PosChoicesService,
    private readonly priceLists: PosPriceListsService,
  ) {}

  async list(ctx: TenantContext, requestedOutletId?: number) {
    const outletId = await this.access.outlet(ctx, requestedOutletId);
    const [list, priceLists] = await Promise.all([
      this.build(ctx.shopId, outletId),
      this.priceLists.forTill(ctx),
    ]);
    return { ...list, priceLists };
  }

  // Also for guests, who see less of it. `only`: some products.
  async build(shopId: number, outletId: number, only?: number[]) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, thumbnail, sku, barcode, trackInventory, continueSellingOutOfStock
         FROM product
        WHERE shopId = ? AND status = 'Available' AND isGiftCard = 0 AND systemRole IS NULL${only ? ` AND id IN (${only.map(() => '?').join(', ')})` : ''}
        ORDER BY name LIMIT ?`,
      [shopId, ...(only ?? []), MAX_TILL_PRODUCTS + 1],
    );
    const tooMany = rows.length > MAX_TILL_PRODUCTS;
    const list = rows.slice(0, MAX_TILL_PRODUCTS);
    const ids = list.map((p) => p.id as number);
    if (!ids.length)
      return {
        outletId,
        products: [],
        categories: [],
        choices: [],
        tooMany: false,
      };
    const marks = ids.map(() => '?').join(', ');
    const [variants, stock, manual, automated, collections] = await Promise.all(
      [
        this.db.query<RowDataPacket[]>(
          `SELECT v.id, v.productId, v.sku, v.barcode, ov1.value AS o1, ov2.value AS o2, ov3.value AS o3
             FROM productvariant v
             LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
             LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
             LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
            WHERE v.productId IN (${marks})
              AND EXISTS (SELECT 1 FROM productoption po WHERE po.productId = v.productId)
            ORDER BY v.productId, v.\`order\`, v.id`,
          ids,
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT COALESCE(ing.shadowProductId, v.productId) AS productId, ing.shadowVariantId AS variantId, COALESCE(s.stockQuantity, 0) AS stock
             FROM ingredient ing
             LEFT JOIN productvariant v ON v.id = ing.shadowVariantId
             LEFT JOIN outletingredientstock s ON s.ingredientId = ing.id AND s.outletId = ?
            WHERE ing.shopId = ? AND ing.trackInventory = 1
              AND (ing.shadowProductId IN (${marks}) OR v.productId IN (${marks}))`,
          [outletId, shopId, ...ids, ...ids],
        ),
        this.db.query<RowDataPacket[]>(
          `SELECT productId, collectionId FROM productcollection WHERE productId IN (${marks})`,
          ids,
        ),
        this.collectionRules.automatedCollectionIdsByProduct(shopId, ids),
        this.db.query<RowDataPacket[]>(
          `SELECT id, name FROM collection WHERE shopId = ? ORDER BY displayOrder, name`,
          [shopId],
        ),
      ],
    );
    const variantsOf = new Map<number, RowDataPacket[]>();
    for (const v of variants) {
      const own = variantsOf.get(v.productId as number);
      if (own) own.push(v);
      else variantsOf.set(v.productId as number, [v]);
    }
    const wanted = list.flatMap((p): Wanted[] => {
      const own = variantsOf.get(p.id as number);
      return own
        ? own.map((v) => ({
            productId: p.id as number,
            variantId: v.id as number,
            quantity: 1,
          }))
        : [{ productId: p.id as number, quantity: 1 }];
    });
    const priced = await this.priceEach(shopId, wanted);
    const id = (productId: number, variantId?: number | null) =>
      `${productId}:${variantId ?? ''}`;
    const price = new Map(
      wanted.map((w, i) => [id(w.productId, w.variantId), priced[i]]),
    );
    const stockOf = new Map(
      stock.map((s) => [
        id(s.productId as number, s.variantId as number | null),
        Number(s.stock),
      ]),
    );
    const inCategories = new Map<number, Set<number>>();
    const put = (productId: number, collectionId: number) => {
      const set = inCategories.get(productId) ?? new Set<number>();
      set.add(collectionId);
      inCategories.set(productId, set);
    };
    for (const m of manual)
      put(m.productId as number, m.collectionId as number);
    for (const [productId, collectionIds] of automated)
      collectionIds.forEach((c) => put(productId, c));
    const used = new Set([...inCategories.values()].flatMap((s) => [...s]));

    const products = list.flatMap((p) => {
      const productId = p.id as number;
      const own = variantsOf.get(productId);
      const plain = price.get(id(productId));
      if (!own && !plain) return [];
      // Counted, and not allowed below zero: the only stock worth showing.
      const counted = Boolean(p.trackInventory) && !p.continueSellingOutOfStock;
      return [
        {
          id: productId,
          name: p.name as string,
          image: (p.thumbnail as string) || null,
          sku: (p.sku as string) || null,
          barcode: (p.barcode as string | null) || null,
          categories: [...(inCategories.get(productId) ?? [])],
          price: plain?.price ?? null,
          wasPrice: plain?.wasPrice ?? null,
          stock: counted && !own ? (stockOf.get(id(productId)) ?? null) : null,
          variants: (own ?? []).flatMap((v) => {
            const cost = price.get(id(productId, v.id as number));
            if (!cost) return [];
            return [
              {
                id: v.id as number,
                label: buildVariantLabel([
                  v.o1 as string | undefined,
                  v.o2 as string | undefined,
                  v.o3 as string | undefined,
                ]),
                sku: (v.sku as string | null) || null,
                barcode: (v.barcode as string | null) || null,
                price: cost.price,
                wasPrice: cost.wasPrice,
                stock: counted
                  ? (stockOf.get(id(productId, v.id as number)) ?? null)
                  : null,
              },
            ];
          }),
        },
      ];
    });
    const choices = await this.choices.groups(shopId);
    return {
      outletId,
      products: products.map((p) => ({
        ...p,
        choices: choices
          .filter((g) => g.productIds.includes(p.id))
          .map((g) => g.id),
      })),
      choices: choices
        .filter((g) => g.productIds.length)
        .map((g) => ({
          id: g.id,
          name: g.name,
          min: g.minPick,
          max: g.maxPick,
          choices: g.choices
            .filter((c) => c.available)
            .map((c) => ({ id: c.id, name: c.label, price: c.extraPrice })),
        })),
      categories: collections
        .filter((c) => used.has(c.id as number))
        .map((c) => ({ id: c.id as number, name: c.name as string })),
      tooMany,
    };
  }

  // One wrongly set-up product must not empty the whole till.
  private async priceEach(
    shopId: number,
    wanted: Wanted[],
  ): Promise<({ price: string; wasPrice: string | null } | null)[]> {
    const shape = (
      r: Awaited<ReturnType<ProductsService['resolveOrderItems']>>[number],
    ) => ({
      price: r.price,
      wasPrice: r.autoDiscountAmount
        ? String(Number(r.price) + Number(r.autoDiscountAmount))
        : null,
    });
    try {
      return (await this.products.resolveOrderItems(shopId, wanted)).map(shape);
    } catch {
      const out: ({ price: string; wasPrice: string | null } | null)[] = [];
      for (const w of wanted) {
        try {
          const [r] = await this.products.resolveOrderItems(shopId, [w]);
          out.push(shape(r));
        } catch {
          out.push(null);
        }
      }
      return out;
    }
  }
}
