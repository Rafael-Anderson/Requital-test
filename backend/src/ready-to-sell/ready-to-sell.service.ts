import { Injectable, NotFoundException } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { normalizePhoneToE164 } from '../common/phone';
import {
  resolveCanonicalOrigin,
  shopOwnHosts,
  storefrontUrl,
} from '../common/storefront-url';
import { CollectionRulesService } from '../collections/collection-rules.service';
import { FeaturesService } from '../features/features.service';
import { DatabaseService } from '../database/database.service';
import { FulfilmentLimitsService } from '../fulfilment-limits/fulfilment-limits.service';
import { computeIsOpen } from '../outlets/outlet-status';
import { PaymentSettingsService } from '../payments/payment-settings.service';
import { platformWhatsAppConfigured } from '../platform-config/platform-config.store';
import {
  INDEPENDENT_ONLINE_PROVIDERS,
  PublicService,
} from '../public/public.service';
import { publicProductSql } from '../public/public-visibility';
import type { ShopRow } from '../db/types';
import { starterClaims } from '../themes/starter-claims';
import type { ThemeConfig } from '../themes/theme-config.types';
import { StorageService } from '../storage/storage.service';
import { goesNowhere, themeLinks, type FoundLink } from './shop-links';
import { canBeSized } from '../storage/photo-sizes';
import { HEAVY_BYTES, WebLook } from './web-look';
import { shopTroubles } from '../platform-health/shop-checks';

// stop: an order cannot be placed, or nobody would know about it.
// lose: some shoppers will give up or some orders go wrong.
// better: worth doing, nothing is broken.
export type Level = 'stop' | 'lose' | 'better';

export interface Problem {
  key: string;
  level: Level;
  title: string;
  detail: string;
  // The merchant screen where it is put right.
  screen: string | null;
  // A few names, so nobody has to search.
  examples?: string[];
}

export interface ShopSummary {
  id: number;
  name: string;
  address: string;
  open: boolean;
  suspended: boolean;
  // Any order: from the website, entered by staff or from a marketplace.
  lastOrderAt: Date | null;
  // One a shopper placed on the website themselves.
  lastCheckoutAt: Date | null;
  lastLoginAt: Date | null;
}

export interface ShopReadiness extends ShopSummary {
  checkedAt: Date;
  problems: Problem[];
  // What could not be looked at this time, in words.
  notChecked: string[];
}

type Row = RowDataPacket;
type Shop = ShopRow & Row;

