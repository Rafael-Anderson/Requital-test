import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import { emailAssetUrl } from '../common/email-asset-url';
import { ProductReadService } from '../products/product-read.service';
import { NOON_COUNTRY_CURRENCY, type NoonCountry } from './noon-config';
import {
  NoonApiClient,
  NoonApiError,
  type NoonPriceItem,
  type NoonSession,
  type NoonStockItem,
} from './noon-api.client';
import { NoonConnectionsService } from './noon-connections.service';
import { noonPrice, noonQty, reviewStatusFrom } from './noon-mapping';

const BATCH = 100;
const SKU_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface NoonProductRow {
  id: number;
  shopId: number;
  productId: number;
  variantId: number | null;
  partnerSku: string;
  enabled: boolean | number;
  categoryCode: string | null;
  brand: string | null;
  barcode: string | null;
  attributes: Record<string, string> | null;
  skuParent: string | null;
  reviewStatus: string | null;
  rejectionReasons: string[] | null;
  lastPushedAt: Date | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
  lastPushedPrice: Record<
    string,
    { price: string; msrp: string | null }
  > | null;
  lastPushedStock: Record<string, number> | null;
}

export interface SaveListingDto {
  enabled: boolean;
  categoryCode?: string | null;
  brand?: string | null;
  attributes?: Record<string, string>;
  items: {
    variantId: number | null;
    partnerSku: string;
    barcode?: string | null;
  }[];
}

// "Sell on noon": products, review status, prices and stock. Every outbound call
// goes through NoonConnectionsService.session(), which is null when anything is
// off, so a disabled shop or platform makes zero calls. A noon failure never
// blocks a local save; it is recorded on the row and in the sync log.
@Injectable()
export class NoonCatalogService {
  private readonly categoryCache = new Map<
    string,
    { at: number; value: unknown }
  >();

  constructor(
    private readonly db: DatabaseService,
    private readonly api: NoonApiClient,
    private readonly connections: NoonConnectionsService,
    private readonly read: ProductReadService,
    private readonly audit: AuditLogService,
  ) {}

