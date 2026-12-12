import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { PublicService } from '../public/public.service';
import { DiscountsService } from '../discounts/discounts.service';
import { CollectionRulesService } from '../collections/collection-rules.service';
import { publicProductSql } from '../public/public-visibility';
import {
  resolveCanonicalOrigin,
  storefrontUrl,
} from '../common/storefront-url';
import { emailAssetUrl } from '../common/email-asset-url';
import { minorUnitDecimals, roundMoney } from '../common/currency-minor-units';
import type { ShopRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
  FEED_FOOTER,
  GIFT_CARD_CATEGORY,
  LIMITS,
  feedHeader,
  isAbsoluteHttps,
  itemXml,
  money,
  plainText,
  productTypeValues,
  truncate,
  validGtin,
  validateItem,
  type FeedItem,
} from './google-feed-xml';

// Products are read in pages of this many, and each page's XML is written out
// before the next is read, so a large catalogue never sits in memory at once.
const PAGE = 200;
const CACHE_TTL_MS = 60 * 60 * 1000;
// A body larger than this is streamed every time instead of being cached.
const MAX_CACHED_BYTES = 20 * 1024 * 1024;
const MAX_CACHED_SHOPS = 200;

export interface ExcludedProduct {
  productId: number;
  name: string;
  reason: string;
}

interface Built {
  key: string;
  builtAt: number;
  chunks: string[] | null;
  itemCount: number;
  excluded: ExcludedProduct[];
  warnings: { id: string; problems: string[] }[];
}

type PublicProduct = Awaited<
  ReturnType<PublicService['getProductsByIds']>
>[number] &
  Record<string, unknown>;