const FRESH_MS = 15 * 60_000;
const DAYS_AHEAD = 14;
const WAITING_HOURS = 2;
const LOGIN_DAYS = 14;
const CERTIFICATE_SOON_DAYS = 14;
const OUTSIDE_PHOTOS = 40;
const DAY = 86_400_000;
const LEVELS: Level[] = ['stop', 'lose', 'better'];
const POLICIES: [string, string][] = [
  ['TERMS', 'terms'],
  ['PRIVACY', 'privacy'],
  ['REFUND', 'refunds'],
];
const HERE_METHODS = {
  delivery: ['deliveryPaymentCashOnDelivery', 'deliveryPaymentCardOnDelivery'],
  pickup: ['pickupPaymentCashOnPickup', 'pickupPaymentCardOnPickup'],
} as const;
const CARD_FLAG = {
  delivery: 'deliveryPaymentCardOnline',
  pickup: 'pickupPaymentCardOnline',
} as const;
// Can be bought at one branch: the same rule the shop page uses for "Sold out". An
// unknown amount (no row) is not sold out.
const IN_STOCK = `(p.trackInventory = 0 OR p.continueSellingOutOfStock = 1 OR p.usesIngredients = 1
  OR EXISTS (SELECT 1 FROM productvariant v WHERE v.productId = p.id
              AND COALESCE((SELECT s.stockQuantity FROM ingredient i
                              JOIN outletingredientstock s ON s.ingredientId = i.id AND s.outletId = ?
                             WHERE i.shadowVariantId = v.id LIMIT 1), 1) > 0)
  OR (NOT EXISTS (SELECT 1 FROM productvariant v WHERE v.productId = p.id)
      AND COALESCE((SELECT s.stockQuantity FROM ingredient i
                      JOIN outletingredientstock s ON s.ingredientId = i.id AND s.outletId = ?
                     WHERE i.shadowProductId = p.id LIMIT 1), 1) > 0))`;

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
const list = (words: string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

// What stops each shop from taking and delivering a real order today. It reads the shop
// and asks the checkout's own rules for a price and a day; it never places an order,
// writes a row or logs a shop's details.
@Injectable()
export class ReadyToSellService {
  private readonly last = new Map<number, ShopReadiness>();

  constructor(
    private readonly db: DatabaseService,
    private readonly shopFront: PublicService,
    private readonly payments: PaymentSettingsService,
    private readonly days: FulfilmentLimitsService,
    private readonly storage: StorageService,
    private readonly web: WebLook,
    private readonly features: FeaturesService,
    private readonly collectionRules: CollectionRulesService,
  ) {}

  async shops(): Promise<ShopSummary[]> {
    const rows = await this.db.query<Shop[]>(
      `SELECT s.*,
              (SELECT MAX(o.createdAt) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.shopId = s.id) AS lastOrderAt,
              (SELECT MAX(o.createdAt) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.shopId = s.id AND o.source = 'website') AS lastCheckoutAt,
              (SELECT MAX(t.createdAt) FROM refreshtoken t JOIN user u ON u.id = t.userId
                WHERE u.shopId = s.id) AS lastLoginAt
         FROM shop s WHERE s.practiceOfShopId IS NULL ORDER BY s.id`,
    );
    return rows.map((s) => this.summary(s));
  }

  async shop(shopId: number, again = false): Promise<ShopReadiness> {
    const kept = this.last.get(shopId);
    if (!again && kept && Date.now() - kept.checkedAt.getTime() < FRESH_MS)
      return kept;
    const [shop] = await this.db.query<Shop[]>(
      `SELECT s.*,
              (SELECT MAX(o.createdAt) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.shopId = s.id) AS lastOrderAt,
              (SELECT MAX(o.createdAt) FROM \`order\` o WHERE o.awaitingPayment = 0 AND o.shopId = s.id AND o.source = 'website') AS lastCheckoutAt,
              (SELECT MAX(t.createdAt) FROM refreshtoken t JOIN user u ON u.id = t.userId
                WHERE u.shopId = s.id) AS lastLoginAt
         FROM shop s WHERE s.id = ?`,
      [shopId],
    );
    if (!shop) throw new NotFoundException('Shop not found');
    const notChecked: string[] = [];
    const parts: [string, () => Promise<Problem[]>][] = [
      ['checkout', () => this.checkout(shop)],
      ['products', () => this.products(shop)],
      ['photos', () => this.photos(shop, notChecked)],
      ['details and policies', () => this.details(shop)],
      ['links', () => this.links(shop)],
      ['payments and map', () => this.watched(shop)],
      ['order alerts', () => this.alerts(shop)],
      ['waiting orders', () => this.life(shop)],
      ['web address and search', () => this.outside(shop, notChecked)],
    ];
    const problems: Problem[] = [];
    for (const [name, look] of parts) {
      // One part that cannot be read must not hide the others.
      try {
        problems.push(...(await look()));
      } catch {
        notChecked.push(`The ${name} could not be looked at. Try again.`);
      }
    }
    problems.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
    const answer = {
      ...this.summary(shop),
      checkedAt: new Date(),
      problems,
      notChecked,
    };
    this.last.set(shopId, answer);
    return answer;
  }

  private summary(shop: Shop): ShopSummary {
    return {
      id: shop.id,
      name: shop.displayName || shop.name,
      address: storefrontUrl(shop, '/'),
      open: Boolean(shop.published) && !shop.suspendedAt,
      suspended: Boolean(shop.suspendedAt),
      lastOrderAt: (shop as Row).lastOrderAt as Date | null,
      lastCheckoutAt: (shop as Row).lastCheckoutAt as Date | null,
      lastLoginAt: (shop as Row).lastLoginAt as Date | null,
    };
  }

  // --------------------------------------------- can a shopper finish checkout?

  private async checkout(shop: Shop): Promise<Problem[]> {
    const out: Problem[] = [];
    if (shop.suspendedAt)
      out.push({
        key: 'suspended',
        level: 'stop',
        title: 'The shop is suspended',
        detail: 'Shoppers cannot open it until the suspension is lifted.',
        screen: null,
      });
    else if (!shop.published)
      out.push({
        key: 'not_open',
        level: 'stop',
        title: 'The shop is not open yet',
        detail: 'Shoppers see "Coming soon" and cannot order.',
        screen: '/settings/business/online-presence',
      });

    const outlets = await this.db.query<Row[]>(
      `SELECT * FROM outlet WHERE shopId = ? AND active = 1 ORDER BY id`,
      [shop.id],
    );
    if (!outlets.length)
      return [
        ...out,
        {
          key: 'no_outlet',
          level: 'stop',
          title: 'There is no active branch',
          detail: 'Every order needs a branch to prepare it.',
          screen: '/settings/outlets',
        },
      ];

    const ways = (['delivery', 'pickup'] as const).filter((type) =>
      outlets.some((o) => o[`${type}Enabled`]),
    );
    if (!ways.length)
      out.push({
        key: 'no_way',
        level: 'stop',
        title: 'Delivery and pickup are both off',
        detail: 'A shopper has no way to receive an order.',
        screen: '/settings/outlets',
      });

    for (const type of ways) out.push(...(await this.paying(shop, type, ways)));

    const closed = outlets.filter(
      (o) =>
        !computeIsOpen(
          null,
          Boolean(o.closedOverride),
          o.closedOverrideSetAt as Date | null,
          shop.timezone,
        ),
    );
    if (closed.length)
      out.push({
        key: 'closed_by_hand',
        level: closed.length === outlets.length ? 'stop' : 'lose',
        title:
          closed.length === outlets.length
            ? 'Every branch was closed by hand'
            : `${count(closed.length, 'branch', 'branches')} closed by hand`,
        detail:
          'Somebody pressed "close" and orders are refused until it opens.',
        screen: '/orders/branch-status',
        examples: closed.map((o) => o.name as string),
      });

    // From here on the checkout is asked, with a product a shopper can really buy.
    for (const outlet of outlets) {
      const [pick] = await this.db.query<Row[]>(
        `SELECT p.id, p.price, (SELECT v.id FROM productvariant v WHERE v.productId = p.id ORDER BY v.price DESC LIMIT 1) AS variantId
           FROM product p
          WHERE p.shopId = ? AND ${publicProductSql('p')} AND p.isGiftCard = 0 AND p.price > 0 AND ${IN_STOCK}
          ORDER BY p.price DESC LIMIT 1`,
        [shop.id, outlet.id as number, outlet.id as number],
      );
      const many = outlets.length > 1 ? ` at ${outlet.name as string}` : '';
      if (!pick) {
        out.push({
          key: 'nothing_to_buy',
          level: outlets.length > 1 ? 'lose' : 'stop',
          title: `There is nothing a shopper can buy${many}`,
          detail: 'Every product is hidden, sold out or has no price.',
          screen: '/products',
        });
        continue;
      }
      for (const type of ways) {
        if (!outlet[`${type}Enabled`]) continue;
        const { days } = await this.days.availability(
          shop,
          outlet.id as number,
          type,
          [pick.id as number],
          '',
          DAYS_AHEAD,
        );
        const free = days.filter((d) => d.state === 'open');
        if (!free.length)
          out.push({
            key: `no_day_${type}`,
            level: 'stop',
            title: `No ${type} day can be chosen in the next two weeks${many}`,
            detail:
              'The opening hours, closed days or limits leave no free time slot.',
            screen: `/settings/fulfilment/${type}`,
          });
        if (type === 'delivery' && shop.published && !shop.suspendedAt)
          out.push(...(await this.areas(shop, outlet, pick, many)));
      }
    }
    return out;
  }

  private async paying(
    shop: Shop,
    type: 'delivery' | 'pickup',
    ways: readonly string[],
  ): Promise<Problem[]> {
    const here = HERE_METHODS[type].some((f) => Boolean(shop[f as keyof Shop]));
    const wantsCard = Boolean(shop[CARD_FLAG[type]]);
    const card =
      wantsCard && (await this.payments.isUsable(shop.id, shop.paymentGateway));
    const others = await Promise.all(
      INDEPENDENT_ONLINE_PROVIDERS.map((p) =>
        this.payments.isUsable(shop.id, p),
      ),
    );
    const online = card || others.some(Boolean);
    const screen = '/integrations/payments';
    if (!here && !online)
      return [
        {
          key: `no_payment_${type}`,
          level: ways.length > 1 && type === 'pickup' ? 'lose' : 'stop',
          title: `There is no way to pay for ${type}`,
          detail: wantsCard
            ? 'Card payment is switched on, but the card company is not connected or refused the keys.'
            : 'No payment method is switched on.',
          screen,
        },
      ];
    if (wantsCard && !card)
      return [
        {
          key: `card_broken_${type}`,
          level: 'lose',
          title: `Card payment does not work for ${type}`,
          detail:
            'It is switched on, but the card company is not connected or refused the keys, so shoppers do not see it.',
          screen,
        },
      ];
    if (!online)
      return [
        {
          key: `no_online_${type}`,
          level: 'better',
          title: `Shoppers cannot pay online for ${type}`,
          detail: 'Only cash or card in person is offered.',
          screen,
        },
      ];
    return [];
  }

  // Asks the real price check for every region and area of the shop.
  private async areas(
    shop: Shop,
    outlet: Row,
    pick: Row,
    many: string,
  ): Promise<Problem[]> {
    const [regions, zones] = await Promise.all([
      this.shopFront.listRegions(shop.subdomain),
      this.db.query<Row[]>(
        `SELECT name, lat, lng FROM deliveryzone WHERE outletId = ? AND isActive = 1`,
        [outlet.id as number],
      ),
    ]);
    const screen = `/settings/outlets/${outlet.id as number}/edit`;
    if (!shop.countryCode)
      return [
        {
          key: 'no_country',
          level: 'lose',
          title: 'The shop has no country',
          detail: 'Checkout cannot offer the right regions for delivery.',
          screen: '/settings/business/information',
        },
      ];
    const ask = async (place: Record<string, unknown>) => {
      const answer = await this.shopFront.quoteDelivery(shop.subdomain, {
        outletId: outlet.id as number,
        orderType: 'delivery',
        addressManual: true,
        items: [
          {
            productId: pick.id as number,
            quantity: 1,
            ...(pick.variantId ? { variantId: pick.variantId as number } : {}),
          },
        ],
        ...place,
      });
      return (
        answer.status === 'quoted' ||
        // Served, only this one item is under the smallest order.
        /minimum/i.test(answer.reason ?? '')
      );
    };
    const all: { id: number; nameEn: string }[] = regions.regions;
    const served: string[] = [];
    for (const r of all) {
      if (await ask({ regionId: r.id, area: r.nameEn })) served.push(r.nameEn);
    }
    if (served.length) {
      const not = all.filter((r) => !served.includes(r.nameEn));
      return not.length
        ? [
            {
              key: 'some_regions',
              level: 'better',
              title: `Delivery covers ${served.length} of ${all.length} regions${many}`,
              detail:
                'Fine if that is on purpose. Shoppers elsewhere are refused.',
              screen,
              examples: not.map((r) => r.nameEn).slice(0, 7),
            },
          ]
        : [];
    }
    // Not by region: perhaps only by a named area or a circle on the map.
    for (const z of zones)
      for (const r of all.length ? all : [{ id: undefined }]) {
        const pin =
          z.lat != null && z.lng != null
            ? { latitude: Number(z.lat), longitude: Number(z.lng) }
            : {};
        if (await ask({ regionId: r.id, area: z.name as string, ...pin }))
          return [];
      }
    return [
      {
        key: 'no_area',
        level: 'stop',
        title: `No address is accepted for delivery${many}`,
        detail: zones.length
          ? 'There are delivery areas, but none of them matches an address a shopper can choose.'
          : 'There is no delivery area and no delivery distance.',
        screen,
      },
    ];
  }

  // -------------------------------------------------------------- products

  private async products(shop: Shop): Promise<Problem[]> {
    const rows = await this.db.query<Row[]>(
      `SELECT p.name, p.price, p.isGiftCard,
              (TRIM(COALESCE(p.thumbnail, '')) = '' AND NOT EXISTS (SELECT 1 FROM productimage i WHERE i.productId = p.id)) AS noPhoto,
              TRIM(CONCAT(COALESCE(p.description, ''), COALESCE(p.shortSummary, ''), COALESCE(p.longSummary, ''))) = '' AS noWords,
              NOT EXISTS (SELECT 1 FROM productcollection c WHERE c.productId = p.id) AS noCollection,
              EXISTS (SELECT 1 FROM outlet o WHERE o.shopId = p.shopId AND o.active = 1
                       AND ${IN_STOCK.replaceAll('s.outletId = ?', 's.outletId = o.id')}) AS inStock
         FROM product p
        WHERE p.shopId = ? AND ${publicProductSql('p')} AND p.systemRole IS NULL
        ORDER BY p.id DESC`,
      [shop.id],
    );
    const out: Problem[] = [];
    const add = (
      key: string,
      level: Level,
      bad: Row[],
      title: (n: string) => string,
      detail: string,
    ) => {
      if (!bad.length) return;
      out.push({
        key,
        level,
        title: title(`${bad.length} of ${count(rows.length, 'product')}`),
        detail,
        screen: '/products',
        examples: bad.slice(0, 5).map((p) => p.name as string),
      });
    };
    add(
      'no_price',
      'lose',
      rows.filter((p) => !p.isGiftCard && Number(p.price) <= 0),
      (n) => `No price: ${n}`,
      'The price is zero, so they can be ordered for free.',
    );
    add(
      'sold_out',
      'lose',
      rows.filter((p) => !Number(p.inStock)),
      (n) => `Sold out: ${n}`,
      'Shoppers see them but cannot buy them.',
    );
    add(
      'no_photo',
      'lose',
      rows.filter((p) => Number(p.noPhoto)),
      (n) => `No photo: ${n}`,
      'Hardly anyone buys flowers or gifts without seeing them.',
    );
    add(
      'no_description',
      'better',
      rows.filter((p) => Number(p.noWords)),
      (n) => `No description: ${n}`,
      'Say what is in it and how big it is.',
    );
    add(
      'no_collection',
      'better',
      rows.filter((p) => Number(p.noCollection)),
      (n) => `In no collection: ${n}`,
      'They are hard to find from the menu.',
    );
    return out;
  }

  private async photos(shop: Shop, notChecked: string[]): Promise<Problem[]> {
    const rows = await this.db.query<Row[]>(
      `SELECT p.name, p.thumbnail AS url FROM product p
        WHERE p.shopId = ? AND ${publicProductSql('p')} AND TRIM(COALESCE(p.thumbnail, '')) <> ''
       UNION
       SELECT p.name, i.url FROM productimage i JOIN product p ON p.id = i.productId
        WHERE p.shopId = ? AND ${publicProductSql('p')}`,
      [shop.id, shop.id],
    );
    const missing = new Set<string>();
    const heavy = new Set<string>();
    const outside: Row[] = [];
    for (const r of rows) {
      const url = r.url as string;
      if (!url.startsWith('/uploads/')) {
        outside.push(r);
        continue;
      }
      const size = await this.storage.publicImageSize(shop.id, url);
      if (size === null) missing.add(r.name as string);
      // Shoppers get a small copy of our own photos, a few KB, however large the
      // original is. Only what is sent as it is can be heavy.
      else if (size > HEAVY_BYTES && !canBeSized(url.slice('/uploads/'.length)))
        heavy.add(r.name as string);
    }
    let unsure = Math.max(0, outside.length - OUTSIDE_PHOTOS);
    const queue = outside.slice(0, OUTSIDE_PHOTOS);
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          const look = await this.web.image(r.url as string);
          if (look === 'missing') missing.add(r.name as string);
          else if (look === 'heavy') heavy.add(r.name as string);
          else if (look === 'unsure') unsure++;
        }
      }),
    );
    if (unsure)
      notChecked.push(
        `${count(unsure, 'photo')} kept on another site could not be looked at.`,
      );
    const out: Problem[] = [];
    if (missing.size)
      out.push({
        key: 'photo_missing',
        level: 'lose',
        title: `Photos do not load on ${count(missing.size, 'product')}`,
        detail: 'Shoppers see an empty box. Add the photo again.',
        screen: '/products',
        examples: [...missing].slice(0, 5),
      });
    if (heavy.size)
      out.push({
        key: 'photo_heavy',
        level: 'better',
        title: `Heavy photos on ${count(heavy.size, 'product')}`,
        detail:
          'A shopper downloads over 1 MB for each. Moving pictures (GIF) and photos kept on another site are not made smaller, so upload a JPG or PNG here instead.',
        screen: '/products',
        examples: [...heavy].slice(0, 5),
      });
    return out;
  }

  // ------------------------------------------- details, policies, email sender

  private async details(shop: Shop): Promise<Problem[]> {
    const [policies, [sender], [tax], [seo]] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT type FROM policypage WHERE shopId = ? AND TRIM(COALESCE(content, '')) <> ''`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT status FROM shopsendingdomain WHERE shopId = ? ORDER BY status = 'verified' DESC LIMIT 1`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT MAX(rate) AS rate FROM taxclass WHERE shopId = ?`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT metaTitle, metaDescription FROM shopseosettings WHERE shopId = ?`,
        [shop.id],
      ),
    ]);
    const out: Problem[] = [];
    const written = new Set(policies.map((p) => p.type as string));
    const lacks = POLICIES.filter(([type]) => !written.has(type));
    if (lacks.length)
      out.push({
        key: 'policies',
        level: 'lose',
        title: `Missing policies: ${list(lacks.map(([, word]) => word))}`,
        detail: 'Shoppers and card companies look for them first.',
        screen: '/settings/business/policy-pages',
      });
    if (!shop.email && !shop.whatsappNumber)
      out.push({
        key: 'no_contact',
        level: 'lose',
        title: 'A shopper cannot reach the shop',
        detail: 'There is no email address and no WhatsApp number.',
        screen: '/settings/business/information',
      });
    else if (!shop.whatsappNumber || !shop.email)
      out.push({
        key: 'one_contact',
        level: 'better',
        title: shop.email
          ? 'There is no WhatsApp number'
          : 'There is no contact email',
        detail: 'Shoppers see only one way to reach the shop.',
        screen: '/settings/business/information',
      });
    if (!shop.trn) {
      const charges = Number(tax?.rate ?? 0) > 0 || Number(shop.taxRate) > 0;
      out.push({
        key: 'tax_number',
        level: charges ? 'lose' : 'better',
        title: 'There is no tax number',
        detail: charges
          ? 'The shop charges tax, so its invoices must show the number.'
          : 'Needed on invoices when the shop is registered for tax.',
        screen: '/settings/selling/money-tax',
      });
    }
    if (sender?.status !== 'verified')
      out.push({
        key: 'email_sender',
        level: sender ? 'lose' : 'better',
        title: sender
          ? "The shop's own email address is not confirmed"
          : "Emails do not come from the shop's own address",
        detail: sender
          ? 'The setup was started but the domain records are not right yet.'
          : 'Customers get them from the Requital address. They do arrive.',
        screen: '/settings/business/sending-domain',
      });
    if (!(await this.features.isEnabled(shop.id, 'notify_email')))
      out.push({
        key: 'no_confirmation',
        level: 'lose',
        title: 'Customers get no email about their order',
        detail: 'Order confirmation and delivery emails are switched off.',
        screen: '/settings/notifications',
      });
    if (!seo?.metaTitle || !seo?.metaDescription)
      out.push({
        key: 'search_words',
        level: 'better',
        title: `The home page has no ${[
          ...(seo?.metaTitle ? [] : ['title']),
          ...(seo?.metaDescription ? [] : ['description']),
        ].join(' or ')} for Google`,
        detail: 'Google shows the shop name and guesses the rest.',
        screen: '/settings/business/seo',
      });
    return out;
  }

  // ------------------------------------------------- links that go nowhere

  private async links(shop: Shop): Promise<Problem[]> {
    const q = (sql: string) => this.db.query<Row[]>(sql, [shop.id]);
    const [
      products,
      collections,
      brands,
      policies,
      redirects,
      items,
      typed,
      themes,
      banners,
    ] = await Promise.all([
      q(`SELECT slug FROM product WHERE shopId = ? AND ${publicProductSql()}`),
      q(`SELECT slug FROM collection WHERE shopId = ?`),
      q(`SELECT id FROM brand WHERE shopId = ?`),
      q(`SELECT type FROM policypage WHERE shopId = ?`),
      q(`SELECT fromPath FROM urlredirect WHERE shopId = ? AND active = 1`),
      q(`SELECT m.label, m.type, COALESCE(m.collectionId, mic.collectionId) AS collectionId
           FROM menuitem m LEFT JOIN menuitemcollection mic ON mic.menuItemId = m.id AND m.type = 'DROPDOWN'
          WHERE m.shopId = ? AND m.type IN ('LINK', 'DROPDOWN')`),
      q(`SELECT l.label, l.linkType, l.customUrl, l.collectionId, p.slug AS productSlug
           FROM menuitem m JOIN menucolumn mc ON mc.menuItemId = m.id
           JOIN menucolumnlink l ON l.menuColumnId = mc.id
           LEFT JOIN product p ON p.id = l.productId
          WHERE m.shopId = ? AND m.type = 'MEGA'`),
      q(
        `SELECT publishedConfig FROM theme WHERE shopId = ? AND isPublished = 1 AND deletedAt IS NULL`,
      ),
      q(`SELECT linkUrl FROM bannerimage WHERE shopId = ?`),
    ]);
    const known = {
      products: new Set(products.map((r) => r.slug as string)),
      collections: new Set(collections.map((r) => r.slug as string)),
      brands: new Set(brands.map((r) => String(r.id))),
      policies: new Set(policies.map((r) => (r.type as string).toUpperCase())),
      redirects: new Set(
        redirects.map((r) => (r.fromPath as string).toLowerCase()),
      ),
      hosts: shopOwnHosts(shop),
      subdomain: shop.subdomain,
    };
    // With "Hide links to empty collections" on, no shopper sees such a link.
    const empty = new Set(
      shop.hideEmptyMenuLinks
        ? []
        : await this.collectionRules.emptyCollectionIds(
            shop.id,
            [...items, ...typed].flatMap((r) =>
              r.collectionId ? [r.collectionId as number] : [],
            ),
          ),
    );
    const dead: string[] = [];
    const bare: string[] = [];
    for (const m of items) {
      const name = `Menu: ${m.label as string}`;
      if (!m.collectionId) dead.push(name);
      else if (empty.has(m.collectionId as number)) bare.push(name);
    }
    for (const l of typed) {
      const name = `Menu: ${l.label as string}`;
      if (l.linkType === 'COLLECTION' && l.collectionId) {
        if (empty.has(l.collectionId as number)) bare.push(name);
      } else if (l.linkType === 'PRODUCT' && l.productSlug) {
        if (!known.products.has(l.productSlug as string)) dead.push(name);
      } else if (goesNowhere((l.customUrl as string | null) ?? '#', known))
        dead.push(name);
    }
    const inLook: FoundLink[] = [
      ...themes.flatMap((t) => themeLinks(t.publishedConfig)),
      ...banners
        .filter((b) => b.linkUrl)
        .map((b) => ({ where: 'Banner', url: b.linkUrl as string })),
    ];
    for (const l of inLook)
      if (goesNowhere(l.url, known)) dead.push(`${l.where} (${l.url})`);

    const out: Problem[] = [];
    const first = (names: string[]) => [...new Set(names)].slice(0, 6);
    if (dead.length)
      out.push({
        key: 'dead_links',
        level: 'lose',
        title: `${count(new Set(dead).size, 'link goes', 'links go')} nowhere`,
        detail: 'A shopper who taps one gets stuck or sees "not found".',
        screen: dead.some((d) => d.startsWith('Menu'))
          ? '/theme/edit/advanced'
          : '/theme',
        examples: first(dead),
      });
    if (bare.length)
      out.push({
        key: 'empty_links',
        level: 'lose',
        title: `${count(new Set(bare).size, 'menu link opens', 'menu links open')} an empty collection`,
        detail:
          'Add products to it, take it out of the menu, or let the menu hide such links by itself.',
        screen: '/theme/edit/advanced',
        examples: first(bare),
      });
    const claims = themes.flatMap((t) =>
      starterClaims(t.publishedConfig as ThemeConfig | null),
    );
    if (claims.length)
      out.push({
        key: 'starter_claims',
        level: 'lose',
        title: `${count(claims.length, 'promise')} from an old template that nobody checked`,
        detail:
          'The owner can change, keep or remove each one on the Theme page with one tap.',
        screen: '/theme',
        examples: [...new Set(claims.map((c) => c.text))],
      });
    if (!themes.length)
      out.push({
        key: 'no_look',
        level: 'lose',
        title: 'No look has been published',
        detail: 'The shop shows the plain starting design.',
        screen: '/theme',
      });
    return out;
  }

  // ----------------------------------------- what Requital watches at every shop

  private async watched(shop: Shop): Promise<Problem[]> {
    return (await shopTroubles(this.db, new Date(), shop.id)).map((t) => ({
      key: t.key,
      level: 'lose',
      title: t.title,
      detail: t.detail,
      screen: t.key === 'nobody_pays' ? '/integrations/payments' : null,
      ...(t.lines && { examples: t.lines }),
    }));
  }

  // ------------------------------------------ does anyone hear about an order?

  private async alerts(shop: Shop): Promise<Problem[]> {
    const [outlets, [owner], [phones]] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT name, phone, whatsapp FROM outlet WHERE shopId = ? AND active = 1`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT email, emailVerified FROM user
          WHERE shopId = ? AND role = 'admin' AND disabledAt IS NULL ORDER BY isOwner DESC, id ASC LIMIT 1`,
        [shop.id],
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(DISTINCT p.userId) AS n FROM pushsubscription p JOIN user u ON u.id = p.userId
          WHERE p.shopId = ? AND u.disabledAt IS NULL AND u.role <> 'driver'`,
        [shop.id],
      ),
    ]);
    const reach = (o: Row) =>
      normalizePhoneToE164(
        ((o.whatsapp || o.phone) as string | null) ?? '',
        shop.countryCode,
      );
    const noNumber = outlets.filter((o) => !reach(o));
    const whatsapp = platformWhatsAppConfigured();
    const email = String(owner?.email ?? '').includes('@');
    const apps = Number(phones?.n ?? 0);
    const byWhatsApp = whatsapp && noNumber.length < outlets.length;
    if (!byWhatsApp && !email && !apps)
      return [
        {
          key: 'no_alert',
          level: 'stop',
          title: 'Nobody is told about a new order',
          detail:
            'No WhatsApp number, no owner email and no phone with alerts on.',
          screen: '/settings/notifications',
        },
      ];
    const ways = [
      ...(byWhatsApp ? ['WhatsApp'] : []),
      ...(email && (!whatsapp || noNumber.length)
        ? ['email to the owner']
        : []),
      ...(apps ? [`alerts for ${count(apps, 'person', 'people')}`] : []),
    ];
    const out: Problem[] = [];
    if (!apps)
      out.push({
        key: 'no_app_alert',
        // An email alone is easily missed for hours.
        level: byWhatsApp ? 'better' : 'lose',
        title: 'Nobody has alerts on in the app',
        detail: `A new order is told by ${list(ways)} only.`,
        screen: '/settings/notifications',
      });
    if (noNumber.length)
      out.push({
        key: 'branch_number',
        level: 'better',
        title: `${count(noNumber.length, 'branch has', 'branches have')} no working WhatsApp number`,
        detail: 'New order messages go to the owner by email instead.',
        screen: '/settings/outlets',
        examples: noNumber.map((o) => o.name as string).slice(0, 5),
      });
    if (!apps && !byWhatsApp && email && !Number(owner.emailVerified))
      out.push({
        key: 'owner_email',
        level: 'lose',
        title: 'The owner never confirmed their email address',
        detail: 'It is the only way they hear about an order.',
        screen: '/settings/users',
      });
    return out;
  }

  // ----------------------------------------------- is anyone looking after it?

  private async life(shop: Shop): Promise<Problem[]> {
    const now = Date.now();
    const [[waiting], [late]] = await Promise.all([
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n, MIN(createdAt) AS oldest FROM \`order\`
          WHERE awaitingPayment = 0 AND shopId = ? AND status = 'pending' AND paymentAbandonedAt IS NULL AND createdAt < ?
            AND NOT (paymentStatus = 'unpaid' AND COALESCE(paymentMethod, '') IN ('card_online', ${INDEPENDENT_ONLINE_PROVIDERS.map(() => '?').join(', ')}))`,
        [
          shop.id,
          new Date(now - WAITING_HOURS * 3_600_000),
          ...INDEPENDENT_ONLINE_PROVIDERS,
        ],
      ),
      this.db.query<Row[]>(
        `SELECT COUNT(*) AS n FROM \`order\`
          WHERE awaitingPayment = 0 AND shopId = ? AND status IN ('confirmed', 'preparing', 'out_for_delivery') AND deliveryDate < ?`,
        [shop.id, new Date(now - DAY)],
      ),
    ]);
    const out: Problem[] = [];
    if (Number(waiting.n))
      out.push({
        key: 'waiting',
        level: 'lose',
        title: `${count(Number(waiting.n), 'order')} waiting to be accepted for over ${WAITING_HOURS} hours`,
        detail: `The oldest came in ${this.ago(waiting.oldest as Date, now)}.`,
        screen: '/orders',
      });
    if (Number(late.n))
      out.push({
        key: 'late',
        level: 'lose',
        title: `${count(Number(late.n), 'order')} still open after the delivery day`,
        detail: 'They were not delivered, or nobody marked them as delivered.',
        screen: '/orders',
      });
    const login = (shop as Row).lastLoginAt as Date | null;
    if (!login || now - login.getTime() > LOGIN_DAYS * DAY)
      out.push({
        key: 'no_login',
        level: 'better',
        title: login
          ? `Nobody signed in for ${Math.floor((now - login.getTime()) / DAY)} days`
          : 'Nobody has ever signed in',
        detail:
          'Counted from the last time anyone on the team used the admin or the app.',
        screen: null,
      });
    return out;
  }

  private ago(at: Date, now: number) {
    const hours = Math.floor((now - at.getTime()) / 3_600_000);
    return hours < 48
      ? `${count(hours, 'hour')} ago`
      : `${count(Math.floor(hours / 24), 'day')} ago`;
  }

  // -------------------------------- address, certificate, title and sitemap

  private async outside(shop: Shop, notChecked: string[]): Promise<Problem[]> {
    const out: Problem[] = [];
    const domain = '/settings/business/domain';
    const own = shop.domainType === 'custom' && shop.customDomain;
    if (!own)
      out.push({
        key: 'no_domain',
        level: 'better',
        title: 'The shop has no web address of its own',
        detail: 'It works on its Requital address.',
        screen: domain,
      });
    else if (shop.customDomainStatus !== 'verified')
      out.push({
        key: 'domain_not_ready',
        level: 'lose',
        title: 'Its own web address does not work yet',
        detail: `${shop.customDomain as string} is not connected. The Requital address works.`,
        screen: domain,
      });
    if (shop.suspendedAt) return out;

    const home = storefrontUrl(shop, '/');
    if (home.startsWith('https://')) {
      const end = await this.web.certificate(
        new URL(resolveCanonicalOrigin(shop)).hostname,
      );
      const left = end ? Math.floor((end.getTime() - Date.now()) / DAY) : null;
      if (left === null)
        notChecked.push('The certificate could not be looked at.');
      else if (left < CERTIFICATE_SOON_DAYS)
        out.push({
          key: 'certificate',
          level: left < 0 ? 'stop' : 'lose',
          title:
            left < 0
              ? 'The certificate has run out'
              : `The certificate runs out in ${count(left, 'day')}`,
          detail:
            'Browsers warn shoppers away without it. It normally renews by itself.',
          screen: domain,
        });
    }
    const [page, map] = await Promise.all([
      this.web.page(home),
      this.web.page(storefrontUrl(shop, '/sitemap.xml')),
    ]);
    if (!page) notChecked.push('The home page could not be opened.');
    else if (page.status >= 400)
      out.push({
        key: 'home_page',
        level: 'stop',
        title: 'The home page does not open',
        detail: `It answers with error ${page.status}.`,
        screen: domain,
      });
    else if (!/<title>\s*[^<\s]/i.test(page.body))
      out.push({
        key: 'page_title',
        level: 'better',
        title: 'The home page has no title',
        detail: 'Google and browser tabs show the address instead.',
        screen: '/settings/business/seo',
      });
    if (!shop.published) return out;
    if (!map) notChecked.push('The sitemap could not be opened.');
    else if (map.status !== 200 || !/<(urlset|sitemapindex)/i.test(map.body))
      out.push({
        key: 'sitemap',
        level: 'better',
        title: 'Google cannot read the list of pages (sitemap)',
        detail: 'New products take longer to be found.',
        screen: null,
      });
    return out;
  }
}