  private async loadProduct(shopId: number, productId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, slug, sku, barcode, systemRole FROM product WHERE id = ? AND shopId = ?`,
      [productId, shopId],
    );
    if (!rows[0] || rows[0].systemRole)
      throw new NotFoundException('Product not found');
    return rows[0];
  }

  async listing(ctx: TenantContext, productId: number) {
    await this.connections.assertAvailable(ctx.shopId);
    await this.loadProduct(ctx.shopId, productId);
    const rows = await this.db.query<(NoonProductRow & RowDataPacket)[]>(
      `SELECT * FROM noonproduct WHERE shopId = ? AND productId = ? ORDER BY variantKey`,
      [ctx.shopId, productId],
    );
    return rows.map((r) => this.toResponse(r));
  }

  toResponse(r: NoonProductRow) {
    return {
      variantId: r.variantId,
      partnerSku: r.partnerSku,
      enabled: !!r.enabled,
      categoryCode: r.categoryCode,
      brand: r.brand,
      barcode: r.barcode,
      attributes: r.attributes ?? {},
      skuParent: r.skuParent,
      reviewStatus: r.reviewStatus,
      rejectionReasons: r.rejectionReasons ?? [],
      lastPushedAt: r.lastPushedAt,
      lastCheckedAt: r.lastCheckedAt,
      lastError: r.lastError,
    };
  }

  // Saves the local listing. Variants are checked against THIS product (and the
  // product against THIS shop); partner SKUs are unique per shop. The same SKU
  // also becomes the order-import mapping (channelitemmapping, provider noon).
  async saveListing(
    ctx: TenantContext,
    productId: number,
    dto: SaveListingDto,
  ) {
    await this.connections.assertAvailable(ctx.shopId);
    await this.loadProduct(ctx.shopId, productId);
    if (
      !Array.isArray(dto.items) ||
      dto.items.length === 0 ||
      dto.items.length > 100
    ) {
      throw new BadRequestException(
        'Add a partner SKU for the product or each variant (at most 100)',
      );
    }
    const variantIds = dto.items
      .map((i) => i.variantId)
      .filter((v): v is number => v !== null);
    if (variantIds.length > 0) {
      const ok = await this.db.query<RowDataPacket[]>(
        `SELECT id FROM productvariant WHERE productId = ? AND id IN (${variantIds.map(() => '?').join(', ')})`,
        [productId, ...variantIds],
      );
      if (ok.length !== new Set(variantIds).size)
        throw new BadRequestException(
          'A variant does not belong to this product',
        );
    }
    const skus = new Set<string>();
    for (const i of dto.items) {
      const sku = String(i.partnerSku ?? '').trim();
      if (!SKU_RE.test(sku)) {
        throw new BadRequestException(
          'A partner SKU may use letters, digits, dot, dash and underscore (at most 64)',
        );
      }
      if (skus.has(sku.toLowerCase()))
        throw new BadRequestException(`Partner SKU ${sku} is used twice`);
      skus.add(sku.toLowerCase());
      if (i.barcode && !/^[0-9]{8,14}$/.test(i.barcode)) {
        throw new BadRequestException('A barcode is 8 to 14 digits');
      }
    }
    const attributes: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto.attributes ?? {})) {
      if (!/^[A-Za-z0-9_.-]{1,100}$/.test(k)) continue;
      const val = String(v ?? '').trim();
      if (val) attributes[k] = val.slice(0, 2000);
    }
    try {
      await this.db.transaction(async (conn) => {
        // Rows of this product that are no longer listed are removed.
        const keep = dto.items.map((i) => i.variantId ?? 0);
        await conn.query(
          `DELETE FROM noonproduct WHERE shopId = ? AND productId = ? AND variantKey NOT IN (${keep.map(() => '?').join(', ')})`,
          [ctx.shopId, productId, ...keep],
        );
        await conn.query(
          `DELETE FROM channelitemmapping WHERE shopId = ? AND provider = 'noon' AND productId = ?`,
          [ctx.shopId, productId],
        );
        for (const i of dto.items) {
          const sku = i.partnerSku.trim();
          await conn.query(
            `INSERT INTO noonproduct (shopId, productId, variantId, variantKey, partnerSku, enabled, categoryCode, brand, barcode, attributes, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE partnerSku = VALUES(partnerSku), enabled = VALUES(enabled),
               categoryCode = VALUES(categoryCode), brand = VALUES(brand), barcode = VALUES(barcode),
               attributes = VALUES(attributes), updatedAt = VALUES(updatedAt)`,
            [
              ctx.shopId,
              productId,
              i.variantId,
              i.variantId ?? 0,
              sku,
              dto.enabled ? 1 : 0,
              dto.categoryCode?.trim().slice(0, 128) || null,
              dto.brand?.trim().slice(0, 191) || null,
              i.barcode || null,
              JSON.stringify(attributes),
              new Date(),
            ],
          );
          if (dto.enabled) {
            await conn.query(
              `INSERT INTO channelitemmapping (shopId, provider, externalItemId, productId, variantId, externalName)
               VALUES (?, 'noon', ?, ?, ?, NULL)`,
              [ctx.shopId, sku, productId, i.variantId],
            );
          }
        }
      });
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictException(
          'Another product already uses one of these partner SKUs',
        );
      throw e;
    }
    await this.audit.logCtx(ctx, {
      action: 'noon.listing_saved',
      entityType: 'product',
      entityId: productId,
      after: {
        enabled: dto.enabled,
        skus: dto.items.map((i) => i.partnerSku),
        categoryCode: dto.categoryCode ?? null,
      },
    });
    return this.listing(ctx, productId);
  }

  async categories(ctx: TenantContext, query: string) {
    const s = await this.requireSession(ctx.shopId);
    const key = `${ctx.shopId}:cats:${query}`;
    return this.cached(key, () =>
      this.api.listCategories(s, query ? { search: query.slice(0, 100) } : {}),
    );
  }

  async categoryAttributes(ctx: TenantContext, categoryCode: string) {
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(categoryCode))
      throw new BadRequestException('Unknown category');
    const s = await this.requireSession(ctx.shopId);
    return this.cached(`${ctx.shopId}:attrs:${categoryCode}`, () =>
      this.api.listCategoryAttributes(s, categoryCode),
    );
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.categoryCache.get(key);
    if (hit && Date.now() - hit.at < 60 * 60_000) return hit.value as T;
    const value = await load();
    this.categoryCache.set(key, { at: Date.now(), value });
    return value;
  }

  private async requireSession(shopId: number): Promise<NoonSession> {
    await this.connections.assertAvailable(shopId);
    const s = await this.connections.session(shopId);
    if (!s)
      throw new ConflictException(
        'noon is not connected, or is paused. Check Integrations > noon.',
      );
    return s;
  }

  // UpsertProduct for one product (all its listed SKUs). Images are sent as
  // absolute https URLs; noon fetches them.
  async pushProduct(ctx: TenantContext, productId: number) {
    const s = await this.requireSession(ctx.shopId);
    const product = await this.loadProduct(ctx.shopId, productId);
    const rows = await this.db.query<(NoonProductRow & RowDataPacket)[]>(
      `SELECT * FROM noonproduct WHERE shopId = ? AND productId = ? AND enabled = 1 ORDER BY variantKey`,
      [ctx.shopId, productId],
    );
    if (rows.length === 0)
      throw new BadRequestException(
        'Turn on "Sell on noon" and add a partner SKU first',
      );
    const first = rows[0];
    if (!first.categoryCode)
      throw new BadRequestException('Choose a noon category first');
    if (!first.brand)
      throw new BadRequestException('Enter the brand noon should show');
    const images = await this.db.query<RowDataPacket[]>(
      `SELECT url FROM productimage WHERE productId = ? ORDER BY \`order\` ASC LIMIT 10`,
      [productId],
    );
    const variants = await this.db.query<RowDataPacket[]>(
      `SELECT v.id, ov1.value AS v1, ov2.value AS v2, ov3.value AS v3
         FROM productvariant v
         LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
         LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
         LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
        WHERE v.productId = ?`,
      [productId],
    );
    const variantLabel = new Map(
      variants.map((v) => [
        v.id as number,
        [v.v1, v.v2, v.v3].filter(Boolean).join(' / '),
      ]),
    );
    const attributes: Record<
      string,
      { values: { value: string; language: string }[] }
    > = {};
    for (const [k, v] of Object.entries(first.attributes ?? {})) {
      attributes[k] = { values: [{ value: v, language: 'en' }] };
    }
    attributes.product_title ??= {
      values: [{ value: String(product.name), language: 'en' }],
    };
    const body = {
      skus: rows.map((r) => ({
        partner_sku: r.partnerSku,
        ...(r.variantId
          ? { size: variantLabel.get(r.variantId) || undefined }
          : {}),
        ...(r.barcode ? { barcode: r.barcode } : {}),
      })),
      brand: first.brand,
      category: first.categoryCode,
      images: images
        .map((im) => emailAssetUrl(String(im.url)))
        .filter((u): u is string => !!u && u.startsWith('https://'))
        .map((url, i) => ({ url, sort: i + 1 })),
      attributes,
    };
    try {
      const res = await this.api.upsertProduct(s, body);
      const skuParent =
        typeof res.sku_parent === 'string' ? res.sku_parent.slice(0, 64) : null;
      await this.db.execute(
        `UPDATE noonproduct SET skuParent = COALESCE(?, skuParent), reviewStatus = 'pending', lastPushedAt = ?, lastError = NULL, updatedAt = ?
          WHERE shopId = ? AND productId = ? AND enabled = 1`,
        [skuParent, new Date(), new Date(), ctx.shopId, productId],
      );
      await this.connections.log(
        ctx.shopId,
        'product',
        true,
        `product ${productId}`,
        rows.length,
      );
    } catch (e) {
      await this.failProduct(ctx.shopId, productId, e);
      throw new ConflictException(
        e instanceof NoonApiError
          ? `noon did not accept the product: ${e.message}`
          : 'noon did not accept the product',
      );
    }
    return this.listing(ctx, productId);
  }

