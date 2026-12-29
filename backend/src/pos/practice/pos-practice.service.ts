import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type {
  PoolConnection,
  ResultSetHeader,
  RowDataPacket,
} from 'mysql2/promise';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { CollectionRulesService } from '../../collections/collection-rules.service';
import {
  minorUnitDecimals,
  roundMoney,
} from '../../common/currency-minor-units';
import type { TenantContext } from '../../common/tenant-context';
import { DatabaseService } from '../../database/database.service';
import { isDuplicateKeyError } from '../../database/mysql-errors';
import { PosAccessService } from '../pos-access.service';
import { MAX_TILL_PRODUCTS } from '../pos-catalogue.service';
import { SAMPLES, type Sample } from './practice-samples';

export const PRACTICE_KINDS = ['own', 'restaurant', 'counter'] as const;
export type PracticeKind = (typeof PRACTICE_KINDS)[number];

type Row = Record<string, unknown>;
type Ids = Map<number, number>;
type Reader = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;

const CHUNK = 500;

// Practice mode. The practice of a shop is a hidden shop of its own (shop.practiceOfShopId)
// with one branch: copies of the shop's products, or a sample. PracticeGuard lets staff
// into it. Every query in this app is scoped by shop, so nothing done there can reach the
// real stock, orders, order numbers, customers, kitchen or cash.
@Injectable()
export class PosPracticeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly rules: CollectionRulesService,
    private readonly auditLog: AuditLogService,
  ) {}

  async state(ctx: TenantContext) {
    await this.access.assertOn(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT practiceKind, createdAt FROM shop WHERE practiceOfShopId = ?`,
      [ctx.shopId],
    );
    return {
      kind: (rows[0]?.practiceKind as PracticeKind | undefined) ?? null,
      since: (rows[0]?.createdAt as Date | undefined) ?? null,
      mayManage: this.mayManage(ctx),
    };
  }

  private mayManage(ctx: TenantContext) {
    return ['admin', 'manager', 'branch'].includes(ctx.role);
  }
  private assertManages(ctx: TenantContext) {
    if (!this.mayManage(ctx))
      throw new ForbiddenException('Ask a manager to set up practice mode');
  }

  async start(ctx: TenantContext, kind: PracticeKind, requested?: number) {
    this.assertManages(ctx);
    const outletId = await this.access.outlet(ctx, requested);
    const categories =
      kind === 'own' ? await this.categoriesOf(ctx.shopId) : [];
    try {
      await this.db.transaction(async (conn) => {
        const read: Reader = async (sql, params) =>
          (await conn.query<RowDataPacket[]>(sql, params))[0];
        const [[shop], [outlet]] = [
          await read(`SELECT * FROM shop WHERE id = ?`, [ctx.shopId]),
          await read(`SELECT * FROM outlet WHERE id = ? AND shopId = ?`, [
            outletId,
            ctx.shopId,
          ]),
        ];
        const sample = kind === 'own' ? null : SAMPLES[kind];
        // The unique key on practiceOfShopId is what makes a second start fail.
        const [practiceId] = await insert(conn, 'shop', [
          {
            name: sample ? sample.shop : shop.name,
            displayName: sample ? null : shop.displayName,
            // No web address looks like this, and nobody can guess it.
            subdomain: `~practice-${randomBytes(16).toString('hex')}`,
            practiceOfShopId: ctx.shopId,
            practiceKind: kind,
            published: 0,
            ...only(shop, [
              'currency',
              'country',
              'countryCode',
              'timezone',
              'logoUrl',
              'taxRate',
              'taxInclusive',
              'taxOnDelivery',
              'taxDisplayText',
              'autoDeductIngredientStock',
            ]),
            deliveryPaymentCardOnline: 0,
            pickupPaymentCardOnline: 0,
          },
        ]);
        await insert(conn, 'shopfeatureoverride', [
          { shopId: practiceId, featureKey: 'point_of_sale', enabled: 1 },
        ]);
        const [branch] = await insert(conn, 'outlet', [
          {
            shopId: practiceId,
            name: sample ? 'Practice branch' : outlet.name,
            regionId: outlet.regionId,
            active: 1,
          },
        ]);
        const to = { shopId: practiceId, outletId: branch };
        const from = { shopId: ctx.shopId, outletId };
        const taxes = await this.copy(conn, read, 'taxclass', from, to);
        if (sample) await this.fill(conn, sample, to, shop.currency as string);
        else await this.copyShop(conn, read, from, to, taxes, categories);
        await this.giveCredit(conn, practiceId, shop.currency as string);
      });
    } catch (err) {
      if (isDuplicateKeyError(err))
        throw new ConflictException({
          statusCode: 409,
          code: 'practice_exists',
          message: 'Practice mode is already set up. Clear it first.',
        });
      throw err;
    }
    await this.auditLog.logCtx(ctx, {
      action: 'pos.practice_started',
      entityType: 'shop',
      entityId: ctx.shopId,
      after: { kind },
    });
    return this.state(ctx);
  }

  // A gift card and a customer with store credit, so both can be tried as payment.
  private async giveCredit(
    conn: PoolConnection,
    shopId: number,
    currency: string,
  ) {
    await insert(conn, 'giftcard', [
      {
        shopId,
        code: `TRY-${randomBytes(6).toString('hex').toUpperCase()}`,
        initialValue: 200,
        remainingBalance: 200,
        currency,
        updatedAt: new Date(),
      },
    ]);
    const [customerId] = await insert(conn, 'customer', [
      { shopId, name: 'Practice Customer', phone: '0500000000' },
    ]);
    await insert(conn, 'storecreditentry', [
      { shopId, customerId, currency, amount: 50, entryType: 'grant' },
    ]);
  }

  // Everything of the practice goes, and only of the practice: the id is looked up by the
  // shop it belongs to, and again in the last statement.
  async clear(ctx: TenantContext) {
    this.assertManages(ctx);
    await this.access.assertOn(ctx.shopId);
    const gone = await this.db.transaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM shop WHERE practiceOfShopId = ? FOR UPDATE`,
        [ctx.shopId],
      );
      const id = rows[0]?.id as number | undefined;
      if (!id) return false;
      // What the database will not remove together with the shop, children first.
      for (const sql of [
        `DELETE FROM storecreditentry WHERE shopId = ?`,
        `DELETE FROM loyaltyentry WHERE shopId = ?`,
        `DELETE r FROM orderreturn r JOIN \`order\` o ON o.id = r.orderId WHERE o.shopId = ?`,
        `DELETE FROM \`order\` WHERE shopId = ?`,
        `DELETE FROM draftorder WHERE shopId = ?`,
        `DELETE FROM postab WHERE shopId = ?`,
        `DELETE v FROM productvariant v JOIN product p ON p.id = v.productId WHERE p.shopId = ?`,
        `DELETE FROM product WHERE shopId = ?`,
      ])
        await conn.query(sql, [id]);
      await conn.query(
        `UPDATE collection SET parentCollectionId = NULL WHERE shopId = ?`,
        [id],
      );
      await conn.query(
        `DELETE FROM shop WHERE id = ? AND practiceOfShopId = ?`,
        [id, ctx.shopId],
      );
      return true;
    });
    if (gone)
      await this.auditLog.logCtx(ctx, {
        action: 'pos.practice_cleared',
        entityType: 'shop',
        entityId: ctx.shopId,
      });
    return this.state(ctx);
  }

  // Which product is in which collection, the ones with rules too: in practice they are
  // plain lists.
  private async categoriesOf(shopId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE shopId = ? AND status = 'Available' AND isGiftCard = 0
          AND systemRole IS NULL ORDER BY name LIMIT ${MAX_TILL_PRODUCTS}`,
      [shopId],
    );
    const ids = rows.map((r) => r.id as number);
    if (!ids.length) return [];
    const [manual, automated] = await Promise.all([
      this.db.query<RowDataPacket[]>(
        `SELECT pc.productId, pc.collectionId FROM productcollection pc JOIN product p ON p.id = pc.productId
          WHERE p.shopId = ?`,
        [shopId],
      ),
      this.rules.automatedCollectionIdsByProduct(shopId, ids),
    ]);
    const seen = new Map<string, Row>();
    const put = (productId: number, collectionId: number) =>
      seen.set(`${productId}:${collectionId}`, { productId, collectionId });
    manual.forEach((m) => put(m.productId as number, m.collectionId as number));
    for (const [productId, list] of automated)
      list.forEach((c) => put(productId, c));
    return [...seen.values()];
  }

  // Rows of a table with a shopId, copied to the practice. Answers old id -> new id.
  private async copy(
    conn: PoolConnection,
    read: Reader,
    table: string,
    from: { shopId: number },
    to: { shopId: number },
    more: {
      where?: string;
      params?: unknown[];
      order?: string;
      keep?: (r: Row) => boolean;
      change?: (r: Row) => Row;
    } = {},
  ): Promise<Ids> {
    const found = await read(
      `SELECT * FROM \`${table}\` WHERE shopId = ?${more.where ? ` AND ${more.where}` : ''} ORDER BY ${more.order ?? 'id'}`,
      [from.shopId, ...(more.params ?? [])],
    );
    const rows = more.keep ? found.filter(more.keep) : found;
    const ids = await insert(
      conn,
      table,
      rows.map((r) => ({
        ...without(r, 'id'),
        shopId: to.shopId,
        ...more.change?.(r),
      })),
    );
    return new Map(rows.map((r, i) => [r.id as number, ids[i]]));
  }

  // Rows that hang on copied ones: every column in `links` is pointed at the copy, and a
  // row whose first link was not copied stays behind.
  private async copyLinked(
    conn: PoolConnection,
    table: string,
    rows: Row[],
    links: Record<string, Ids>,
    change: Row = {},
  ): Promise<Ids> {
    const names = Object.keys(links);
    const kept = rows.filter((r) => links[names[0]].has(r[names[0]] as number));
    const ids = await insert(
      conn,
      table,
      kept.map((r) => ({
        ...without(r, 'id'),
        ...Object.fromEntries(
          names.map((n) => [n, links[n].get(r[n] as number) ?? null]),
        ),
        ...change,
      })),
    );
    return new Map(kept.map((r, i) => [r.id as number, ids[i]]));
  }

  private async copyShop(
    conn: PoolConnection,
    read: Reader,
    from: { shopId: number; outletId: number },
    to: { shopId: number; outletId: number },
    taxes: Ids,
    categories: Row[],
  ) {
    const now = new Date();
    const products = await this.copy(conn, read, 'product', from, to, {
      where: `status = 'Available' AND isGiftCard = 0 AND systemRole IS NULL`,
      order: `name LIMIT ${MAX_TILL_PRODUCTS}`,
      change: (r) => ({
        brandId: null,
        taxClassId: taxes.get(r.taxClassId as number) ?? null,
      }),
    });
    const of = (table: string) =>
      read(
        `SELECT x.* FROM ${table} x JOIN product p ON p.id = x.productId WHERE p.shopId = ? ORDER BY x.id`,
        [from.shopId],
      );
    const options = await this.copyLinked(
      conn,
      'productoption',
      await of('productoption'),
      { productId: products },
    );
    const values = await this.copyLinked(
      conn,
      'productoptionvalue',
      await read(
        `SELECT v.* FROM productoptionvalue v JOIN productoption o ON o.id = v.optionId JOIN product p ON p.id = o.productId
          WHERE p.shopId = ? ORDER BY v.id`,
        [from.shopId],
      ),
      { optionId: options },
    );
    const variants = await this.copyLinked(
      conn,
      'productvariant',
      await of('productvariant'),
      {
        productId: products,
        optionValue1Id: values,
        optionValue2Id: values,
        optionValue3Id: values,
      },
      { imageId: null },
    );
    const collections = await this.copy(conn, read, 'collection', from, to, {
      change: () => ({ parentCollectionId: null, collectionType: 'manual' }),
    });
    await this.copyLinked(conn, 'productcollection', categories, {
      productId: products,
      collectionId: collections,
    });

    // Stock: the plain things a recipe uses, and the hidden one behind each product.
    const ingredients = await this.copy(conn, read, 'ingredient', from, to, {
      keep: (r) =>
        (r.shadowProductId === null ||
          products.has(r.shadowProductId as number)) &&
        (r.shadowVariantId === null ||
          variants.has(r.shadowVariantId as number)),
      change: (r) => ({
        categoryId: null,
        shadowProductId: products.get(r.shadowProductId as number) ?? null,
        shadowVariantId: variants.get(r.shadowVariantId as number) ?? null,
      }),
    });
    await this.copyLinked(
      conn,
      'productingredient',
      await of('productingredient'),
      {
        productId: products,
        ingredientId: ingredients,
        variantId: variants,
      },
      { shopId: to.shopId, updatedAt: now },
    );
    await this.copyLinked(
      conn,
      'outletingredientstock',
      await read(
        `SELECT s.* FROM outletingredientstock s JOIN outlet o ON o.id = s.outletId WHERE s.outletId = ? AND o.shopId = ?`,
        [from.outletId, from.shopId],
      ),
      { ingredientId: ingredients },
      { outletId: to.outletId },
    );

    const discounts = await this.copy(conn, read, 'discount', from, to, {
      where: 'active = 1',
      change: () => ({ timesUsed: 0, updatedAt: now }),
    });
    for (const [table, column, ids] of [
      ['discountproduct', 'productId', products],
      ['discountcollection', 'collectionId', collections],
    ] as const)
      await this.copyLinked(
        conn,
        table,
        (
          await read(
            `SELECT x.* FROM ${table} x JOIN discount d ON d.id = x.discountId WHERE d.shopId = ?`,
            [from.shopId],
          )
        ).filter((r) => ids.has(r[column] as number)),
        { discountId: discounts, [column]: ids },
      );

    const groups = await this.copy(conn, read, 'poschoicegroup', from, to);
    const inGroups = (table: string) =>
      read(
        `SELECT x.* FROM ${table} x JOIN poschoicegroup g ON g.id = x.groupId WHERE g.shopId = ?`,
        [from.shopId],
      );
    // A choice that is a product nobody can sell now stays out.
    await this.copyLinked(
      conn,
      'poschoice',
      (await inGroups('poschoice')).filter(
        (r) => r.productId === null || products.has(r.productId as number),
      ),
      { groupId: groups, productId: products, variantId: variants },
    );
    await this.copyLinked(
      conn,
      'poschoiceproduct',
      (await inGroups('poschoiceproduct')).filter((r) =>
        products.has(r.productId as number),
      ),
      { groupId: groups, productId: products },
    );

    const lists = await this.copy(conn, read, 'pospricelist', from, to);
    await this.copyLinked(
      conn,
      'pospricelistprice',
      (
        await read(
          `SELECT x.* FROM pospricelistprice x JOIN pospricelist l ON l.id = x.priceListId WHERE l.shopId = ?`,
          [from.shopId],
        )
      ).filter((r) => products.has(r.productId as number)),
      { priceListId: lists, productId: products, variantId: variants },
    );

    const stations = await this.copy(conn, read, 'posstation', from, to, {
      where: 'removedAt IS NULL',
    });
    await this.copyLinked(
      conn,
      'posstationcollection',
      await read(
        `SELECT x.* FROM posstationcollection x JOIN posstation s ON s.id = x.stationId WHERE s.shopId = ?`,
        [from.shopId],
      ),
      { stationId: stations, collectionId: collections },
    );
    const here = {
      where: 'outletId = ? AND removedAt IS NULL',
      params: [from.outletId],
    };
    const floors = await this.copy(conn, read, 'posfloor', from, to, {
      ...here,
      change: () => ({ outletId: to.outletId }),
    });
    await this.copy(conn, read, 'postable', from, to, {
      ...here,
      keep: (r) => floors.has(r.floorId as number),
      change: (r) => ({
        outletId: to.outletId,
        floorId: floors.get(r.floorId as number),
        guestToken: null,
      }),
    });
    await this.copy(conn, read, 'postill', from, to, {
      where: 'outletId = ? AND active = 1',
      params: [from.outletId],
      change: () => ({ outletId: to.outletId }),
    });
    const settings = await read(`SELECT * FROM possetting WHERE shopId = ?`, [
      from.shopId,
    ]);
    // Guests cannot reach a practice, so nothing asks for them there.
    await insert(
      conn,
      'possetting',
      settings.map((s) => ({
        ...s,
        shopId: to.shopId,
        guestOrders: 'off',
        kioskOn: 0,
        kitchenOrders: 'none',
      })),
    );
  }

  private async fill(
    conn: PoolConnection,
    sample: Sample,
    to: { shopId: number; outletId: number },
    currency: string,
  ) {
    const { shopId, outletId } = to;
    const now = new Date();
    const worth = minorUnitDecimals(currency) === 3 ? 0.1 : 1;
    const price = (n: number) => roundMoney(n * worth, currency);
    const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const stations = await insert(
      conn,
      'posstation',
      sample.stations.map((s, i) => ({
        shopId,
        name: s.name,
        takesRest: s.takesRest,
        sortOrder: i,
      })),
    );
    const collections = await insert(
      conn,
      'collection',
      sample.categories.map((c, i) => ({
        shopId,
        name: c.name,
        slug: slug(c.name),
        displayOrder: i,
      })),
    );
    await insert(
      conn,
      'posstationcollection',
      sample.categories.flatMap((c, i) => {
        const at = sample.stations.findIndex((s) => s.name === c.station);
        return at < 0
          ? []
          : [{ stationId: stations[at], collectionId: collections[i] }];
      }),
    );
    const goods = sample.categories.flatMap((c, i) =>
      c.products.map((p) => ({ ...p, collectionId: collections[i] })),
    );
    const productIds = await insert(
      conn,
      'product',
      goods.map((p, i) => ({
        shopId,
        name: p.name,
        price: price(p.price),
        sku: `SAMPLE-${i + 1}`,
        slug: slug(p.name),
        thumbnail: '',
        status: 'Available',
        trackInventory: p.stock !== undefined,
      })),
    );
    const byName = new Map(goods.map((p, i) => [p.name, productIds[i]]));
    await insert(
      conn,
      'productcollection',
      goods.map((p, i) => ({
        productId: productIds[i],
        collectionId: p.collectionId,
      })),
    );
    for (const [i, p] of goods.entries()) {
      const productId = productIds[i];
      let shadows: Row[] = [{ shadowProductId: productId }];
      if (p.options) {
        const [optionId] = await insert(conn, 'productoption', [
          { productId, name: p.options.name, order: 0 },
        ]);
        const values = await insert(
          conn,
          'productoptionvalue',
          p.options.values.map((value, order) => ({ optionId, value, order })),
        );
        const variants = await insert(
          conn,
          'productvariant',
          values.map((v, order) => ({
            productId,
            optionValue1Id: v,
            order,
            // The bigger ones cost a little more.
            price: price(p.price + order * 4),
          })),
        );
        shadows = variants.map((v) => ({ shadowVariantId: v }));
      }
      const ingredients = await insert(
        conn,
        'ingredient',
        shadows.map((s) => ({
          shopId,
          name: p.name,
          unit: 'unit',
          trackInventory: p.stock !== undefined,
          ...s,
        })),
      );
      await insert(
        conn,
        'productingredient',
        ingredients.map((ingredientId, n) => ({
          shopId,
          productId,
          variantId: shadows[n].shadowVariantId ?? null,
          ingredientId,
          quantityPerUnit: 1,
          updatedAt: now,
        })),
      );
      if (p.stock !== undefined)
        await insert(
          conn,
          'outletingredientstock',
          ingredients.map((ingredientId) => ({
            outletId,
            ingredientId,
            stockQuantity: p.stock,
          })),
        );
    }
    const groups = await insert(
      conn,
      'poschoicegroup',
      sample.choices.map((g, i) => ({
        shopId,
        name: g.name,
        minPick: g.min,
        maxPick: g.max,
        sortOrder: i,
      })),
    );
    await insert(
      conn,
      'poschoice',
      sample.choices.flatMap((g, i) =>
        g.choices.map((c, sortOrder) => ({
          groupId: groups[i],
          productId: c.product ? byName.get(c.product) : null,
          name: c.product ? null : c.name,
          extraPrice: price(c.extra ?? 0),
          sortOrder,
        })),
      ),
    );
    await insert(
      conn,
      'poschoiceproduct',
      sample.choices.flatMap((g, i) =>
        g.of.map((name) => ({
          groupId: groups[i],
          productId: byName.get(name),
        })),
      ),
    );
    const floors = await insert(
      conn,
      'posfloor',
      sample.floors.map((f, sortOrder) => ({
        shopId,
        outletId,
        name: f.name,
        sortOrder,
      })),
    );
    await insert(
      conn,
      'postable',
      sample.floors.flatMap((f, i) =>
        f.tables.map((t) => ({ shopId, outletId, floorId: floors[i], ...t })),
      ),
    );
    await insert(conn, 'possetting', [{ shopId, ...sample.settings }]);
  }
}

const without = (row: Row, key: string): Row => {
  const { [key]: gone, ...rest } = row;
  void gone;
  return rest;
};
const only = (row: Row, keys: string[]): Row =>
  Object.fromEntries(keys.map((k) => [k, row[k]]));

const plain = (v: unknown) =>
  v !== null && typeof v === 'object' && !(v instanceof Date)
    ? JSON.stringify(v)
    : (v ?? null);

// Many rows with the same columns. Their ids follow each other from the first one:
// MySQL promises that for one insert with a known number of rows.
async function insert(
  conn: PoolConnection,
  table: string,
  rows: Row[],
): Promise<number[]> {
  const ids: number[] = [];
  for (let at = 0; at < rows.length; at += CHUNK) {
    const part = rows.slice(at, at + CHUNK);
    const columns = Object.keys(part[0]);
    const [res] = await conn.query<ResultSetHeader>(
      `INSERT INTO \`${table}\` (${columns.map((c) => `\`${c}\``).join(', ')}) VALUES ?`,
      [part.map((r) => columns.map((c) => plain(r[c])))],
    );
    part.forEach((_, i) => ids.push(res.insertId + i));
  }
  return ids;
}