function sha(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

// The storefront's rule: untracked, sold when out of stock, no stock row
// (recipe products), or stock above zero.
function available(
  p: { trackInventory?: unknown; continueSellingOutOfStock?: unknown },
  stock: number | null,
): boolean {
  if (!p.trackInventory || p.continueSellingOutOfStock) return true;
  return stock === null || stock > 0;
}

@Injectable()
export class MerchantFeedService {
  private readonly cache = new Map<number, Built>();

  constructor(
    private readonly db: DatabaseService,
    private readonly publicService: PublicService,
    private readonly discounts: DiscountsService,
    private readonly collectionRules: CollectionRulesService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ---- public -----------------------------------------------------------

  // Unknown, unpublished or suspended shop, or a wrong token: 404 (never says
  // which). The token compare is constant time.
  async resolveForFeed(shopSlug: string, token: string | undefined) {
    let shop: ShopRow;
    try {
      shop = await this.publicService.resolvePublicShop(shopSlug);
    } catch {
      throw new NotFoundException('Not found');
    }
    if (!shop.published || shop.suspendedAt) {
      throw new NotFoundException('Not found');
    }
    const expected = (shop as ShopRow & { merchantFeedToken?: string | null })
      .merchantFeedToken;
    if (expected) {
      const a = Buffer.from(sha(expected));
      const b = Buffer.from(sha(token ?? ''));
      if (!timingSafeEqual(a, b)) throw new NotFoundException('Not found');
    }
    return shop;
  }

  // Writes the feed through `write`. Served from the cache when the catalogue
  // has not changed and the copy is under an hour old.
  async stream(
    shop: ShopRow,
    write: (chunk: string) => void,
  ): Promise<{ etag: string | null }> {
    const key = await this.fingerprint(shop);
    const hit = this.cache.get(shop.id);
    if (
      hit &&
      hit.key === key &&
      hit.chunks &&
      Date.now() - hit.builtAt < CACHE_TTL_MS
    ) {
      for (const c of hit.chunks) write(c);
      return { etag: `"${sha(key).slice(0, 27)}"` };
    }
    const built = await this.build(shop, key, write);
    this.remember(shop.id, built);
    return { etag: built.chunks ? `"${sha(key).slice(0, 27)}"` : null };
  }

  async etagIfFresh(shop: ShopRow): Promise<string | null> {
    const hit = this.cache.get(shop.id);
    if (!hit?.chunks || Date.now() - hit.builtAt >= CACHE_TTL_MS) return null;
    const key = await this.fingerprint(shop);
    return hit.key === key ? `"${sha(key).slice(0, 27)}"` : null;
  }

  // ---- admin ------------------------------------------------------------

  async status(ctx: TenantContext) {
    const shop = await this.shopRow(ctx.shopId);
    const hit = this.cache.get(shop.id);
    const built =
      hit && Date.now() - hit.builtAt < CACHE_TTL_MS
        ? hit
        : await this.buildFresh(shop);
    return {
      feedUrl: this.feedUrl(shop),
      tokenRequired: !!shop.merchantFeedToken,
      published: !!shop.published,
      currency: shop.currency,
      itemCount: built.itemCount,
      lastGeneratedAt: new Date(built.builtAt).toISOString(),
      excluded: [...built.excluded, ...(await this.unpublished(shop.id))],
    };
  }

  // "Validate feed": rebuilds now and checks every item against Google's
  // required attributes.
  async validate(ctx: TenantContext) {
    const shop = await this.shopRow(ctx.shopId);
    this.cache.delete(shop.id);
    const built = await this.buildFresh(shop);
    return {
      itemCount: built.itemCount,
      lastGeneratedAt: new Date(built.builtAt).toISOString(),
      problems: built.warnings,
      ok: built.warnings.length === 0 && built.itemCount > 0,
      shopProblems: [
        ...(shop.published
          ? []
          : ['The shop is not published: Google cannot fetch the feed.']),
        ...(built.itemCount === 0 ? ['The feed has no items.'] : []),
      ],
    };
  }

  async setTokenRequired(ctx: TenantContext, required: boolean) {
    const token = required ? randomBytes(16).toString('hex') : null;
    await this.db.execute(
      `UPDATE shop SET merchantFeedToken = ? WHERE id = ?`,
      [token, ctx.shopId],
    );
    await this.auditLog.log(
      { shopId: ctx.shopId, actorUserId: ctx.userId },
      {
        action: 'merchant_feed.token_changed',
        entityType: 'shop',
        entityId: ctx.shopId,
        after: { tokenRequired: required },
      },
    );
    this.cache.delete(ctx.shopId);
    return this.status(ctx);
  }

  // ---- internals --------------------------------------------------------

  private async shopRow(shopId: number) {
    const rows = await this.db.query<
      (ShopRow & { merchantFeedToken: string | null } & RowDataPacket)[]
    >(`SELECT * FROM shop WHERE id = ?`, [shopId]);
    if (!rows[0]) throw new NotFoundException('Shop not found');
    return rows[0];
  }

  feedUrl(shop: ShopRow & { merchantFeedToken?: string | null }): string {
    const base = storefrontUrl(shop, '/feeds/google-merchant.xml');
    return shop.merchantFeedToken
      ? `${base}?token=${shop.merchantFeedToken}`
      : base;
  }

  private remember(shopId: number, built: Built) {
    this.cache.delete(shopId);
    if (this.cache.size >= MAX_CACHED_SHOPS) {
      const oldest: IteratorResult<number> = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(shopId, built);
  }

  private async buildFresh(shop: ShopRow): Promise<Built> {
    const key = await this.fingerprint(shop);
    const built = await this.build(shop, key, () => undefined);
    this.remember(shop.id, built);
    return built;
  }

  // Everything that can change an item: products, variants, images, stock,
  // auto discounts, delivery zone fees, tax classes and the shop's own
  // name, host, currency and tax mode.
  private async fingerprint(shop: ShopRow): Promise<string> {
    const id = shop.id;
    const [row] = await this.db.query<RowDataPacket[]>(
      `SELECT
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, slug, status, name, price, IFNULL(compareAtPrice,''), IFNULL(brandId,''), IFNULL(taxClassId,''), trackInventory, continueSellingOutOfStock, IFNULL(barcode,''), CRC32(IFNULL(description,'')), thumbnail))), 0)) FROM product WHERE shopId = ?) AS p,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', v.id, IFNULL(v.price,''), IFNULL(v.compareAtPrice,''), IFNULL(v.barcode,''), IFNULL(v.imageId,'')))), 0)) FROM productvariant v JOIN product p ON p.id = v.productId WHERE p.shopId = ?) AS v,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', pi.productId, pi.url, pi.\`order\`))), 0)) FROM productimage pi JOIN product p ON p.id = pi.productId WHERE p.shopId = ?) AS i,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', s.outletId, s.ingredientId, s.stockQuantity))), 0)) FROM outletingredientstock s JOIN outlet o ON o.id = s.outletId WHERE o.shopId = ?) AS s,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, value, type, active, IFNULL(startsAt,''), IFNULL(endsAt,'')))), 0)) FROM discount WHERE shopId = ? AND discountType = 'auto') AS d,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', z.id, z.fee, z.isActive))), 0)) FROM deliveryzone z JOIN outlet o ON o.id = z.outletId WHERE o.shopId = ?) AS z,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', id, rate, isDefault))), 0)) FROM taxclass WHERE shopId = ?) AS t,
        (SELECT CONCAT(COUNT(*), ':', IFNULL(SUM(CRC32(CONCAT_WS('|', pc.productId, pc.collectionId))), 0)) FROM productcollection pc JOIN product p ON p.id = pc.productId WHERE p.shopId = ?) AS pc`,
      [id, id, id, id, id, id, id, id],
    );
    // Auto discounts start and end by the clock: the hour bucket rebuilds.
    const hour = Math.floor(Date.now() / CACHE_TTL_MS);
    return [
      resolveCanonicalOrigin(shop),
      shop.displayName,
      shop.name,
      shop.currency,
      shop.taxInclusive,
      shop.taxRate,
      row?.p,
      row?.v,
      row?.i,
      row?.s,
      row?.d,
      row?.z,
      row?.t,
      row?.pc,
      hour,
    ].join('#');
  }

  // Each variant's stock summed over every outlet of the shop (its shadow
  // ingredient, as the storefront reads it); NULL = no stock row anywhere,
  // which the storefront treats as available.
  private async variantStock(
    shopId: number,
    productIds: number[],
  ): Promise<Map<number, number | null>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT ing.shadowVariantId AS variantId, SUM(ois.stockQuantity) AS qty
         FROM ingredient ing
         JOIN productvariant v ON v.id = ing.shadowVariantId
         LEFT JOIN outletingredientstock ois ON ois.ingredientId = ing.id
        WHERE ing.shopId = ? AND v.productId IN (${productIds.map(() => '?').join(',')})
        GROUP BY ing.shadowVariantId`,
      [shopId, ...productIds],
    );
    return new Map(
      rows.map((r) => [
        r.variantId as number,
        r.qty === null ? null : Number(r.qty),
      ]),
    );
  }

  private async unpublished(shopId: number): Promise<ExcludedProduct[]> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, status FROM product
        WHERE shopId = ? AND NOT (${publicProductSql()}) AND systemRole IS NULL
        ORDER BY id LIMIT 500`,
      [shopId],
    );
    return rows.map((r) => ({
      productId: r.id as number,
      name: r.name as string,
      reason: `Not published (status ${r.status as string})`,
    }));
  }

  // The flat delivery fee, when every active zone of the shop charges the
  // same; otherwise no shipping is sent (it is optional for the UAE).
  private async flatShippingFee(shopId: number): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT DISTINCT z.fee FROM deliveryzone z JOIN outlet o ON o.id = z.outletId
        WHERE o.shopId = ? AND z.isActive = 1 AND o.active = 1 AND o.deliveryEnabled = 1`,
      [shopId],
    );
    return rows.length === 1 ? (rows[0].fee as string) : null;
  }

  private async build(
    shop: ShopRow,
    key: string,
    write: (chunk: string) => void,
  ): Promise<Built> {
    const currency = shop.currency;
    const decimals = minorUnitDecimals(currency);
    const origin = resolveCanonicalOrigin(shop);
    const shopName = (shop.displayName || shop.name || '').trim();
    const chunks: string[] | null = [];
    let bytes = 0;
    let keep = true;
    const out = (s: string) => {
      write(s);
      if (keep) {
        bytes += s.length;
        if (bytes > MAX_CACHED_BYTES) keep = false;
        else chunks.push(s);
      }
    };
    out(feedHeader(shopName, origin));

    const autoDiscounts = await this.discounts.listActiveAutoDiscounts(shop.id);
    const discountRows = autoDiscounts.length
      ? await this.db.query<RowDataPacket[]>(
          `SELECT id, startsAt, endsAt FROM discount WHERE shopId = ? AND id IN (${autoDiscounts.map(() => '?').join(',')})`,
          [shop.id, ...autoDiscounts.map((d) => d.id)],
        )
      : [];
    const dates = new Map(
      discountRows.map((r) => [
        r.id as number,
        {
          startsAt: r.startsAt as Date | null,
          endsAt: r.endsAt as Date | null,
        },
      ]),
    );
    const fee = await this.flatShippingFee(shop.id);
    const shipping =
      fee !== null && shop.countryCode
        ? {
            country: shop.countryCode,
            price: money(roundMoney(Number(fee), currency), currency, decimals),
          }
        : null;

    const idRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE shopId = ? AND ${publicProductSql()} AND systemRole IS NULL ORDER BY id`,
      [shop.id],
    );
    const ids = idRows.map((r) => r.id as number);
    const excluded: ExcludedProduct[] = [];
    const warnings: { id: string; problems: string[] }[] = [];
    let itemCount = 0;

    for (let i = 0; i < ids.length; i += PAGE) {
      const pageIds = ids.slice(i, i + PAGE);
      const [products, automated, variantStock] = await Promise.all([
        this.publicService.getProductsByIds(shop.id, pageIds, {
          aggregateStock: true,
        }),
        this.collectionRules.automatedCollectionIdsByProduct(shop.id, pageIds),
        this.variantStock(shop.id, pageIds),
      ]);
      for (const raw of products) {
        const p = raw as PublicProduct;
        const items = this.itemsFor(shop, p, {
          currency,
          decimals,
          shopName,
          shipping,
          autoDiscounts,
          dates,
          automatedCollectionIds: automated.get(p.id as number) ?? [],
          variantStock,
          excluded,
        });
        for (const item of items) {
          const problems = validateItem(item);
          if (problems.length) warnings.push({ id: item.id, problems });
          out(itemXml(item));
          itemCount++;
        }
      }
    }
    out(FEED_FOOTER);
    return {
      key,
      builtAt: Date.now(),
      chunks: keep ? chunks : null,
      itemCount,
      excluded,
      warnings,
    };
  }

  private itemsFor(
    shop: ShopRow,
    p: PublicProduct,
    o: {
      currency: string;
      decimals: number;
      shopName: string;
      shipping: FeedItem['shipping'];
      autoDiscounts: Awaited<
        ReturnType<DiscountsService['listActiveAutoDiscounts']>
      >;
      dates: Map<number, { startsAt: Date | null; endsAt: Date | null }>;
      automatedCollectionIds: number[];
      variantStock: Map<number, number | null>;
      excluded: ExcludedProduct[];
    },
  ): FeedItem[] {
    const productId = p.id as number;
    const name = (typeof p.name === 'string' ? p.name : '').trim();
    const exclude = (reason: string) => {
      o.excluded.push({ productId, name, reason });
      return [];
    };
    const images = [
      ...(p.thumbnail ? [p.thumbnail as string] : []),
      ...((p.images as { url: string }[] | undefined) ?? []).map((x) => x.url),
    ]
      .map((u) => emailAssetUrl(u))
      .filter((u): u is string => isAbsoluteHttps(u));
    const uniqueImages = [...new Set(images)];
    if (uniqueImages.length === 0) return exclude('No image');
    const isGiftCard = !!p.isGiftCard;
    const collections =
      (p.collections as {
        id: number;
        name: string;
        displayOrder?: number;
        parentCollectionId?: number | null;
      }[]) ?? [];
    const collectionIds = [
      ...collections.map((c) => c.id),
      ...o.automatedCollectionIds,
    ];
    const productTypes = productTypeValues(collections);
    const description =
      plainText(p.description as string | null, LIMITS.description) ||
      plainText(p.metaDescription as string | null, LIMITS.description) ||
      name;
    const brand =
      ((p.brand as { name?: string } | null)?.name ?? '').trim() ||
      o.shopName ||
      null;
    const link = storefrontUrl(shop, `/products/${p.slug as string}`);
    // Google: outside the US and Canada the price INCLUDES VAT. A shop that
    // prices exclusive of tax has the product's own rate added here.
    const taxRate = Number(p.taxRate ?? 0);
    const withTax = (amount: number) =>
      shop.taxInclusive || !(taxRate > 0)
        ? amount
        : amount * (1 + taxRate / 100);
    const fmt = (amount: number) =>
      money(roundMoney(withTax(amount), o.currency), o.currency, o.decimals);

    const priceFor = (
      basePrice: number,
      compareAt: number | null,
    ): Pick<
      FeedItem,
      'price' | 'salePrice' | 'salePriceEffectiveDate'
    > | null => {
      if (!(basePrice > 0)) return null;
      const autoAmount = this.discounts.findBestAutoDiscountAmount(
        o.autoDiscounts,
        { productId, price: basePrice, collectionIds },
      );
      const bestDiscount =
        autoAmount > 0
          ? o.autoDiscounts.find(
              (d) =>
                this.discounts.findBestAutoDiscountAmount([d], {
                  productId,
                  price: basePrice,
                  collectionIds,
                }) === autoAmount,
            )
          : undefined;
      const selling = Math.max(basePrice - autoAmount, 0);
      const regular =
        compareAt && compareAt > basePrice ? compareAt : basePrice;
      if (selling >= regular || selling <= 0) {
        return {
          price: fmt(regular),
          salePrice: null,
          salePriceEffectiveDate: null,
        };
      }
      const d = bestDiscount ? o.dates.get(bestDiscount.id) : undefined;
      const effective =
        d?.endsAt instanceof Date
          ? `${(d.startsAt instanceof Date ? d.startsAt : new Date()).toISOString().slice(0, 16)}Z/${d.endsAt.toISOString().slice(0, 16)}Z`
          : null;
      return {
        price: fmt(regular),
        salePrice: fmt(selling),
        salePriceEffectiveDate: effective,
      };
    };

    const base = {
      description,
      link,
      brand,
      mpn: null,
      googleProductCategory: isGiftCard ? GIFT_CARD_CATEGORY : null,
      productTypes,
      shipping: isGiftCard ? null : o.shipping,
    };

    const variants =
      (p.variants as {
        id: number;
        label: string;
        price: string | null;
        compareAtPrice: string | null;
        imageUrl: string | null;
        barcode: string | null;
        stockQuantity: number | null;
      }[]) ?? [];
    if (p.hasVariants && variants.length > 0) {
      const optionNames = (
        (p.options as { name: string }[] | undefined) ?? []
      ).map((x) => String(x.name ?? '').toLowerCase());
      const items: FeedItem[] = [];
      for (const v of variants) {
        const pr = priceFor(
          Number(v.price ?? p.price),
          v.compareAtPrice != null
            ? Number(v.compareAtPrice)
            : p.compareAtPrice != null
              ? Number(p.compareAtPrice)
              : null,
        );
        if (!pr) {
          o.excluded.push({
            productId,
            name: `${name} (${v.label})`,
            reason: 'Price is zero',
          });
          continue;
        }
        const variantImage = emailAssetUrl(v.imageUrl);
        const image = isAbsoluteHttps(variantImage)
          ? variantImage
          : uniqueImages[0];
        const values = String(v.label ?? '').split(' / ');
        const pick = (re: RegExp) => {
          const idx = optionNames.findIndex((n) => re.test(n));
          return idx >= 0 ? (values[idx] ?? null) : null;
        };
        items.push({
          ...base,
          id: `${productId}_${v.id}`,
          itemGroupId: String(productId),
          title: truncate(
            v.label ? `${name} - ${v.label}` : name,
            LIMITS.title,
          ),
          imageLink: image,
          additionalImageLinks: uniqueImages
            .filter((u) => u !== image)
            .slice(0, LIMITS.additionalImages),
          availability: available(p, o.variantStock.get(v.id) ?? null)
            ? 'in_stock'
            : 'out_of_stock',
          ...pr,
          gtin: validGtin(v.barcode) ?? null,
          color: pick(/colou?r|لون/),
          size: pick(/size|مقاس|حجم/),
        });
      }
      return items;
    }

    const pr = priceFor(
      Number(p.price),
      p.compareAtPrice != null ? Number(p.compareAtPrice) : null,
    );
    if (!pr) {
      return exclude(
        isGiftCard
          ? 'Gift card with a customer-chosen amount (no fixed price)'
          : 'Price is zero',
      );
    }
    return [
      {
        ...base,
        id: String(productId),
        itemGroupId: null,
        title: truncate(name, LIMITS.title),
        imageLink: uniqueImages[0],
        additionalImageLinks: uniqueImages.slice(
          1,
          1 + LIMITS.additionalImages,
        ),
        availability: available(p, (p.stockQuantity as number | null) ?? null)
          ? 'in_stock'
          : 'out_of_stock',
        ...pr,
        gtin: validGtin(p.barcode as string | null),
        color: null,
        size: null,
      },
    ];
  }
}