  private async failProduct(shopId: number, productId: number, e: unknown) {
    const msg = e instanceof NoonApiError ? e.message : 'Unexpected error';
    await this.db.execute(
      `UPDATE noonproduct SET lastError = ?, updatedAt = ? WHERE shopId = ? AND productId = ?`,
      [msg.slice(0, 500), new Date(), shopId, productId],
    );
    await this.connections.log(
      shopId,
      'product',
      false,
      `product ${productId}: ${msg}`,
      null,
      e instanceof NoonApiError ? e.httpStatus : null,
    );
    await this.connections.recordFailure(shopId, e);
  }

  async bulkSend(ctx: TenantContext, productIds: number[]) {
    const results: { productId: number; ok: boolean; error?: string }[] = [];
    for (const id of productIds.slice(0, 50)) {
      try {
        await this.pushProduct(ctx, id);
        results.push({ productId: id, ok: true });
      } catch (e) {
        results.push({
          productId: id,
          ok: false,
          error: e instanceof Error ? e.message : 'failed',
        });
      }
    }
    return { results };
  }

  // GetContent: review status and rejection reasons, per product.
  async refreshReview(ctx: TenantContext, productId: number) {
    const s = await this.requireSession(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT skuParent FROM noonproduct WHERE shopId = ? AND productId = ? AND skuParent IS NOT NULL`,
      [ctx.shopId, productId],
    );
    for (const r of rows) {
      try {
        const content = await this.api.getContent(s, r.skuParent as string);
        const { status, reasons } = reviewStatusFrom(content);
        await this.db.execute(
          `UPDATE noonproduct SET reviewStatus = ?, rejectionReasons = ?, lastCheckedAt = ?, updatedAt = ?
            WHERE shopId = ? AND productId = ? AND skuParent = ?`,
          [
            status,
            JSON.stringify(reasons),
            new Date(),
            new Date(),
            ctx.shopId,
            productId,
            String(r.skuParent),
          ],
        );
      } catch (e) {
        await this.failProduct(ctx.shopId, productId, e);
      }
    }
    return this.listing(ctx, productId);
  }

  // Prices: Requital price (compare-at as msrp) plus the country's markup, only
  // for countries whose currency equals the shop's (never converted; another
  // currency is skipped and logged). Only changes are sent, 100 per call.
  async syncPrices(
    shopId: number,
    force = false,
  ): Promise<{ sent: number; skipped: string | null }> {
    const s = await this.connections.session(shopId);
    if (!s) return { sent: 0, skipped: 'not connected' };
    const conn = await this.connections.find(shopId);
    const shop = await this.db.query<RowDataPacket[]>(
      `SELECT currency FROM shop WHERE id = ?`,
      [shopId],
    );
    const shopCurrency = String(shop[0]?.currency ?? 'AED');
    const countries = (conn?.countries ?? ['ae']).filter(
      (c) => NOON_COUNTRY_CURRENCY[c as NoonCountry] === shopCurrency,
    ) as NoonCountry[];
    if (countries.length === 0) {
      await this.connections.log(
        shopId,
        'price',
        false,
        `no noon country sells in ${shopCurrency}`,
      );
      return { sent: 0, skipped: 'currency' };
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT np.id, np.partnerSku, np.lastPushedPrice, p.price AS pPrice, p.compareAtPrice AS pCompare,
              v.price AS vPrice, v.compareAtPrice AS vCompare
         FROM noonproduct np
         JOIN product p ON p.id = np.productId AND p.shopId = np.shopId
         LEFT JOIN productvariant v ON v.id = np.variantId AND v.productId = np.productId
        WHERE np.shopId = ? AND np.enabled = 1 AND (np.variantId IS NULL OR v.id IS NOT NULL)`,
      [shopId],
    );
    const items: NoonPriceItem[] = [];
    const next = new Map<
      number,
      Record<string, { price: string; msrp: string | null }>
    >();
    for (const r of rows) {
      const last =
        (r.lastPushedPrice as Record<
          string,
          { price: string; msrp: string | null }
        > | null) ?? {};
      const out: Record<string, { price: string; msrp: string | null }> = {
        ...last,
      };
      for (const c of countries) {
        const p = noonPrice(
          String(r.vPrice ?? r.pPrice),
          r.vPrice != null
            ? (r.vCompare as string | null)
            : (r.pCompare as string | null),
          conn?.priceMarkup?.[c] ?? 0,
          shopCurrency,
        );
        if (!p) continue;
        if (!force && last[c]?.price === p.price && last[c]?.msrp === p.msrp)
          continue;
        items.push({
          partner_sku: r.partnerSku as string,
          country_code: c,
          price: Number(p.price),
          msrp: p.msrp === null ? null : Number(p.msrp),
          is_active: true,
        });
        out[c] = p;
      }
      next.set(r.id as number, out);
    }
    let sent = 0;
    for (let i = 0; i < items.length; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      try {
        await this.api.upsertPricing(s, chunk);
        sent += chunk.length;
      } catch (e) {
        await this.connections.log(
          shopId,
          'price',
          false,
          e instanceof NoonApiError ? e.message : 'failed',
          chunk.length,
          e instanceof NoonApiError ? e.httpStatus : null,
        );
        await this.connections.recordFailure(shopId, e);
        return { sent, skipped: 'error' };
      }
    }
    for (const [id, v] of next) {
      await this.db.execute(
        `UPDATE noonproduct SET lastPushedPrice = ? WHERE id = ? AND shopId = ?`,
        [JSON.stringify(v), id, shopId],
      );
    }
    await this.db.execute(
      `UPDATE noonconnection SET lastPriceSyncAt = ? WHERE shopId = ?`,
      [new Date(), shopId],
    );
    if (items.length > 0)
      await this.connections.log(shopId, 'price', true, null, sent);
    return { sent, skipped: null };
  }

  // Stock: each mapped warehouse gets its outlet's sellable quantity (recipe
  // products resolved through ingredient stock), minus the safety buffer, as an
  // ABSOLUTE number. Untracked products are not sent (noon would sell
  // unlimited); they are listed in the log. `reconcile` re-reads noon's own
  // numbers and resends any that differ.
  async syncStock(
    shopId: number,
    opts: { force?: boolean; reconcile?: boolean } = {},
  ) {
    const s = await this.connections.session(shopId);
    if (!s) return { sent: 0, skipped: 'not connected' as string | null };
    const conn = await this.connections.find(shopId);
    const buffer = conn?.stockBuffer ?? 0;
    const warehouses = await this.db.query<RowDataPacket[]>(
      `SELECT warehouseCode, outletId FROM noonwarehouse WHERE shopId = ? AND outletId IS NOT NULL`,
      [shopId],
    );
    const listed = await this.db.query<(NoonProductRow & RowDataPacket)[]>(
      `SELECT * FROM noonproduct WHERE shopId = ? AND enabled = 1`,
      [shopId],
    );
    if (warehouses.length === 0 || listed.length === 0)
      return { sent: 0, skipped: null };
    const productIds = [...new Set(listed.map((r) => r.productId))];
    const items: NoonStockItem[] = [];
    const nextStock = new Map<number, Record<string, number>>();
    let untracked = 0;
    for (const w of warehouses) {
      const outletId = w.outletId as number;
      const code = w.warehouseCode as string;
      const loaded = await this.read.loadProductsWithRelations(
        productIds,
        outletId,
      );
      let noonQtyBySku = new Map<string, number>();
      if (opts.reconcile) {
        try {
          const res = await this.api.getStock(s, {
            warehouse_code: code,
            partner_skus: listed.map((r) => r.partnerSku),
          });
          noonQtyBySku = new Map(
            (res.items ?? []).map((i) => [
              String(i.partner_sku),
              Number(i.qty),
            ]),
          );
        } catch (e) {
          await this.connections.log(
            shopId,
            'stock',
            false,
            `reconcile read: ${e instanceof NoonApiError ? e.message : 'failed'}`,
          );
          await this.connections.recordFailure(shopId, e);
          return { sent: 0, skipped: 'error' };
        }
      }
      for (const r of listed) {
        const p = loaded.get(r.productId);
        if (!p) continue;
        const resp = this.read.toResponse(p) as {
          trackInventory?: boolean;
          stockQuantity: number | null;
          variants?: { id: number; stockQuantity: number | null }[];
        };
        const raw = r.variantId
          ? ((resp.variants ?? []).find((v) => v.id === r.variantId)
              ?.stockQuantity ?? null)
          : resp.stockQuantity;
        const qty = noonQty(resp.trackInventory !== false ? raw : null, buffer);
        if (qty === null) {
          untracked++;
          continue;
        }
        const last = r.lastPushedStock?.[code];
        const differsOnNoon =
          opts.reconcile &&
          noonQtyBySku.has(r.partnerSku) &&
          noonQtyBySku.get(r.partnerSku) !== qty;
        if (!opts.force && !differsOnNoon && last === qty) continue;
        items.push({ warehouse_code: code, partner_sku: r.partnerSku, qty });
        const rec = nextStock.get(r.id) ?? { ...(r.lastPushedStock ?? {}) };
        rec[code] = qty;
        nextStock.set(r.id, rec);
      }
    }
    let sent = 0;
    for (let i = 0; i < items.length; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      try {
        const res = await this.api.updateStock(s, chunk);
        // A per-item status can be non-OK inside an HTTP 200.
        const bad = (res.items ?? []).filter(
          (it) => it.status && !/ok|success/i.test(String(it.status)),
        );
        for (const b of bad) {
          const row = listed.find((r) => r.partnerSku === b.partner_sku);
          if (row) nextStock.delete(row.id);
        }
        sent += chunk.length - bad.length;
        if (bad.length)
          await this.connections.log(
            shopId,
            'stock',
            false,
            `${bad.length} item(s) refused by noon`,
            bad.length,
          );
      } catch (e) {
        await this.connections.log(
          shopId,
          'stock',
          false,
          e instanceof NoonApiError ? e.message : 'failed',
          chunk.length,
          e instanceof NoonApiError ? e.httpStatus : null,
        );
        await this.connections.recordFailure(shopId, e);
        return { sent, skipped: 'error' };
      }
    }
    for (const [id, v] of nextStock) {
      await this.db.execute(
        `UPDATE noonproduct SET lastPushedStock = ? WHERE id = ? AND shopId = ?`,
        [JSON.stringify(v), id, shopId],
      );
    }
    await this.db.execute(
      `UPDATE noonconnection SET lastStockSyncAt = ?${opts.reconcile ? ', lastStockReconcileAt = ?' : ''} WHERE shopId = ?`,
      opts.reconcile ? [new Date(), new Date(), shopId] : [new Date(), shopId],
    );
    if (items.length > 0 || untracked > 0) {
      await this.connections.log(
        shopId,
        'stock',
        true,
        untracked ? `${untracked} untracked item(s) not sent` : null,
        sent,
      );
    }
    return { sent, skipped: null };
  }

  async productTable(ctx: TenantContext) {
    await this.connections.assertAvailable(ctx.shopId);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT np.productId, p.name, np.variantId, np.partnerSku, np.enabled, np.reviewStatus, np.rejectionReasons,
              np.lastPushedAt, np.lastError
         FROM noonproduct np JOIN product p ON p.id = np.productId AND p.shopId = np.shopId
        WHERE np.shopId = ? ORDER BY p.name, np.variantKey LIMIT 500`,
      [ctx.shopId],
    );
    return rows.map((r) => ({
      productId: r.productId as number,
      name: r.name as string,
      variantId: (r.variantId as number | null) ?? null,
      partnerSku: r.partnerSku as string,
      enabled: !!r.enabled,
      reviewStatus: (r.reviewStatus as string | null) ?? null,
      rejectionReasons: (r.rejectionReasons as string[] | null) ?? [],
      lastPushedAt: r.lastPushedAt as Date | null,
      lastError: (r.lastError as string | null) ?? null,
    }));
  }
}
