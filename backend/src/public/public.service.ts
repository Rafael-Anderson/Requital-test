import { noteForBooks } from '../books/book-note';
import { htmlToPlainText } from '../common/plain-text';
import { PUBLIC_PRODUCT_STATUS, publicProductSql } from './public-visibility';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { assertOrderWithinLimits } from '../common/order-limits';
import {
  giftColumns,
  giftPaymentProblem,
  PAID_AT_THE_DOOR,
} from '../common/order-gift';
import { GiftRecipientsService } from '../gift-recipients/gift-recipients.service';
import { resolveOrderReceiver } from '../common/order-receiver';
import {
  CODE_GUESS_LOCKED_MESSAGE,
  CodeGuessLimiter,
  CodeGuessLockedException,
  type CodeGuessTicket,
} from '../common/code-guess-limiter';
import {
  isDiscountExistenceOracle,
  toPublicDiscountResult,
} from '../discounts/discount-constants';
import type { EvaluateResult } from '../discounts/discounts.service';
import type { EvaluateGiftCardResult } from '../gift-cards/gift-cards.service';
import { GENERIC_GIFT_CARD_MESSAGE } from '../gift-cards/gift-card.constants';
import type { RowDataPacket } from 'mysql2/promise';
import {
  CHECKOUT_PART,
  isServerFailure,
  recordHealthOutcome,
} from '../platform-health/health-outcome';
import { DatabaseService, type QueryParam } from '../database/database.service';
import { trimDecimal } from '../database/decimal.util';
import { NewsletterConfirmService } from '../newsletter/newsletter-confirm.service';
import { computeIsOpen, dateKeyInTimezone } from '../outlets/outlet-status';
import { resolveProductIsNew } from '../products/product-is-new';
import { generateValidTimeSlots } from './time-slots';
import { geocodeAddress, reverseGeocodeAddress } from '../common/nominatim';
import { createLogger } from '../common/logging/logger';

const logger = createLogger('PublicService');
import { haversineDistanceKm, isUsablePin } from '../common/geo';
import { withTrackingToken } from '../common/token-hash';
import { lookupOrderView, type PublicOrderView } from './order-lookup';
import {
  computeOrderTotals,
  matchDeliveryZone,
  matchDeliveryZoneByRegion,
} from './order-pricing';
import { getZoneMatchingMode } from '../delivery-zones/zone-matching-mode';
import { PaymentProviderRegistry } from '../payments/payment-provider.registry';
import { PaymentSettingsService } from '../payments/payment-settings.service';
import {
  UNPAID_HOLD_MINUTES,
  UnpaidOrdersService,
} from '../payments/unpaid-orders.service';
import { NomodConfirmService } from '../payments/nomod/nomod-confirm.service';
import { amountStillDue } from '../payments/payments.service';
import type { CheckoutSession } from '../payments/payment-provider.interface';
import { randomUUID } from 'crypto';
import { OrdersService } from '../orders/orders.service';
import {
  OrderNotPayableError,
  ProviderTimeoutError,
  PaymentUnavailableException,
  SessionInProgressException,
  checkoutFingerprint,
  describeProviderError,
  providerTimeoutMs,
} from './checkout-recovery';

// How long one request may hold the right to create a payment session for an order.
const SESSION_LEASE_SECONDS = 120;

// A recorded session younger than this is returned as is on a replay; older ones
// are replaced. Long enough for the normal "went to the gateway, came back with
// Back" round trip, short enough that a session that has expired is not handed
// out again.
const SESSION_REUSE_SECONDS = 60 * 60;

// Runs a provider call under a hard timeout: the AbortController is signalled for
// providers that honour it, and the promise is also raced so a provider that
// ignores the signal still cannot hold the lease.
async function withProviderTimeout<T>(
  abort: AbortController,
  call: () => Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new ProviderTimeoutError());
    }, providerTimeoutMs());
  });
  try {
    return await Promise.race([call(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
import { CustomersService } from '../customers/customers.service';
import { AffiliateService } from '../affiliate/affiliate.service';
import { BioLinksService } from '../bio-links/bio-links.service';
import { ProductsService } from '../products/products.service';
import { CollectionRulesService } from '../collections/collection-rules.service';
import type { MatchMode } from '../collections/collection-rules';
import type { ConsumedRow } from '../products/product-order-items.service';
import { ArabicContentService } from '../translations/arabic-content.service';
import { requestLanguage } from '../common/request-language';
import { languageOfRequest } from '../common/shopper-text';
import {
  cartNames,
  menuInArabic,
  putProductsInArabic,
} from './arabic-products';
import { buildVariantLabel } from '../products/variant-generator';
import { DiscountsService } from '../discounts/discounts.service';
import { OrderNotificationsService } from '../orders/order-notifications.service';
import { TemplatesService } from '../templates/templates.service';
import { MenuService } from '../menu/menu.service';
import {
  AbandonedCartsService,
  type CartItemSnapshot,
} from '../abandoned-carts/abandoned-carts.service';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { StoreCreditService } from '../store-credit/store-credit.service';
import type { CustomerContext } from '../customer-auth/customer-context';
import type { ValidateDiscountDto } from '../discounts/dto/validate-discount.dto';
import { CaptureAbandonedCartDto } from '../abandoned-carts/dto/capture-abandoned-cart.dto';
import { ValidateGiftCardDto } from '../gift-cards/dto/validate-gift-card.dto';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { QuoteDeliveryDto } from './dto/quote-delivery.dto';
import { DeliveryAddressRequiredException } from './delivery-address-required.exception';
import { SubmitSurveyDto } from './dto/submit-survey.dto';
import { ReviewsService } from '../reviews/reviews.service';
import { FeaturedReviewsQueryDto } from '../reviews/dto/featured-reviews-query.dto';
import { SubscribeNewsletterDto } from './dto/subscribe-newsletter.dto';
import { PolicyPagesService } from '../policy-pages/policy-pages.service';
import { ThemesService } from '../themes/themes.service';
import { CurrencyRatesService } from '../currency-rates/currency-rates.service';
import { readSocialLinks } from '../shop/social-links';
import { RegionsService, attachRegion } from '../regions/regions.service';
import { FeaturesService } from '../features/features.service';
import { ShopAnalyticsService } from '../shop-analytics/shop-analytics.service';
import { ConversionEventsService } from '../shop-analytics/conversion-events.service';
import {
  sanitizeAttribution,
  stripAttribution,
} from '../shop-analytics/attribution';
import { minorUnitFactor, roundMoney } from '../common/currency-minor-units';
import type { CustomerRow } from '../db/types';
import {
  POLICY_PAGE_TYPES,
  type PolicyPageType,
} from '../policy-pages/policy-page-constants';
import type {
  ShopRow,
  OutletRow,
  DeliveryzoneRow,
  ThemesettingsRow,
  ShopseosettingsRow,
  BannerimageRow,
  CollectionRow,
  ProductRow,
  BrandRow,
  SurveyresponseRow,
} from '../db/types';
import {
  resolveCanonicalOrigin,
  storefrontUrl,
} from '../common/storefront-url';
import { withShopOrderNumber } from '../orders/order-number';
import { loadVisibleProductMetafields } from '../metafields/metafields.service';
import type { OrderSource } from '../orders/order-sources';
import { FulfilmentLimitsService } from '../fulfilment-limits/fulfilment-limits.service';
import type { AvailabilityQueryDto } from '../fulfilment-limits/dto/queries.dto';

// Meta descriptions render best under ~160 characters (Google truncates
// around there) — cuts at the last whole word rather than mid-word.
const META_DESCRIPTION_MAX = 160;
// A typed address shorter than this is not a usable fallback address (F9).
const MANUAL_ADDRESS_MIN_LENGTH = 10;
// What is sent to the geocoder is capped (the DTO also caps the address).
const GEOCODE_QUERY_MAX_LENGTH = 300;
// The fallback meta description is PLAIN TEXT: the description is rich-text
// HTML (sometimes stored escaped), and cutting the raw markup at 160 characters
// left an unterminated tag in the meta tag of a live shop. Text first, then cut.
function truncateDescription(description: string | null): string | null {
  const trimmed = htmlToPlainText(description);
  if (!trimmed) return null;
  // By code point, so an emoji is never cut in half.
  const chars = Array.from(trimmed);
  if (chars.length <= META_DESCRIPTION_MAX) return trimmed;
  const cut = chars.slice(0, META_DESCRIPTION_MAX).join('');
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : META_DESCRIPTION_MAX)}…`;
}

// What a list of products carries: everything, only what a product card needs, or
// (a collection's own title and description) no products at all.
export type ProductsShape = 'card' | 'none';
const CARD_TEXT_MAX = 260;
const NOT_ON_A_CARD = new Set([
  'longSummary',
  'additionalInfo',
  'attributes',
  'faqs',
  'metafields',
  'metaTitle',
  'metaDescription',
  'barcode',
]);

// A shop with 1,600 products sent megabytes of descriptions, questions and search
// texts for cards that show a photo, a name and a price. A card shows at most two
// lines of plain text, so a description is stripped (as the storefront's
// stripHtmlToText does) and cut well past that.
export function forCard(p: PublicProductResponse): PublicProductResponse {
  const card = Object.fromEntries(
    Object.entries(p).filter(([field]) => !NOT_ON_A_CARD.has(field)),
  );
  const text = p.shortSummary
    ? ''
    : String((p.description as string | null) ?? '')
        .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
  return {
    ...card,
    description:
      text.length > CARD_TEXT_MAX
        ? text.slice(
            0,
            text.lastIndexOf(' ', CARD_TEXT_MAX) + 1 || CARD_TEXT_MAX,
          )
        : text || null,
    collections: (p.collections as { id: number; name: string }[]).map((c) => ({
      id: c.id,
      name: c.name,
    })),
  };
}

const DELIVERY_PAYMENT_FLAGS = {
  card_online: 'deliveryPaymentCardOnline',
  cash_on_delivery: 'deliveryPaymentCashOnDelivery',
  card_on_delivery: 'deliveryPaymentCardOnDelivery',
} as const;
// What the buyer of a gift is told when the person receiving it would have to pay.
const GIFT_PAYMENT_MESSAGE = {
  pay_before:
    'A gift for somebody else is paid online, so that they are not asked for the money. Choose an online payment method.',
  price:
    'Paying at the door would show them the price. Untick "Do not show prices"',
  sender:
    'They will be asked to pay at the door, so this cannot be a surprise. Untick "Do not tell them who it is from"',
};

const PICKUP_PAYMENT_FLAGS = {
  card_online: 'pickupPaymentCardOnline',
  cash_on_pickup: 'pickupPaymentCashOnPickup',
  card_on_pickup: 'pickupPaymentCardOnPickup',
} as const;

// The independent (non-exclusive, non-card-processor) online providers from
// the Payment Gateways settings page — available for both delivery and
// pickup uniformly once enabled (unlike card_online, which still has its
// own separate delivery/pickup availability booleans), matching the "just a
// visibility toggle" framing the settings page uses for all of these.
export const INDEPENDENT_ONLINE_PROVIDERS = [
  'paypal',
  'tabby',
  'tamara',
] as const;

// Shape returned per product by loadPublicProductsWithRelations — replaces
// the old Prisma-payload-derived PublicProductRow/toProductResponse split
// now that assembly happens in one pass at query time (see that method).
type PublicProductResponse = Record<string, unknown>;

// Order columns naming staff, drivers or a manual payment record: never part of
// the shopper's own checkout response (a replay can return an order staff have
// since handled).
const ORDER_STAFF_COLUMNS = [
  'createdByUserId',
  'cashCollectedBy',
  'cashCollectedByDriverId',
  'manualPaymentReference',
  'adminSource',
  'deliveryPhotoHiddenAt',
  'overLimit',
  'awaitingPayment',
  'onlinePaidAt',
] as const;

const SHOP_TEXTS = [
  'name',
  'displayName',
  'description',
  'taxDisplayText',
  'heroText',
  'footerDescription',
  'metaTitle',
  'metaDescription',
] as const;

// The announcement bar: a list of lines, which an old row may hold as JSON text.
function phraseLines<T>(value: T, phrase: (t: string) => string): T {
  let lines: unknown = value;
  if (typeof lines === 'string') {
    try {
      lines = JSON.parse(lines);
    } catch {
      return phrase(lines as string) as T;
    }
  }
  return Array.isArray(lines)
    ? (lines.map((l: unknown) => (typeof l === 'string' ? phrase(l) : l)) as T)
    : value;
}

function minimumOrderMessage(
  type: 'delivery' | 'pickup',
  minimum: number,
  subtotal: number,
  currency: string,
): string {
  const money = (n: number) => `${currency} ${roundMoney(n, currency)}`;
  return `The minimum order for ${type} is ${money(minimum)}. Add ${money(minimum - subtotal)} more.`;
}

function omitKeys<T extends Record<string, unknown>>(
  row: T,
  keys: readonly string[],
): T {
  const copy: Record<string, unknown> = { ...row };
  for (const k of keys) delete copy[k];
  return copy as T;
}

@Injectable()
export class PublicService {
  constructor(
    private readonly db: DatabaseService,
    private readonly providerRegistry: PaymentProviderRegistry,
    private readonly paymentSettingsService: PaymentSettingsService,
    private readonly customersService: CustomersService,
    private readonly affiliateService: AffiliateService,
    private readonly bioLinksService: BioLinksService,
    private readonly productsService: ProductsService,
    private readonly discountsService: DiscountsService,
    private readonly orderNotificationsService: OrderNotificationsService,
    private readonly templatesService: TemplatesService,
    private readonly menuService: MenuService,
    private readonly abandonedCartsService: AbandonedCartsService,
    private readonly giftCardsService: GiftCardsService,
    private readonly storeCreditService: StoreCreditService,
    private readonly policyPagesService: PolicyPagesService,
    private readonly themesService: ThemesService,
    private readonly jwtService: JwtService,
    private readonly currencyRatesService: CurrencyRatesService,
    private readonly regionsService: RegionsService,
    private readonly features: FeaturesService,
    private readonly shopAnalyticsService: ShopAnalyticsService,
    private readonly conversionEventsService: ConversionEventsService,
    private readonly reviewsService: ReviewsService,
    private readonly codeGuessLimiter: CodeGuessLimiter,
    private readonly ordersService: OrdersService,
    private readonly newsletterConfirm: NewsletterConfirmService,
    private readonly collectionRules: CollectionRulesService,
    private readonly nomodConfirm: NomodConfirmService,
    private readonly unpaidOrders: UnpaidOrdersService,
    private readonly fulfilmentLimits: FulfilmentLimitsService,
    private readonly giftRecipients: GiftRecipientsService,
    private readonly arabic: ArabicContentService,
  ) {}

  // Backs the theme builder's live preview for a shop that hasn't published
  // yet — the most common time to actually use the builder, since a
  // merchant setting up their very first theme typically hasn't gone live.
  // assertPublished's own gate has no notion of "the shop's own staff,
  // previewing their own unpublished shop" vs. "the public" — bypassing it
  // needs real proof of the former, not just a client-suppliable
  // ?preview=true flag, which would let anyone view any unpublished shop's
  // real catalog/pricing/outlet data by guessing its slug (exactly what
  // assertPublished's own comment says must stay hidden). previewToken is a
  // separate, narrow, short-lived `typ: 'theme_preview'` token minted by
  // ThemesService.issuePreviewToken — see that method's own comment for why
  // this isn't just the staff member's real session token anymore (it
  // became an httpOnly cookie in the session-cookie migration, unreadable
  // by PreviewFrame.tsx). No DB lookup needed here: shopId rides directly
  // in the token's own claims, verified at mint time against the staff
  // member's real ctx.shopId, rather than re-derived from a `sub` user id.
  private async isAuthorizedPreview(
    shopId: number,
    previewToken?: string,
  ): Promise<boolean> {
    if (!previewToken) return false;
    let payload: { shopId?: number; typ?: string };
    try {
      payload = await this.jwtService.verifyAsync(previewToken);
    } catch {
      return false;
    }
    if (payload.typ !== 'theme_preview') return false;
    return payload.shopId === shopId;
  }

  private async assertPublishedOrPreview(
    shop: { id: number; subdomain: string; published: boolean },
    previewToken?: string,
  ) {
    if (shop.published) return;
    if (await this.isAuthorizedPreview(shop.id, previewToken)) return;
    throw new NotFoundException(`Shop '${shop.subdomain}' not found`);
  }

  // New visual theme builder's storefront-facing read. Non-preview responses
  // are cached (see ThemeConfigCache); preview responses (draft config, live
  // while the merchant edits) are never cached and require themeId, scoped
  // to this shop by ThemesService.getPublicConfig itself. Returns null when
  // the shop has no published new-system theme — the storefront falls back
  // to its existing legacy homepageLayout/topBarLayout/etc. dispatch in that
  // case (see app/[shop]/page.tsx, TopBar.tsx, Footer.tsx,
  // AnnouncementBar.tsx).
  async getThemeConfig(
    shopSlug: string,
    opts: { preview: boolean; themeId?: number },
  ) {
    const shop = await this.resolveShop(shopSlug);
    return this.themesService.getPublicConfig(shop.id, opts);
  }

  async getPolicyPage(shopSlug: string, type: string) {
    const shop = await this.resolveShop(shopSlug);
    if (!(POLICY_PAGE_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`Unknown policy page type '${type}'`);
    }
    const page = await this.policyPagesService.findPublic(
      shop.id,
      type as PolicyPageType,
    );
    const [localised] = await this.arabic.overlay(
      shop.id,
      'policypage',
      [page],
      ['content', 'metaTitle', 'metaDescription'],
    );
    return localised;
  }

  // Merchant-approved reviews only; see ReviewsService.listFeatured for the
  // gate and the exact fields returned. resolveShop 404s a missing or
  // suspended shop, assertPublished an unpublished one.
  async listFeaturedReviews(shopSlug: string, query: FeaturedReviewsQueryDto) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    return this.reviewsService.listFeatured(shop.id, query);
  }

  // For the theme builder's "Customer rating" block. A shop that has not put the block on its
  // live site has not chosen to show its rating, so nobody else is told what it is.
  async getRatingSummary(shopSlug: string, previewToken?: string) {
    const shop = await this.resolveShop(shopSlug);
    const preview = await this.isAuthorizedPreview(shop.id, previewToken);
    if (!preview) {
      this.assertPublished(shop);
      const config = await this.themesService.getPublicConfig(shop.id, {
        preview: false,
      });
      const shown = config?.sections.some(
        (s) =>
          s.visible &&
          s.blocks.some((b) => b.type === 'rating_badge' && b.visible),
      );
      if (!shown) return { summary: null };
    }
    return { summary: await this.reviewsService.ratingSummary(shop.id) };
  }

  async captureAbandonedCart(shopSlug: string, dto: CaptureAbandonedCartDto) {
    const shop = await this.resolveShop(shopSlug);
    return this.abandonedCartsService.capture(shop.id, dto);
  }

  async recoverAbandonedCart(token: string) {
    return this.abandonedCartsService.resolveByToken(token);
  }

  async validateGiftCard(
    shopSlug: string,
    dto: ValidateGiftCardDto,
    clientIp?: string,
  ) {
    const shop = await this.resolveShop(shopSlug);
    // Reserved before the lookup (see CodeGuessLimiter): every failure of a gift
    // card code reveals that it exists, so a failure keeps its slot.
    const ticket = this.codeGuessLimiter.reserve(shop.id, clientIp, dto.code);
    let result: EvaluateGiftCardResult;
    try {
      result = await this.giftCardsService.validateCode(shop.id, dto.code);
    } catch (err) {
      ticket.refund();
      throw err;
    }
    if (result.valid) {
      ticket.refund();
      return result;
    }
    // One answer for every failure, no reason and never a balance.
    return { valid: false, message: GENERIC_GIFT_CARD_MESSAGE };
  }

  // Settles a public discount-code attempt reserved with CodeGuessLimiter: an
  // answer that confirms or denies existence (not found, inactive, not started,
  // expired) keeps its slot and is collapsed to one message; a valid code or a
  // rejection that needs the code to exist (minimum purchase, limits,
  // eligibility) gives the slot back and is returned as it is.
  private settleDiscount<T extends EvaluateResult>(
    ticket: CodeGuessTicket,
    result: T,
  ): T {
    if (result.valid || !isDiscountExistenceOracle(result.reason)) {
      ticket.refund();
    }
    return toPublicDiscountResult(result);
  }

  // No dedicated module for this — it's a single insert-or-409, not enough
  // surface to justify a service of its own the way abandoned carts/gift
  // cards have. Dedup is enforced by the table's own (shopId, email) unique
  // index (see that migration's comment for why this isn't `customer`), not
  // a pre-check — same TOCTOU-avoidance reasoning as the webhook/discount
  // idempotency patterns elsewhere in this codebase.
  async subscribeNewsletter(shopSlug: string, dto: SubscribeNewsletterDto) {
    const shop = await this.resolveShop(shopSlug);
    // MKT-1: with email_campaigns on this records the subscription UNCONFIRMED and
    // mails a double opt-in link; with it off it is the plain insert it always was.
    return this.newsletterConfirm.subscribe(shop, dto.email);
  }

  async getShop(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    const themeRows = await this.db.query<(ThemesettingsRow & RowDataPacket)[]>(
      `SELECT * FROM themesettings WHERE shopId = ?`,
      [shop.id],
    );
    const theme = themeRows[0] ?? null;
    const seoRows = await this.db.query<(ShopseosettingsRow & RowDataPacket)[]>(
      `SELECT * FROM shopseosettings WHERE shopId = ?`,
      [shop.id],
    );
    const seo = seoRows[0] ?? null;
    // Effective values (platform override, else the merchant's toggle) for THIS
    // shop only: shop.id came from the slug above, so no other shop's state is
    // reachable, and only the resolved booleans leave, never override metadata.
    const flags = await this.features.getFlags(shop.id);
    // Which of the independent online providers (PayPal/Tabby/Tamara) the
    // storefront should offer as their own selectable payment methods —
    // reuses PaymentSettingsService.isEnabled, the exact same enabled/
    // default-state resolution the admin settings page and order-creation
    // both use, so what's shown here always matches what checkout will
    // actually accept. Whether *any* card processor (Nomod/Stripe) is
    // active — used to gate card_online client-side alongside the existing
    // deliveryPaymentCardOnline/pickupPaymentCardOnline booleans, so a shop
    // that's explicitly disabled both processors doesn't show a "Pay
    // online" option that would 500 at checkout.
    const [
      enabledPaymentProviders,
      cardProcessorEnabled,
      banners,
      publishedPolicyPages,
      tabbyPromo,
      tamaraPublicKey,
      analytics,
    ] = await Promise.all([
      Promise.all(
        INDEPENDENT_ONLINE_PROVIDERS.map(async (p) => ({
          provider: p,
          // F8: usable, not merely toggled on (a gateway with no credentials is
          // not a payment method the shopper can complete).
          enabled: await this.paymentSettingsService.isUsable(shop.id, p),
        })),
      ).then((results) =>
        results.filter((r) => r.enabled).map((r) => r.provider),
      ),
      this.paymentSettingsService.isUsable(shop.id, shop.paymentGateway),
      this.db.query<(BannerimageRow & RowDataPacket)[]>(
        `SELECT * FROM bannerimage WHERE shopId = ? ORDER BY \`order\` ASC`,
        [shop.id],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT type FROM policypage WHERE shopId = ?`,
        [shop.id],
      ),
      // Public-safe (see resolvePublicWidgetKey's own comment) — drives the
      // PDP's Tabby/Tamara installment-promo widgets, entirely separate from
      // enabledPaymentProviders above (checkout method availability).
      // Public key + merchant code + the two banner switches only; the
      // secret key and webhook secret are never part of this.
      this.paymentSettingsService.resolveTabbyPromo(shop.id),
      this.paymentSettingsService.resolvePublicWidgetKey(shop.id, 'tamara'),
      // MKT-4: public pixel / measurement ids only, and only the configured
      // ones (null when none). The Meta CAPI token and test event code are not
      // part of this and never leave the server.
      this.shopAnalyticsService.resolvePublicConfig(shop.id),
    ]);
    // Only the types a merchant has actually written content for — the
    // footer never links to a policy type with no content (see
    // components/Footer.tsx), so it needs to know which ones are real
    // without a second round-trip per type.
    const policyPageTypes = publishedPolicyPages.map((p) => p.type as string);
    // Deliberately not a full `...shop` spread — this is public, unauthenticated
    // data, so only the fields the storefront actually needs are exposed
    // (nothing that reads as internal/back-office, even though nothing on
    // this model is a secret today).
    const answer = {
      // Exposed (unlike most internal shop flags) specifically so the
      // storefront itself can render a "Coming soon" placeholder with the
      // shop's own branding for an unpublished shop, rather than the shop
      // being unreachable outright — see ShopLayoutClient. Every other
      // content-serving endpoint below (products/collections/outlets/
      // checkout) is still hard-gated server-side via assertPublished,
      // regardless of what this field says client-side.
      published: shop.published,
      // The single host this shop's pages are canonicalised to (SEO); see
      // canonical-origin.ts for why an unverified custom domain does not
      // count. Resolved server-side so the storefront never has to know the
      // root domain or the verification rules.
      canonicalOrigin: resolveCanonicalOrigin(shop),
      name: shop.name,
      displayName: shop.displayName,
      // Footer bottom-bar copyright line and (for policy content authorship
      // attribution, not currently used beyond that) — mirrors the exact
      // same trademarkFormat-driven name choice as admin's own Business
      // Information preview (see that page's trademarkPresets).
      legalName: shop.legalName,
      trademarkFormat: shop.trademarkFormat,
      email: shop.email,
      // Theme's own logo (set on the Theme tab, governs the storefront
      // specifically) takes precedence; falls back to the general business
      // logo (Business Information) if a merchant hasn't set a
      // storefront-specific one.
      logoUrl: theme?.logoUrl ?? shop.logoUrl,
      description: shop.description,
      currency: shop.currency,
      defaultLanguage: shop.defaultLanguage,
      whatsappCountryCode: shop.whatsappCountryCode,
      whatsappNumber: shop.whatsappNumber,
      whatsappFloatingButtonEnabled: flags.whatsapp_floating_button,
      disableStoreCart: shop.disableStoreCart,
      cartDisabledMode: shop.cartDisabledMode,
      socialLinks: readSocialLinks(shop.socialLinks),
      productDisplayOrientation: shop.productDisplayOrientation,
      productImageZoomEnabled: flags.product_image_zoom,
      showCollectionMenu: flags.collection_menu,
      // Boolean only: the storefront register form shows its code step.
      phoneOtpRequired: flags.phone_otp_register,
      taxRate: trimDecimal(shop.taxRate),
      taxInclusive: shop.taxInclusive,
      taxDisplayText: shop.taxDisplayText,
      allowSameDayOrders: shop.allowSameDayOrders,
      allowNextDayOrders: shop.allowNextDayOrders,
      giftOptions: Boolean(shop.giftOptionsEnabled),
      // Only there when it is on: the account page then asks for the shopper's companies.
      ...(flags.company_sales ? { companySales: true } : {}),
      defaultDeliveryFee: trimDecimal(shop.defaultDeliveryFee),
      deliveryTimeSlotGapMinutes: shop.deliveryTimeSlotGapMinutes,
      pickupTimeSlotGapMinutes: shop.pickupTimeSlotGapMinutes,
      // Null for a shop that promises no time: the columns hold a default then.
      estimatedDeliveryTimeFrom: shop.showDeliveryTime
        ? shop.estimatedDeliveryTimeFrom
        : null,
      estimatedDeliveryTimeTo: shop.showDeliveryTime
        ? shop.estimatedDeliveryTimeTo
        : null,
      estimatedDeliveryTimeUnit: shop.showDeliveryTime
        ? shop.estimatedDeliveryTimeUnit
        : null,
      // #13 — the storefront resolves the "Today / Tomorrow" earliest-
      // delivery label against these two, in the shop's timezone.
      timezone: shop.timezone,
      sameDayCutoffTime: shop.sameDayCutoffTime,
      pickupPreparationTimeMinutes: shop.pickupPreparationTimeMinutes,
      deliveryPreparationTimeMinutes: shop.deliveryPreparationTimeMinutes,
      businessHours: shop.businessHours,
      deliveryHours: shop.deliveryHours,
      pickupHours: shop.pickupHours,
      deliveryPaymentCardOnline: shop.deliveryPaymentCardOnline,
      deliveryPaymentCashOnDelivery: shop.deliveryPaymentCashOnDelivery,
      deliveryPaymentCardOnDelivery: shop.deliveryPaymentCardOnDelivery,
      pickupPaymentCardOnline: shop.pickupPaymentCardOnline,
      pickupPaymentCashOnPickup: shop.pickupPaymentCashOnPickup,
      pickupPaymentCardOnPickup: shop.pickupPaymentCardOnPickup,
      cardProcessorEnabled,
      // Which gateway "Pay online" goes to (null when none is usable), so the
      // storefront can name it. A name only, never a credential.
      cardProcessor: cardProcessorEnabled ? shop.paymentGateway : null,
      enabledPaymentProviders,
      tabbyPublicKey: tabbyPromo?.publicKey ?? null,
      tabbyMerchantCode: tabbyPromo?.merchantCode ?? null,
      tabbyPromoOnProduct: tabbyPromo?.onProduct ?? false,
      tabbyPromoOnCart: tabbyPromo?.onCart ?? false,
      tamaraPublicKey,
      analytics,
      brandColor: theme?.brandColor ?? null,
      secondaryColor: theme?.secondaryColor ?? null,
      bannerUrl: theme?.bannerUrl ?? null,
      heroText: theme?.heroText ?? null,
      faviconUrl: theme?.faviconUrl ?? null,
      fontFamily: theme?.fontFamily ?? null,
      footerLogoUrl: theme?.footerLogoUrl ?? null,
      footerDescription: theme?.footerDescription ?? null,
      notificationText: theme?.notificationText ?? null,
      contactNumbers: theme?.contactNumbers ?? null,
      announcementBarEnabled: theme?.announcementBarEnabled ?? false,
      announcementBarScrolling: theme?.announcementBarScrolling ?? false,
      // Real multi-image slideshow banners — replaces bannerUrl's
      // single-image stand-in below (kept for backward compat / non-
      // slideshow layouts that only ever wanted one image; see
      // ClassicHero, which still reads bannerUrl directly).
      banners: banners.map((b) => ({
        id: b.id,
        url: b.url,
        linkUrl: b.linkUrl,
        order: b.order,
      })),
      policyPageTypes,
      // Raw per-key overrides, unresolved — the storefront applies its own
      // per-key defaults client-side (see shop-context.tsx's applyTheme),
      // same precedent as brandColor/secondaryColor/fontFamily above rather
      // than resolving defaults server-side like ogImage's fallback chain.
      colors: theme?.colors ?? null,
      homepageLayout: theme?.homepageLayout ?? 'classic',
      // Phase C — see theme/constants.ts. Same "always a real value,
      // defaults to current behavior" rule as homepageLayout.
      homeTabMode: theme?.homeTabMode ?? 'templates',
      // Theme Customizer v2 — see theme/constants.ts. Same "always a real
      // value, defaults to current behavior" rule as homepageLayout.
      topBarLayout: theme?.topBarLayout ?? 'logo_left',
      iconStyle: theme?.iconStyle ?? 'outline',
      buttonRadius: theme?.buttonRadius ?? 'rounded',
      buttonFill: theme?.buttonFill ?? 'solid',
      pdpLayout: theme?.pdpLayout ?? 'gallery_left',
      cartLayout: theme?.cartLayout ?? 'full_page',
      checkoutLayout: theme?.checkoutLayout ?? 'single_page',
      footerLayout: theme?.footerLayout ?? 'columns',
      headerDensity: theme?.headerDensity ?? 'regular',
      footerDensity: theme?.footerDensity ?? 'regular',
      // Home tab "collections" mode's own grid settings — see
      // theme/constants.ts's own comment.
      collectionsGridColumns: theme?.collectionsGridColumns ?? 3,
      collectionsGridGap: theme?.collectionsGridGap ?? 'md',
      collectionsGridShowTitle: theme?.collectionsGridShowTitle ?? true,
      collectionsGridImageAspectRatio:
        theme?.collectionsGridImageAspectRatio ?? 'portrait',
      metaTitle: seo?.metaTitle ?? null,
      metaDescription: seo?.metaDescription ?? null,
      // Falls back to Theme's banner, then its logo, then the general
      // business logo — a merchant who's set up Theme but not SEO
      // specifically still gets a real image in shared link previews
      // instead of nothing.
      ogImage:
        seo?.ogImage ??
        theme?.bannerUrl ??
        theme?.logoUrl ??
        shop.logoUrl ??
        null,
      keywords: seo?.keywords ?? null,
      // Null unless the owner turned Arabic on for shoppers.
      arabic: shop.arabicEnabled ? { first: Boolean(shop.arabicFirst) } : null,
    };
    const phrase = await this.arabic.forRequest(shop.id);
    if (!phrase) return answer;
    for (const field of SHOP_TEXTS) {
      const text = answer[field];
      if (typeof text === 'string') answer[field] = phrase(text);
    }
    answer.notificationText = phraseLines(answer.notificationText, phrase);
    return answer;
  }

  async listCollections(shopSlug: string, previewToken?: string) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    // Explicit columns: the rule config (collectionType, matchMode), shopId and
    // createdAt are internal and the storefront renders none of them.
    const rows = await this.db.query<(CollectionRow & RowDataPacket)[]>(
      `SELECT id, name, slug, displayOrder, image, icon, isFeatured, parentCollectionId, description, defaultSort
       FROM collection WHERE shopId = ? ORDER BY displayOrder ASC, name ASC`,
      [shop.id],
    );
    return this.arabic.overlay(shop.id, 'collection', rows, [
      'name',
      'description',
    ]);
  }

  // Storefront brand filter — only brands that have at least one Available
  // product, so the filter never lists a brand that would match nothing.
  // The regions the storefront's address forms offer: those of this shop's own
  // country. Reference data, so no preview-token handling is needed.
  async listRegions(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    return this.regionsService.listForShop(shop.id);
  }

  async listPublicBrands(shopSlug: string, previewToken?: string) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const brands = await this.db.query<RowDataPacket[]>(
      `SELECT b.id, b.name, b.logoUrl
       FROM brand b
       WHERE b.shopId = ?
         AND EXISTS (
           SELECT 1 FROM product p
           WHERE p.brandId = b.id AND ${publicProductSql('p')}
         )
       ORDER BY b.name ASC`,
      [shop.id],
    );
    const phrase = await this.arabic.forRequest(shop.id);
    if (phrase) for (const b of brands) b.name = phrase(b.name as string);
    return brands;
  }

  // Collection (taxonomy node) detail page — /[shop]/collections/[slug].
  // Reuses the same loadPublicProductsWithRelations shape listProducts
  // already returns, filtered the same way listProducts' collectionId
  // param already is.
  // Bug 3 QA-sweep fix: this used the no-bypass assertPublished, unlike its
  // sibling listCollections just above (assertPublishedOrPreview) — an
  // unpublished shop's own staff previewing the theme builder's Collection
  // page template always 404'd here, even with a valid previewToken. Same
  // fix applied to getProductBySlug below (the Product page template hit
  // the identical wall) — every OTHER assertPublished call site in this
  // file is left untouched, several deliberately (see e.g. checkout's own
  // comment a few hundred lines up); this is scoped to exactly the two
  // page-detail reads the builder's page switcher needs.
  async getCollectionBySlug(
    shopSlug: string,
    slug: string,
    outletId?: number,
    previewToken?: string,
    shape?: ProductsShape,
  ) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const collections = await this.db.query<(CollectionRow & RowDataPacket)[]>(
      `SELECT * FROM collection WHERE shopId = ? AND slug = ? LIMIT 1`,
      [shop.id, slug],
    );
    const [collection] = await this.arabic.overlay(
      shop.id,
      'collection',
      collections,
      ['name', 'description', 'metaTitle', 'metaDescription'],
    );
    if (!collection) {
      throw new NotFoundException(`Collection '${slug}' not found`);
    }
    // Automated collections evaluate their conditions at read time; manual ones
    // read the hand-picked links, exactly as before.
    const productIds =
      shape === 'none'
        ? []
        : collection.collectionType === 'automated'
          ? await this.collectionRules.availableProductIds(
              shop.id,
              collection.id,
              collection.matchMode as MatchMode,
            )
          : (
              await this.db.query<RowDataPacket[]>(
                `SELECT p.id FROM product p
       JOIN productcollection pc ON pc.productId = p.id
       WHERE p.shopId = ? AND ${publicProductSql('p')} AND pc.collectionId = ?
       ORDER BY p.id ASC`,
                [shop.id, collection.id],
              )
            ).map((r) => r.id as number);
    const [products, salesCounts] = await Promise.all([
      this.loadPublicProductsWithRelations(productIds, shop.id, outletId),
      this.loadSalesCounts(productIds),
    ]);
    return {
      id: collection.id,
      name: collection.name,
      slug: collection.slug,
      image: collection.image,
      icon: collection.icon ?? null,
      description: collection.description,
      metaTitle: collection.metaTitle ?? null,
      metaDescription: collection.metaDescription ?? null,
      parentCollectionId: collection.parentCollectionId,
      // NULL = the page's own default (Newest); see collections/collection-sort.ts
      defaultSort: collection.defaultSort ?? null,
      products: productIds
        .map((id) => products.get(id))
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map((p) => ({
          ...(shape === 'card' ? forCard(p) : p),
          salesCount: salesCounts.get(p.id as number) ?? 0,
        })),
    };
  }

  // "Best selling" sort on the storefront collection page (storefront-v2
  // Phase 2B) — units sold, excluding cancelled orders, same convention
  // ReportsService's Product Sales Report already uses. Scoped to this
  // collection's own product ids rather than added to every public product
  // listing endpoint, since it's the only sort that needs it.
  private async loadSalesCounts(
    productIds: number[],
  ): Promise<Map<number, number>> {
    const counts = new Map<number, number>();
    if (productIds.length === 0) return counts;
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT oi.productId AS productId, SUM(oi.quantity) AS sold
       FROM orderitem oi
       JOIN \`order\` o ON o.id = oi.orderId
       WHERE o.awaitingPayment = 0 AND oi.productId IN (${productIds.map(() => '?').join(', ')}) AND o.status != 'cancelled'
       GROUP BY oi.productId`,
      productIds,
    );
    for (const row of rows) {
      counts.set(row.productId as number, Number(row.sold));
    }
    return counts;
  }

  // Storefront Home tab, 'templates' mode (see themesettings.homeTabMode) —
  // one section per active Template, each with its own resolved (and
  // capped) product list. Shop-scale template counts make resolving every
  // one on every homepage request cheap enough not to need caching.
  async getHomepageTemplates(shopSlug: string, outletId?: number) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const templates = await this.arabic.overlay(
      shop.id,
      'template',
      await this.db.query<(RowDataPacket & { id: number })[]>(
        `SELECT * FROM template WHERE shopId = ? AND isActive = 1 ORDER BY displayOrder ASC, title ASC`,
        [shop.id],
      ),
      ['title', 'description'],
    );
    const HOMEPAGE_SECTION_PRODUCT_CAP = 12;
    return Promise.all(
      templates.map(async (template) => {
        const productIds = (
          await this.templatesService.resolveProductIds(shop.id, {
            id: template.id as number,
            type: template.type as string,
            rules: template.rules,
          })
        ).slice(0, HOMEPAGE_SECTION_PRODUCT_CAP);
        const products = await this.loadPublicProductsWithRelations(
          productIds,
          shop.id,
          outletId,
        );
        const ordered = productIds
          .map((id) => products.get(id))
          .filter((p): p is NonNullable<typeof p> => !!p);
        return {
          id: template.id,
          title: template.title,
          slug: template.slug,
          description: template.description,
          products: ordered,
        };
      }),
    );
  }

  async getMenu(shopSlug: string, previewToken?: string) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const menu = await this.menuService.listPublic(shop);
    return requestLanguage() === 'ar'
      ? menuInArabic(this.arabic, shop.id, menu)
      : menu;
  }

  async listBioLinks(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const links = await this.bioLinksService.listPublic(shop);
    const phrase = await this.arabic.forRequest(shop.id);
    return phrase
      ? links.map((l) => ({ ...l, label: phrase(l.label) }))
      : links;
  }

  // Raw bio-specific overrides only — the storefront resolves the
  // fallback-to-Theme/shop-meta chain itself, reusing the shop fields this
  // same GET /public/:shopSlug already returns (see BioLinksService.getPublicPageConfig).
  async getBioPageConfig(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const page = await this.bioLinksService.getPublicPageConfig(shop.id);
    const phrase = await this.arabic.forRequest(shop.id);
    if (phrase) {
      for (const f of ['description', 'metaTitle', 'metaDescription'] as const)
        if (page[f]) page[f] = phrase(page[f]);
    }
    return page;
  }

  async listTemplates(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    return this.arabic.overlay(
      shop.id,
      'template',
      await this.templatesService.listPublic(shop.id),
      ['title', 'description'],
    );
  }

  // Product formatting reuses loadPublicProductsWithRelations (the exact
  // same shape listProducts/getProduct return) rather than TemplatesService
  // duplicating that — it only ever resolves an ordered productId list
  // (MANUAL's own order, or RULE_BASED's newest-first), see its own
  // resolveProductIds. WHERE id IN (...) doesn't preserve order, so results
  // are re-sorted here to match.
  async cartNames(
    shopSlug: string,
    productIds: number[],
    variantIds: number[],
  ) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    return cartNames(this.db, this.arabic, shop.id, productIds, variantIds);
  }

  async getTemplate(shopSlug: string, slug: string, outletId?: number) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const resolved = await this.templatesService.getPublicBySlug(shop.id, slug);
    if (!resolved) {
      throw new NotFoundException(`Template '${slug}' not found`);
    }
    const { productIds } = resolved;
    const [summary] = await this.arabic.overlay(
      shop.id,
      'template',
      [resolved.summary],
      ['title', 'description'],
    );

    const products = await this.loadPublicProductsWithRelations(
      productIds,
      shop.id,
      outletId,
    );
    const ordered = productIds
      .map((id) => products.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p);

    return {
      id: summary.id,
      title: summary.title,
      slug: summary.slug,
      description: summary.description,
      image: summary.image,
      products: ordered,
    };
  }

  async listProducts(
    shopSlug: string,
    outletId?: number,
    collectionId?: number,
    isCheckoutAddon?: boolean,
    previewToken?: string,
    brandId?: number,
    opts: { limit?: number; shape?: ProductsShape } = {},
  ) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const conditions = ['shopId = ?', publicProductSql()];
    const params: QueryParam[] = [shop.id];
    let automatedIds: number[] | null = null;
    if (collectionId !== undefined) {
      const [coll] = await this.db.query<RowDataPacket[]>(
        `SELECT collectionType, matchMode FROM collection WHERE id = ? AND shopId = ?`,
        [collectionId, shop.id],
      );
      if (coll?.collectionType === 'automated') {
        automatedIds = await this.collectionRules.availableProductIds(
          shop.id,
          collectionId,
          coll.matchMode as MatchMode,
        );
        if (automatedIds.length === 0) return [];
        conditions.push(`id IN (${automatedIds.map(() => '?').join(', ')})`);
        params.push(...automatedIds);
      } else {
        conditions.push(
          'EXISTS (SELECT 1 FROM productcollection pc WHERE pc.productId = product.id AND pc.collectionId = ?)',
        );
        params.push(collectionId);
      }
    }
    if (isCheckoutAddon !== undefined) {
      conditions.push('isCheckoutAddon = ?');
      params.push(isCheckoutAddon);
    }
    if (brandId !== undefined) {
      conditions.push('brandId = ?');
      params.push(brandId);
    }
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE ${conditions.join(' AND ')} ORDER BY id ASC${opts.limit ? ' LIMIT ?' : ''}`,
      opts.limit ? [...params, opts.limit] : params,
    );
    const productIds = rows.map((r) => r.id as number);
    const products = await this.loadPublicProductsWithRelations(
      productIds,
      shop.id,
      outletId,
    );
    return productIds
      .map((id) => products.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => (opts.shape === 'card' ? forCard(p) : p));
  }

  async getProduct(shopSlug: string, id: number, outletId?: number) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const products = await this.loadPublicProductsWithRelations(
      [id],
      shop.id,
      outletId,
    );
    const product = products.get(id);
    if (!product) {
      throw new NotFoundException(`Product ${id} not found`);
    }
    return product;
  }

  // Slug-based lookup for the storefront's canonical product URL — kept as
  // a sibling to getProduct (by id) rather than replacing it, since the
  // storefront's old id-based route still needs to resolve a product (to
  // find its slug and redirect) without breaking existing shared links.
  async getProductBySlug(
    shopSlug: string,
    slug: string,
    outletId?: number,
    previewToken?: string,
  ) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE slug = ? AND shopId = ? AND ${publicProductSql()} LIMIT 1`,
      [slug, shop.id],
    );
    const row = rows[0];
    if (!row) {
      throw new NotFoundException(`Product '${slug}' not found`);
    }
    const id = row.id as number;
    const products = await this.loadPublicProductsWithRelations(
      [id],
      shop.id,
      outletId,
    );
    return products.get(id)!;
  }

  // Template-first, same-collection fallback — see RelatedProducts.tsx on
  // the storefront and TemplatesService.findRelatedProductIds for why this
  // didn't exist before Phase 8.4 (no product -> template reverse lookup
  // on the backend, only template -> products).
  async getRelatedProducts(shopSlug: string, slug: string, outletId?: number) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const productRows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM product WHERE slug = ? AND shopId = ? AND ${publicProductSql()} LIMIT 1`,
      [slug, shop.id],
    );
    const productRow = productRows[0];
    if (!productRow) {
      throw new NotFoundException(`Product '${slug}' not found`);
    }
    const productId = productRow.id as number;

    let relatedIds = await this.templatesService.findRelatedProductIds(
      shop.id,
      productId,
    );

    if (relatedIds.length === 0) {
      const collectionRows = await this.db.query<RowDataPacket[]>(
        `SELECT collectionId FROM productcollection WHERE productId = ? LIMIT 1`,
        [productId],
      );
      const collectionId = collectionRows[0]?.collectionId as
        number | undefined;
      if (collectionId !== undefined) {
        const rows = await this.db.query<RowDataPacket[]>(
          `SELECT p.id FROM product p
           JOIN productcollection pc ON pc.productId = p.id
           WHERE p.shopId = ? AND ${publicProductSql('p')} AND p.id != ? AND pc.collectionId = ?
           LIMIT 4`,
          [shop.id, productId, collectionId],
        );
        relatedIds = rows.map((r) => r.id as number);
      }
    }

    if (relatedIds.length === 0) return [];

    const products = await this.loadPublicProductsWithRelations(
      relatedIds,
      shop.id,
      outletId,
    );
    return relatedIds
      .map((id) => products.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p);
  }

  // Public entry point for resolving an arbitrary, caller-owned id list to
  // storefront product-card shapes — used by CustomerAccountService for the
  // wishlist (which stores bare product ids). Preserves the caller's id
  // order (WHERE id IN (...) does not) and drops any id that no longer
  // resolves to an Available product in this shop, which is the whole
  // deleted/archived-product story: nothing to sync, the read just filters.
  // `aggregateStock` sums stock across every outlet (see the loader); when
  // set, outletId is forced off so product- and variant-level stock stay
  // consistent.
  async getProductsByIds(
    shopId: number,
    ids: number[],
    opts: { outletId?: number; aggregateStock?: boolean } = {},
  ): Promise<PublicProductResponse[]> {
    if (ids.length === 0) return [];
    const aggregateStock = opts.aggregateStock ?? false;
    const products = await this.loadPublicProductsWithRelations(
      ids,
      shopId,
      aggregateStock ? undefined : opts.outletId,
      aggregateStock,
    );
    return ids
      .map((id) => products.get(id))
      .filter((p): p is PublicProductResponse => !!p);
  }

  // Batch-loads every relation the old publicProductInclude used to fetch
  // in one Prisma nested include, as separate WHERE...IN queries grouped in
  // JS (same technique as ProductsService.loadProductsWithRelations), and
  // assembles the final public response shape directly — there's no
  // separate toProductResponse step since nothing else consumes the
  // intermediate shape. Always re-filters by shopId + status: 'Available'
  // even though every caller already resolved its own id list that way, as
  // defense in depth against a stale/cross-shop id slipping through.
  private async loadPublicProductsWithRelations(
    productIds: number[],
    shopId: number,
    outletId: number | undefined,
    // When true, product-level stockQuantity is SUM(stockQuantity) across
    // every outlet of the shop instead of one resolved outlet — used by the
    // wishlist page, which has no outlet context but still needs the "Out of
    // stock" treatment to fire on total <= 0. Ignores outletId (callers pass
    // undefined alongside it); variant-level stock stays null in this mode,
    // same as the no-outlet path. ponytail: sums all outlets, not just
    // active ones — a per-outlet-active filter is a refinement nobody asked
    // for.
    aggregateStock = false,
  ): Promise<Map<number, PublicProductResponse>> {
    const result = new Map<number, PublicProductResponse>();
    if (productIds.length === 0) return result;
    const idList = productIds.map(() => '?').join(', ');

    // outletId's `?` (in a JOIN clause) appears before the WHERE clause's
    // `?`s in the SQL text below — params must be in that same order since
    // .query() binds positionally, not by clause (see
    // ProductsService.loadIngredientLinks's own comment on this).
    const variantStockJoin =
      outletId !== undefined
        ? 'LEFT JOIN outletingredientstock vois ON vois.ingredientId = vshadow.id AND vois.outletId = ?'
        : '';
    const variantStockColumn =
      outletId !== undefined
        ? 'vois.stockQuantity AS variantStockQuantity'
        : 'NULL AS variantStockQuantity';
    const variantParams: QueryParam[] =
      outletId !== undefined ? [outletId, ...productIds] : productIds;

    const productStockJoin = aggregateStock
      ? 'LEFT JOIN outletingredientstock ois ON ois.ingredientId = ing.id'
      : outletId !== undefined
        ? 'LEFT JOIN outletingredientstock ois ON ois.ingredientId = ing.id AND ois.outletId = ?'
        : '';
    const productStockColumn = aggregateStock
      ? 'SUM(ois.stockQuantity) AS stockQuantity'
      : outletId !== undefined
        ? 'ois.stockQuantity AS stockQuantity'
        : 'NULL AS stockQuantity';
    const productStockGroupBy = aggregateStock
      ? 'GROUP BY ing.shadowProductId'
      : '';
    const productStockParams: QueryParam[] =
      !aggregateStock && outletId !== undefined
        ? [outletId, ...productIds]
        : productIds;

    const [
      products,
      collectionLinks,
      images,
      attributes,
      faqs,
      options,
      variants,
      shadowStock,
      brands,
      shopRows,
      metafieldsByProduct,
    ] = await Promise.all([
      this.db.query<(ProductRow & RowDataPacket)[]>(
        // DATE_FORMAT alias shadows the raw `newUntil` from `*` so it's a
        // 'YYYY-MM-DD' string (or null), never a timezone-ambiguous Date —
        // resolveProductIsNew compares it against today's date-key in the
        // shop's timezone below.
        `SELECT *, DATE_FORMAT(newUntil, '%Y-%m-%d') AS newUntil FROM product WHERE id IN (${idList}) AND shopId = ? AND ${publicProductSql()}`,
        [...productIds, shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT pc.productId, c.id, c.name, c.slug, c.image, c.displayOrder, c.isFeatured, c.parentCollectionId
         FROM productcollection pc JOIN collection c ON c.id = pc.collectionId WHERE pc.productId IN (${idList})`,
        productIds,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM productimage WHERE productId IN (${idList}) ORDER BY \`order\` ASC`,
        productIds,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM productattribute WHERE productId IN (${idList}) ORDER BY \`order\` ASC`,
        productIds,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT * FROM productfaq WHERE productId IN (${idList}) ORDER BY \`order\` ASC`,
        productIds,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT po.*, pov.id AS valueId, pov.value AS valueValue, pov.order AS valueOrder, pov.color AS valueColor
         FROM productoption po
         LEFT JOIN productoptionvalue pov ON pov.optionId = po.id
         WHERE po.productId IN (${idList})
         ORDER BY po.\`order\` ASC, pov.\`order\` ASC`,
        productIds,
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT v.*, img.url AS imageUrl,
                ov1.value AS optionValue1Value, ov2.value AS optionValue2Value, ov3.value AS optionValue3Value,
                ${variantStockColumn}
         FROM productvariant v
         LEFT JOIN productimage img ON img.id = v.imageId
         LEFT JOIN productoptionvalue ov1 ON ov1.id = v.optionValue1Id
         LEFT JOIN productoptionvalue ov2 ON ov2.id = v.optionValue2Id
         LEFT JOIN productoptionvalue ov3 ON ov3.id = v.optionValue3Id
         LEFT JOIN ingredient vshadow ON vshadow.shadowVariantId = v.id
         ${variantStockJoin}
         WHERE v.productId IN (${idList})
         ORDER BY v.\`order\` ASC`,
        variantParams,
      ),
      // Only ever a shadow ingredient's stock (see
      // ingredient.shadowProductId's schema comment) — null for a
      // usesIngredients:true product, which never surfaces its real
      // recipe/ingredient stock to a shopper.
      this.db.query<RowDataPacket[]>(
        `SELECT ing.shadowProductId AS productId, ${productStockColumn}
         FROM ingredient ing
         ${productStockJoin}
         WHERE ing.shadowProductId IN (${idList})
         ${productStockGroupBy}`,
        productStockParams,
      ),
      this.db.query<(BrandRow & RowDataPacket)[]>(
        `SELECT DISTINCT b.id, b.name, b.logoUrl
         FROM brand b JOIN product p ON p.brandId = b.id
         WHERE p.id IN (${idList})`,
        productIds,
      ),
      // Shop timezone for the "is this product still New" expiry check —
      // must be the SHOP's tz, not the server's (stakeholder #6).
      this.db.query<RowDataPacket[]>(`SELECT timezone FROM shop WHERE id = ?`, [
        shopId,
      ]),
      // Storefront-visible custom fields only (visibleOnStorefront = 1), one
      // query for the whole list. Hidden fields are never selected.
      loadVisibleProductMetafields(this.db, shopId, productIds),
    ]);
    const shopTimezone =
      (shopRows[0]?.timezone as string | undefined) || 'Asia/Dubai';
    // Per-product tax rate for the storefront's cart/checkout quote (B3). ONE
    // shop-wide query, the same resolution rule resolveOrderItems uses (the
    // product's own class, else the shop default) - so the quote the customer
    // sees is derived from the same rates the server will charge, rather than
    // from a second source of truth.
    const taxClasses = await this.db.query<RowDataPacket[]>(
      `SELECT id, rate, isDefault FROM taxclass WHERE shopId = ?`,
      [shopId],
    );
    const taxRateByClassId = new Map(
      taxClasses.map((t) => [t.id as number, Number(t.rate)]),
    );
    const defaultTaxRate = Number(
      taxClasses.find((t) => t.isDefault === true)?.rate ?? 0,
    );
    const brandById = new Map(
      brands.map((b) => [b.id, { id: b.id, name: b.name, logoUrl: b.logoUrl }]),
    );

    const collectionsByProduct = new Map<number, RowDataPacket[]>();
    for (const row of collectionLinks) {
      const list = collectionsByProduct.get(row.productId as number) ?? [];
      list.push(row);
      collectionsByProduct.set(row.productId as number, list);
    }
    const imagesByProduct = new Map<number, RowDataPacket[]>();
    for (const row of images) {
      const list = imagesByProduct.get(row.productId as number) ?? [];
      list.push(row);
      imagesByProduct.set(row.productId as number, list);
    }
    const attributesByProduct = new Map<number, RowDataPacket[]>();
    for (const row of attributes) {
      const list = attributesByProduct.get(row.productId as number) ?? [];
      list.push(row);
      attributesByProduct.set(row.productId as number, list);
    }
    const faqsByProduct = new Map<number, RowDataPacket[]>();
    for (const row of faqs) {
      const list = faqsByProduct.get(row.productId as number) ?? [];
      list.push(row);
      faqsByProduct.set(row.productId as number, list);
    }
    const optionsByProduct = new Map<
      number,
      Map<
        number,
        {
          id: number;
          name: string;
          order: number;
          values: {
            id: number;
            value: string;
            order: number;
            color: string | null;
          }[];
        }
      >
    >();
    for (const row of options) {
      const pid = row.productId as number;
      const optMap = optionsByProduct.get(pid) ?? new Map();
      const opt = optMap.get(row.id as number) ?? {
        id: row.id as number,
        name: row.name as string,
        order: row.order as number,
        values: [],
      };
      if (row.valueId != null) {
        opt.values.push({
          id: row.valueId as number,
          value: row.valueValue as string,
          order: row.valueOrder as number,
          color: (row.valueColor as string | null) ?? null,
        });
      }
      optMap.set(opt.id, opt);
      optionsByProduct.set(pid, optMap);
    }
    const variantsByProduct = new Map<number, Record<string, unknown>[]>();
    for (const v of variants) {
      const list = variantsByProduct.get(v.productId as number) ?? [];
      list.push({
        id: v.id as number,
        sku: v.sku as string | null,
        barcode: v.barcode as string | null,
        price: trimDecimal(v.price as string | null),
        compareAtPrice: trimDecimal(v.compareAtPrice as string | null),
        imageUrl: (v.imageUrl as string | null) ?? null,
        optionValue1Id: v.optionValue1Id as number | null,
        optionValue2Id: v.optionValue2Id as number | null,
        optionValue3Id: v.optionValue3Id as number | null,
        label: buildVariantLabel([
          v.optionValue1Value as string | undefined,
          v.optionValue2Value as string | undefined,
          v.optionValue3Value as string | undefined,
        ]),
        stockQuantity:
          v.variantStockQuantity !== null
            ? Number(v.variantStockQuantity)
            : null,
      });
      variantsByProduct.set(v.productId as number, list);
    }
    const shadowStockByProduct = new Map<number, number | null>();
    for (const row of shadowStock) {
      shadowStockByProduct.set(
        row.productId as number,
        row.stockQuantity !== null ? Number(row.stockQuantity) : null,
      );
    }

    for (const p of products) {
      const id = p.id;
      const options_ = [...(optionsByProduct.get(id)?.values() ?? [])];
      // An explicit ALLOWLIST, never a `...p` spread: the product row carries
      // internal columns (costPrice, vendor, weight, shopId, systemRole, ...)
      // that must never reach a shopper. A new public field is added here on
      // purpose; test/public-no-cost-leak.e2e-spec.ts deep-scans every public
      // product endpoint for cost-like keys.
      result.set(id, {
        id: p.id,
        slug: p.slug,
        name: p.name,
        description: p.description,
        shortSummary: p.shortSummary,
        longSummary: p.longSummary,
        thumbnail: p.thumbnail,
        sku: p.sku,
        barcode: p.barcode,
        status: p.status,
        trackInventory: p.trackInventory,
        continueSellingOutOfStock: p.continueSellingOutOfStock,
        isCheckoutAddon: p.isCheckoutAddon,
        estimatedDeliveryTimeFrom: p.estimatedDeliveryTimeFrom,
        estimatedDeliveryTimeTo: p.estimatedDeliveryTimeTo,
        estimatedDeliveryTimeUnit: p.estimatedDeliveryTimeUnit,
        noticeMinutes: p.leadMinutes ?? null,
        showAttributes: p.showAttributes,
        showFaqs: p.showFaqs,
        isGiftCard: p.isGiftCard,
        giftCardDenominations: p.giftCardDenominations,
        additionalInfo: p.additionalInfo,
        price: trimDecimal(p.price),
        compareAtPrice: trimDecimal(p.compareAtPrice),
        // Resolved server-side (shop timezone) so the storefront just gets
        // a boolean — the raw newUntil date is not exposed publicly.
        isNew: resolveProductIsNew(
          Boolean(p.isNew),
          (p.newUntil as string | null) ?? null,
          shopTimezone,
        ),
        // The rate this product would be taxed at, for the checkout quote. The
        // class ID itself is internal and deliberately not exposed.
        taxRate:
          p.taxClassId != null
            ? (taxRateByClassId.get(p.taxClassId as number) ?? defaultTaxRate)
            : defaultTaxRate,
        metafields: metafieldsByProduct.get(id) ?? {},
        giftCardCustomAmountMin: trimDecimal(p.giftCardCustomAmountMin),
        giftCardCustomAmountMax: trimDecimal(p.giftCardCustomAmountMax),
        collections: (collectionsByProduct.get(id) ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          image: c.image,
          displayOrder: c.displayOrder,
          isFeatured: c.isFeatured,
          parentCollectionId: c.parentCollectionId,
        })),
        images: (imagesByProduct.get(id) ?? []).map((i) => ({
          id: i.id,
          url: i.url,
          order: i.order,
          // Merchant alt text; NULL means the storefront uses the product name.
          alt: (i.alt as string | null) ?? null,
        })),
        attributes: (attributesByProduct.get(id) ?? []).map((a) => ({
          id: a.id,
          name: a.name,
          value: a.value,
          order: a.order,
        })),
        faqs: (faqsByProduct.get(id) ?? []).map((f) => ({
          id: f.id,
          question: f.question,
          answer: f.answer,
          order: f.order,
        })),
        brand: p.brandId != null ? (brandById.get(p.brandId) ?? null) : null,
        hasVariants: options_.length > 0,
        options: options_,
        variants: variantsByProduct.get(id) ?? [],
        // Same convention as the admin ProductsService: null when no outlet
        // was resolved for this request, when trackInventory is off and no
        // stock row was ever created, or when this product uses a recipe
        // (no shadow ingredient — a recipe's real availability never
        // surfaces to the storefront) — distinct from 0, which means the
        // outlet genuinely has none in stock right now.
        stockQuantity: shadowStockByProduct.get(id) ?? null,
        // Fallback chain lives here (not client-side) so every consumer of
        // this API — the storefront's generateMetadata included — gets an
        // already-sensible title/description without duplicating the logic.
        metaTitle: p.metaTitle ?? p.name,
        metaDescription:
          p.metaDescription ?? truncateDescription(p.description),
      });
    }
    await putProductsInArabic(this.arabic, shopId, result, truncateDescription);
    return result;
  }

  async listOutlets(shopSlug: string, previewToken?: string) {
    const shop = await this.resolveShop(shopSlug);
    await this.assertPublishedOrPreview(shop, previewToken);
    const outlets = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE shopId = ? AND active = 1 ORDER BY id ASC`,
      [shop.id],
    );
    const [withRegion, rules] = await Promise.all([
      attachRegion(this.db, outlets),
      this.fulfilmentLimits.publicSummary(
        shop,
        outlets.map((o) => o.id),
      ),
    ]);
    const arabic = await this.arabic.forRequest(shop.id);
    return withRegion.map((o) => ({
      id: o.id,
      name: (arabic && o.nameAr) || o.name,
      nameAr: o.nameAr,
      region: o.region,
      area: o.area,
      phone: o.phone,
      latitude: o.latitude,
      longitude: o.longitude,
      deliveryEnabled: o.deliveryEnabled,
      pickupEnabled: o.pickupEnabled,
      deliveryRadiusKm: o.deliveryRadiusKm,
      businessHours: o.businessHours,
      isOpen: computeIsOpen(
        rules.get(o.id)!.openToday ? null : o.businessHours,
        o.closedOverride,
        o.closedOverrideSetAt,
        shop.timezone,
      ),
      managedDates: rules.get(o.id)!.managedDates,
      deliveryNoticeMinutes: rules.get(o.id)!.deliveryNoticeMinutes,
      minOrder: rules.get(o.id)!.minOrder,
      minOrderAreasUpTo: rules.get(o.id)!.minOrderAreasUpTo,
    }));
  }

  // The dates and times a shopper can choose, for a shop that manages them.
  async availability(shopSlug: string, query: AvailabilityQueryDto) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    await this.assertOutletBelongsToShop(shop.id, query.outletId);
    const answer = await this.fulfilmentLimits.availability(
      shop,
      query.outletId,
      query.orderType,
      query.productIds ?? [],
      query.from ?? '',
      query.days ?? 31,
    );
    const phrase = await this.arabic.forRequest(shop.id);
    if (!phrase) return answer;
    return {
      ...answer,
      days: answer.days.map((d) => ({ ...d, name: d.name && phrase(d.name) })),
    };
  }

  async listDeliveryZones(shopSlug: string, outletId: number) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    await this.assertOutletBelongsToShop(shop.id, outletId);
    const zones = await this.db.query<(DeliveryzoneRow & RowDataPacket)[]>(
      `SELECT id, name, fee, minOrderAmount FROM deliveryzone WHERE outletId = ? AND isActive = 1 ORDER BY id ASC`,
      [outletId],
    );
    // The name is what the shopper's address is matched with, so it stays; `nameAr` is
    // only shown.
    const phrase = await this.arabic.forRequest(shop.id);
    return zones.map((z) => ({
      id: z.id,
      name: z.name,
      ...(phrase && { nameAr: phrase(z.name) }),
      fee: trimDecimal(z.fee),
      minOrderAmount: trimDecimal(z.minOrderAmount),
    }));
  }

  geocode(query?: string) {
    return geocodeAddress(query);
  }

  reverseGeocode(lat?: number, lon?: number) {
    return reverseGeocodeAddress(lat, lon);
  }

  // The narrow, explicitly-typed customer view lives in order-lookup.ts. Not
  // shop-scoped by design unless the caller passes its own `shopSlug` (the
  // storefront's confirmation page does): trackingToken is globally unique, so
  // the token alone identifies the order.
  async lookupOrder(
    token?: string,
    shopSlug?: string,
  ): Promise<PublicOrderView> {
    const lookup = async () =>
      this.orderInArabic(await lookupOrderView(this.db, token, shopSlug));
    const view = await lookup();
    // A shopper polling an unpaid ONLINE order may be back from the payment page before
    // its webhook arrived: the return page is not proof of payment, so the server asks
    // the payment company itself, rate-limited per order. Never fails the lookup.
    if (view.paymentStatus === 'unpaid' && view.onlinePayment) {
      try {
        if (
          view.awaitingPayment
            ? await this.unpaidOrders.confirm(view.id)
            : await this.nomodConfirm.confirmForOrder(view.id)
        ) {
          return await lookup();
        }
      } catch {
        // the poll simply tries again
      }
    }
    return view;
  }

  private async orderInArabic(view: PublicOrderView): Promise<PublicOrderView> {
    if (requestLanguage() !== 'ar') return view;
    const [order] = await this.db.query<RowDataPacket[]>(
      `SELECT o.shopId, ot.nameAr AS outletNameAr FROM \`order\` o
         LEFT JOIN outlet ot ON ot.id = o.outletId AND ot.shopId = o.shopId
        WHERE o.id = ?`,
      [view.id],
    );
    if (!order) return view;
    const shopId = order.shopId as number;
    // Same order as the view's own list (by id).
    const lines = await this.db.query<
      (RowDataPacket & { productId: number | null })[]
    >(`SELECT productId FROM orderitem WHERE orderId = ? ORDER BY id ASC`, [
      view.id,
    ]);
    const [names, phrase] = await Promise.all([
      this.arabic.orderLineNames(
        shopId,
        view.items.map((item, i) => ({
          ...item,
          productId: lines[i]?.productId ?? null,
        })),
      ),
      this.arabic.phrases(shopId),
    ]);
    const outletNameAr = order.outletNameAr as string | null;
    return {
      ...view,
      shopName: phrase(view.shopName),
      outletName: outletNameAr || view.outletName,
      items: view.items.map((item, i) => ({ ...item, ...names[i] })),
      pickupLocation: view.pickupLocation && {
        ...view.pickupLocation,
        name: outletNameAr || view.pickupLocation.name,
      },
    };
  }

  // Not shop-scoped, same reasoning as lookupOrder above — a survey token is
  // globally unique and self-sufficient. Deliberately excludes anything
  // order-identifying beyond the shop's own display name.
  async lookupSurvey(token?: string) {
    if (!token?.trim()) {
      throw new BadRequestException('A survey token is required');
    }
    const surveys = await this.db.query<(SurveyresponseRow & RowDataPacket)[]>(
      `SELECT * FROM surveyresponse WHERE token = ? LIMIT 1`,
      [token],
    );
    const survey = surveys[0];
    if (!survey) {
      throw new NotFoundException('No survey found for that token');
    }
    const shops = await this.db.query<RowDataPacket[]>(
      `SELECT name, displayName FROM shop WHERE id = ?`,
      [survey.shopId],
    );
    const shop = shops[0];
    const phrase = await this.arabic.forRequest(survey.shopId);
    const shopName =
      (shop.displayName as string | null) ?? (shop.name as string);
    return {
      shopName: phrase ? phrase(shopName) : shopName,
      rating: survey.rating,
      comment: survey.comment,
      respondedAt: survey.respondedAt,
      // The customer's own answer, echoed back to them only: true = agreed
      // and not withdrawn, false = declined or withdrawn, null = never asked
      // or not answered. Drives the withdraw control on the survey page.
      publishConsent:
        survey.publishConsent == null
          ? null
          : Number(survey.publishConsent) === 1,
    };
  }

  // Withdraw consent to publish. The token is the only credential, exactly as
  // for lookup/submit. One conditional UPDATE keyed by the token does the
  // work: consent goes to 0 AND the review leaves the featured set in the same
  // statement, so there is no read-then-write window. It only touches an
  // ANSWERED survey (respondedAt IS NOT NULL) and never raises consent, and
  // submitSurvey is single-shot (respondedAt IS NULL), so nothing in this
  // codebase can turn a 0 back into a 1: re-granting is not supported.
  // mysql2 reports CHANGED rows, so a repeat call (already withdrawn) matches
  // zero; the follow-up SELECT only tells "already withdrawn" from "no such
  // token" / "not answered yet" and runs after the write, never before it.
  async withdrawSurveyConsent(token?: string) {
    if (!token?.trim()) {
      throw new BadRequestException('A survey token is required');
    }
    const result = await this.db.execute(
      `UPDATE surveyresponse
          SET publishConsent = 0, featuredAt = NULL
        WHERE token = ? AND respondedAt IS NOT NULL`,
      [token],
    );
    if (result.affectedRows === 0) {
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT respondedAt FROM surveyresponse WHERE token = ? LIMIT 1`,
        [token],
      );
      if (!rows[0]) {
        throw new NotFoundException('No survey found for that token');
      }
      if (!rows[0].respondedAt) {
        throw new BadRequestException('This survey has not been answered yet');
      }
    }
    return { withdrawn: true };
  }

  async submitSurvey(token: string | undefined, dto: SubmitSurveyDto) {
    if (!token?.trim()) {
      throw new BadRequestException('A survey token is required');
    }
    const surveys = await this.db.query<(SurveyresponseRow & RowDataPacket)[]>(
      `SELECT * FROM surveyresponse WHERE token = ? LIMIT 1`,
      [token],
    );
    const survey = surveys[0];
    if (!survey) {
      throw new NotFoundException('No survey found for that token');
    }
    if (survey.respondedAt) {
      throw new BadRequestException('This survey has already been submitted');
    }
    // publishConsent stays NULL (unknown) unless the client says which way the
    // customer went; the storefront form always sends true or false. The
    // respondedAt IS NULL guard makes the write single-shot, so a second
    // submit cannot overwrite the rating, comment or the consent given first.
    const consent =
      dto.publishConsent === undefined ? null : dto.publishConsent ? 1 : 0;
    const result = await this.db.execute(
      `UPDATE surveyresponse
          SET rating = ?, comment = ?, publishConsent = ?, respondedAt = ?
        WHERE token = ? AND respondedAt IS NULL`,
      [dto.rating, dto.comment?.trim() || null, consent, new Date(), token],
    );
    if (result.affectedRows === 0) {
      throw new BadRequestException('This survey has already been submitted');
    }
    // A thank-you with the withdraw link, only for a customer who agreed to
    // publication. Best effort: the answer is already saved and a failed
    // enqueue must never turn it into an error.
    if (consent === 1) {
      await this.orderNotificationsService
        .notifySurveyConsentGiven(survey.shopId, survey.id, survey.orderId)
        .catch((err: unknown) =>
          logger.error(`survey #${survey.id}: consent thank-you failed`, {
            error: err instanceof Error ? err.message : String(err),
          }),
        );
    }
    return { success: true };
  }

  async validateDiscount(
    shopSlug: string,
    dto: ValidateDiscountDto,
    clientIp?: string,
  ) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const ticket = this.codeGuessLimiter.reserve(shop.id, clientIp, dto.code);
    try {
      return this.settleDiscount(
        ticket,
        await this.validateDiscountResult(shop.id, dto),
      );
    } catch (err) {
      ticket.refund();
      throw err;
    }
  }

  private async validateDiscountResult(
    shopId: number,
    dto: ValidateDiscountDto,
  ) {
    if (!dto.items?.length) return this.discountsService.validate(shopId, dto);
    // Priced by the same resolver checkout uses, so what is shown is what is
    // charged. A client price is never honoured on this public route.
    const resolved = await this.productsService.resolveOrderItems(
      shopId,
      dto.items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        quantity: i.quantity,
        giftCardAmount: i.giftCardAmount,
      })),
    );
    assertOrderWithinLimits(resolved);
    // Same rule as createOrder: an unpublished product must not be priced
    // (or even confirmed to exist) through this unauthenticated endpoint.
    for (const { product } of resolved) {
      if (product.status !== PUBLIC_PRODUCT_STATUS) {
        throw new BadRequestException(
          `${product.name} is not currently available`,
        );
      }
    }
    const lines = await this.discountsService.buildLines(
      shopId,
      resolved.map((r) => ({
        productId: r.product.id as number,
        price: r.price,
        quantity: r.quantity,
        autoCombinable: r.autoCombinable,
      })),
    );
    return this.discountsService.validate(shopId, dto, lines);
  }

  // Every live auto-apply discount for this shop, for the storefront to
  // compute struck-through pricing on product cards/PDP with no code entry
  // and no cart-total round trip. See DiscountsService.listActiveAutoDiscounts.
  async listActiveAutoDiscounts(shopSlug: string) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const live = await this.discountsService.listActiveAutoDiscounts(shop.id);
    // Whether a code may come on top is checked here, never shown.
    return live.map(({ combinable, ...shown }) => {
      void combinable;
      return shown;
    });
  }

  // The logged-in customer's own row, shop-checked (checkout while signed in).
  private async sessionCustomerRow(shopId: number, customerId: number) {
    const rows = await this.db.query<(CustomerRow & RowDataPacket)[]>(
      `SELECT * FROM customer WHERE id = ? AND shopId = ?`,
      [customerId, shopId],
    );
    if (!rows[0]) throw new UnauthorizedException('Account no longer exists');
    return rows[0];
  }

  // Keeps the recipient of an order just placed, when the buyer is signed in and
  // chose or saved one. The order stands whatever happens here.
  async rememberRecipient(
    customer: CustomerContext | null,
    shopSlug: string,
    orderId: number,
    dto: CreatePublicOrderDto,
  ) {
    if (!customer || !dto.receiverName || !dto.receiverPhone) return;
    try {
      const shop = await this.resolveShop(shopSlug);
      if (customer.shopId !== shop.id || !shop.giftOptionsEnabled) return;
      await this.giftRecipients.afterOrder(
        customer,
        { id: orderId, isPickup: dto.orderType === 'pickup' },
        {
          recipientId: dto.recipientId,
          saveRecipient: dto.saveRecipient,
          name: dto.receiverName.trim(),
          phone: dto.receiverPhone.trim(),
          address: dto.customerAddress,
          regionId: dto.regionId ?? null,
          area: dto.area,
          ...(!dto.addressManual && {
            latitude: dto.latitude,
            longitude: dto.longitude,
          }),
        },
      );
    } catch (err) {
      logger.warn(`order #${orderId}: recipient not saved`, {
        orderId,
        error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      });
    }
  }

  // F8: idempotent checkout. A request carrying an idempotencyKey is looked up
  // BEFORE anything is validated or written, so a replay never re-spends a gift
  // card, store credit or discount and never re-reserves stock; it also never
  // re-notifies. A concurrent duplicate that slips past the lookup loses on the
  // UNIQUE(shopId, idempotencyKey) index (its whole transaction rolls back) or on
  // a limit check the winner already consumed, and is answered with the winner's
  // order by the catch below. No key = the old behaviour, unchanged.
  async createOrder(
    shopSlug: string,
    dto: CreatePublicOrderDto,
    // The signed-in customer of this shop; null for a guest checkout.
    sessionCustomer: CustomerContext | null = null,
    clientIp?: string,
  ) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    try {
      const placed = await this.checkOut(shop, dto, sessionCustomer, clientIp);
      await recordHealthOutcome(this.db, CHECKOUT_PART, shop.id, true);
      return placed;
    } catch (err) {
      // A provider that did not answer is counted on its own, where it was asked.
      if (
        isServerFailure(err) &&
        !(err instanceof PaymentUnavailableException)
      ) {
        await recordHealthOutcome(this.db, CHECKOUT_PART, shop.id, false);
      }
      throw err;
    }
  }

  private async checkOut(
    shop: ShopRow,
    dto: CreatePublicOrderDto,
    sessionCustomer: CustomerContext | null,
    clientIp?: string,
  ) {
    const key = dto.idempotencyKey;
    if (!key) {
      const paid = await this.finishPreviousAttempt(shop, dto);
      if (paid) return paid;
      return this.placeOrder(shop, dto, sessionCustomer, null, clientIp);
    }
    const fingerprint = checkoutFingerprint(
      dto,
      // Only where the session changes what is charged: a retry after the session
      // ended is still the same order.
      dto.useStoreCredit ? (sessionCustomer?.customerId ?? null) : null,
    );
    const replay = await this.replayCheckout(shop, key, fingerprint);
    if (replay) return replay;
    const paid = await this.finishPreviousAttempt(shop, dto);
    if (paid) return paid;
    try {
      return await this.placeOrder(
        shop,
        dto,
        sessionCustomer,
        { key, fingerprint },
        clientIp,
      );
    } catch (err) {
      if (
        err instanceof PaymentUnavailableException ||
        err instanceof SessionInProgressException
      ) {
        throw err;
      }
      const raced = await this.replayCheckout(shop, key, fingerprint).catch(
        () => null,
      );
      if (raced) return raced;
      throw err;
    }
  }

  // This browser went to pay online before and is ordering again (it closed the page,
  // went back, or uses another tab). The attempt before is finished first. When it turns
  // out to be paid and holds the same items, that order is the answer: nobody pays twice.
  private async finishPreviousAttempt(
    shop: ShopRow,
    dto: CreatePublicOrderDto,
  ) {
    if (!dto.previousAttempt) return null;
    const paidId = await this.unpaidOrders.finishPrevious(
      shop.id,
      dto.previousAttempt,
    );
    if (!paidId) return null;
    const lines = await this.db.query<RowDataPacket[]>(
      `SELECT productId, variantId, quantity FROM orderitem WHERE orderId = ?`,
      [paidId],
    );
    const list = (
      items: {
        productId: number;
        variantId?: number | null;
        quantity: number;
      }[],
    ) =>
      items
        .map((i) => `${i.productId}:${i.variantId ?? 0}:${i.quantity}`)
        .sort()
        .join();
    return list(lines as Parameters<typeof list>[0]) === list(dto.items)
      ? { order: await this.checkoutOrderResponse(paidId), checkoutUrl: null }
      : null;
  }

  // The order a prior attempt with this key already created, shaped exactly like
  // the original response; null when there is none. Shop-scoped: a key is only
  // ever looked up inside the shop whose slug the request used.
  private async replayCheckout(
    shop: ShopRow,
    key: string,
    fingerprint: string,
  ) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, status, paymentStatus, paymentMethod, currency, total,
              giftCardAmount, storeCreditAmount, shopOrderNumber,
              trackingToken, idempotencyFingerprint, awaitingPayment, paymentSessionId, paymentSessionUrl,
              TIMESTAMPDIFF(SECOND, paymentSessionAt, NOW(3)) AS sessionAgeSeconds
         FROM \`order\` WHERE shopId = ? AND idempotencyKey = ?`,
      [shop.id, key],
    );
    const row = rows[0];
    if (!row) return null;
    if (row.idempotencyFingerprint !== fingerprint) {
      throw new ConflictException({
        statusCode: 409,
        code: 'idempotency_key_reused',
        message:
          'This checkout was already submitted with different details. Please review your cart and place the order again.',
      });
    }
    if (row.status === 'cancelled') {
      // The attempt ended (the gateway failed and the order was cancelled, or the
      // merchant cancelled it). Never revive it: its stock and tenders were
      // already given back, so the shopper starts a new attempt with a new key.
      throw new ConflictException({
        statusCode: 409,
        code: 'checkout_attempt_closed',
        message:
          'This checkout attempt has ended. Please review your cart and place the order again.',
      });
    }
    const order = await this.checkoutOrderResponse(row.id as number);
    const gatewayName = this.gatewayFor(
      shop,
      row.paymentMethod as string | null,
    );
    // An unpaid online order the shopper never finished paying (closed the tab,
    // came back from the gateway with Back). Only while it is still pending and
    // unpaid and something is still due. Announced to nobody: it is not an order yet.
    if (
      gatewayName &&
      row.status === 'pending' &&
      row.paymentStatus === 'unpaid' &&
      amountStillDue(row) > 0
    ) {
      if (
        row.awaitingPayment &&
        (await this.unpaidOrders.nearlyOver(order.id))
      ) {
        const paid = await this.unpaidOrders.finishPrevious(
          shop.id,
          row.trackingToken as string,
        );
        if (paid)
          return {
            order: await this.checkoutOrderResponse(paid),
            checkoutUrl: null,
          };
        const [now] = await this.db.query<RowDataPacket[]>(
          `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
          [order.id, shop.id],
        );
        if (now?.status === 'cancelled')
          return this.settledOutcome(shop, order.id);
        // The payment company gave no answer: its page is still the one to pay on.
      }
      // A session is already recorded and recent: hand back the SAME open session
      // rather than minting a second payable one (if both were paid the shopper
      // would be charged twice). Only a session older than the reuse window, which
      // has most likely expired or been abandoned, is replaced; a double payment
      // after that is still caught and flagged for refund by applyWebhookResult.
      if (
        row.paymentSessionId &&
        row.paymentSessionUrl &&
        row.sessionAgeSeconds !== null &&
        Number(row.sessionAgeSeconds) < SESSION_REUSE_SECONDS
      ) {
        return { order, checkoutUrl: row.paymentSessionUrl as string };
      }
      const result = await this.obtainPaymentSession(
        shop,
        order,
        gatewayName,
        amountStillDue(row),
      );
      return result;
    }
    // Pay on delivery / pickup (or already paid): the order committed, so announce
    // it now if the first attempt died before doing so (a no-op if it did).
    this.notifyOrderPlaced(shop.id, order);
    return { order, checkoutUrl: null };
  }

  // The gateway an order's paymentMethod is paid through, or null when none is
  // (pay on delivery / pickup). card_online routes to whichever card processor
  // (Nomod/Stripe) is currently active; the independent providers route to
  // themselves directly.
  private gatewayFor(
    shop: Pick<ShopRow, 'paymentGateway'>,
    paymentMethod: string | null,
  ): string | null {
    if (paymentMethod === 'card_online') return shop.paymentGateway;
    return (INDEPENDENT_ONLINE_PROVIDERS as readonly string[]).includes(
      paymentMethod ?? '',
    )
      ? paymentMethod
      : null;
  }

  // The order as the storefront checkout returns it (and a replay returns it
  // again): the row, money trimmed, items attached. Strips the internal columns.
  private async checkoutOrderResponse(orderId: number) {
    const orderRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM \`order\` WHERE id = ?`,
      [orderId],
    );
    const itemRows = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM orderitem WHERE orderId = ?`,
      [orderId],
    );
    return {
      // attributionJson (click ids, fbp/fbc, user agent) and the idempotency key
      // are stripped: the customer's own checkout response has no use for them.
      ...stripAttribution(omitKeys(orderRows[0], ORDER_STAFF_COLUMNS)),
      id: orderRows[0].id as number,
      shopOrderNumber: orderRows[0].shopOrderNumber as number,
      trackingToken: orderRows[0].trackingToken as string | null,
      // Captured on the row at creation (A1); the notification states what
      // THIS order was priced in, not what the shop is set to now.
      currency: orderRows[0].currency as string,
      outletId: orderRows[0].outletId as number,
      customerName: orderRows[0].customerName as string,
      customerEmail: orderRows[0].customerEmail as string | null,
      customerPhone: orderRows[0].customerPhone as string,
      orderType: orderRows[0].orderType as string | null,
      deliveryFee: trimDecimal(orderRows[0].deliveryFee as string),
      taxAmount: trimDecimal(orderRows[0].taxAmount as string),
      discountAmount: trimDecimal(orderRows[0].discountAmount as string),
      giftCardAmount: trimDecimal(orderRows[0].giftCardAmount as string),
      storeCreditAmount: trimDecimal(orderRows[0].storeCreditAmount as string),
      total: trimDecimal(orderRows[0].total as string),
      // unitCost(+Currency) is the merchant's captured cost of the line: never sent to the shopper.
      orderitem: itemRows.map((i) => ({
        ...omitKeys(i, ['unitCost', 'unitCostCurrency']),
        priceAtPurchase: trimDecimal(i.priceAtPurchase as string),
        autoDiscountAmount: trimDecimal(i.autoDiscountAmount as string | null),
      })),
    };
  }

  // Gets the shopper a payment session for an order that has committed, or says
  // plainly why not. Three outcomes besides success:
  //  - another request holds the lease on this order's session: 409 "being
  //    prepared" (never a second session behind one order);
  //  - the order stopped being pending and unpaid while we asked the gateway
  //    (paid, confirmed or cancelled): report its ACTUAL state, never "you have
  //    not been charged" (a paid order is a success, a cancelled one is closed);
  //  - the gateway failed: failAfterGateway.
  private async obtainPaymentSession(
    shop: ShopRow,
    order: Awaited<ReturnType<PublicService['checkoutOrderResponse']>>,
    gatewayName: string,
    amount: number,
  ): Promise<{ order: typeof order; checkoutUrl: string | null }> {
    try {
      const checkoutUrl = await this.startPaymentSession(
        shop,
        order,
        gatewayName,
        amount,
      );
      return { order, checkoutUrl };
    } catch (err) {
      if (err instanceof SessionInProgressException) throw err;
      if (err instanceof OrderNotPayableError) {
        return this.settledOutcome(shop, order.id);
      }
      return this.failAfterGateway(shop, order, gatewayName, err);
    }
  }

  // The order's actual state after a session race: paid or moved on is a success
  // (no URL, the storefront goes to its confirmation page); cancelled is closed.
  private async settledOutcome(shop: ShopRow, orderId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT status FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shop.id],
    );
    if (rows[0]?.status === 'cancelled') {
      throw new ConflictException({
        statusCode: 409,
        code: 'checkout_attempt_closed',
        message:
          'This checkout attempt has ended. Please review your cart and place the order again.',
      });
    }
    return {
      order: await this.checkoutOrderResponse(orderId),
      checkoutUrl: null,
    };
  }

  // Creates the gateway checkout session for an order and records it. Takes a
  // short LEASE first (order.paymentSessionClaimedAt, DB clock) so two requests
  // cannot be minting sessions for one order at once; the lease is released when
  // the session is recorded or the call fails, and lapses by itself after
  // SESSION_LEASE_SECONDS. Throws SessionInProgressException when someone else
  // holds it, OrderNotPayableError when the order is no longer pending and unpaid,
  // and lets a provider failure propagate.
  private async startPaymentSession(
    shop: ShopRow,
    order: {
      id: number;
      shopOrderNumber: number;
      trackingToken: unknown;
      currency: string;
    },
    gatewayName: string,
    amount: number,
  ): Promise<string> {
    // Who holds the lease. Recording the session and releasing the lease are both
    // guarded by this token, so an attempt whose lease lapsed and was taken over
    // can neither overwrite the new holder's session nor clear its lease.
    const token = randomUUID();
    const claim = await this.db.execute(
      `UPDATE \`order\` SET paymentSessionClaimedAt = NOW(3), paymentSessionClaimToken = ?
        WHERE id = ? AND shopId = ? AND status = 'pending' AND paymentStatus = 'unpaid'
          AND (paymentSessionClaimedAt IS NULL
               OR paymentSessionClaimedAt < NOW(3) - INTERVAL ${SESSION_LEASE_SECONDS} SECOND)`,
      [token, order.id, shop.id],
    );
    if (claim.affectedRows !== 1) {
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT status, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ?`,
        [order.id, shop.id],
      );
      if (
        rows[0]?.status === 'pending' &&
        rows[0]?.paymentStatus === 'unpaid'
      ) {
        throw new SessionInProgressException();
      }
      throw new OrderNotPayableError();
    }
    let session: CheckoutSession;
    // What the session call was made with (null = platform fallback key), so the
    // outcome can be recorded against the shop's own credentials only.
    let usedCredentials: Record<string, string> | null = null;
    try {
      const provider = this.providerRegistry.get(gatewayName);
      const credentials = await this.paymentSettingsService.resolveCredentials(
        shop.id,
        gatewayName,
      );
      usedCredentials = credentials;
      const abort = new AbortController();
      session = await withProviderTimeout(abort, () =>
        provider.createCheckoutSession({
          signal: abort.signal,
          shopId: shop.id,
          orderId: order.id,
          orderNumber: order.shopOrderNumber,
          amount,
          // The order's own captured currency (A1), never the shop's live one.
          currency: order.currency,
          // Built from THIS shop's own public host, not a platform-wide base
          // URL - see common/storefront-url.ts. The slug is deliberately absent
          // from the path: on a real host proxy.ts prepends it, so including it
          // here produced a 404 on every gateway return.
          // Carries the order's tracking token, never its sequential id: the
          // confirmation page reads the order with that token, so the id in a URL
          // can never be used to enumerate orders. The page decides what to say
          // from the order's paymentStatus, not from anything in this URL.
          successUrl: storefrontUrl(
            shop,
            `/orders/${order.trackingToken as string}`,
            languageOfRequest(shop),
          ),
          cancelUrl: storefrontUrl(
            shop,
            `/checkout?orderId=${order.id}`,
            languageOfRequest(shop),
          ),
          language: shop.arabicEnabled ? requestLanguage() : undefined,
          credentials,
        }),
      );
      await this.paymentSettingsService.observeProviderCall(
        shop.id,
        gatewayName,
        credentials,
        { ok: true },
      );
    } catch (err) {
      await this.paymentSettingsService.observeProviderCall(
        shop.id,
        gatewayName,
        usedCredentials,
        { ok: false, error: err },
      );
      // Release the lease so the shopper's retry is not told "in progress".
      await this.db
        .execute(
          `UPDATE \`order\` SET paymentSessionClaimedAt = NULL, paymentSessionClaimToken = NULL
            WHERE id = ? AND shopId = ? AND paymentSessionClaimToken = ?`,
          [order.id, shop.id, token],
        )
        .catch(() => undefined);
      throw err;
    }
    // Remembered so a payment whose webhook never arrives can still be
    // reconciled (PaymentReconciliationService). Written only while the order is
    // still pending and unpaid (a cancel or a payment that raced us wins), and
    // together with clearing the previous session's reconciliation state, exactly
    // as PaymentsService.getCheckoutSession does when it mints a new session.
    let recorded: boolean;
    try {
      recorded = await this.db.transaction(async (conn) => {
        const [res] = await conn.query(
          `UPDATE \`order\` SET paymentSessionId = ?, paymentSessionGateway = ?, paymentSessionUrl = ?, paymentSessionAmount = ?, paymentSessionAt = NOW(3), paymentSessionStartedAt = NOW(3),
                 paymentSessionClaimedAt = NULL, paymentSessionClaimToken = NULL
            WHERE id = ? AND shopId = ? AND status = 'pending' AND paymentStatus = 'unpaid'
              AND paymentSessionClaimToken = ?`,
          [
            session.providerReference,
            gatewayName,
            session.checkoutUrl,
            amount,
            order.id,
            shop.id,
            token,
          ],
        );
        if ((res as { affectedRows: number }).affectedRows !== 1) return false;
        await conn.query(
          `DELETE FROM paymentreconciliation WHERE orderId = ? AND shopId = ?`,
          [order.id, shop.id],
        );
        return true;
      });
    } catch (err) {
      // The write failed (not committed): nothing was returned to the shopper, so
      // release the lease by token. Left set it would block the failure path's
      // cancel and strand a pending order with no session.
      await this.db
        .execute(
          `UPDATE \`order\` SET paymentSessionClaimedAt = NULL, paymentSessionClaimToken = NULL
            WHERE id = ? AND shopId = ? AND paymentSessionClaimToken = ?`,
          [order.id, shop.id, token],
        )
        .catch(() => undefined);
      throw err;
    }
    if (!recorded) {
      // Either the order moved on, or this attempt's lease lapsed and another
      // attempt took over. In the second case the order is still pending and
      // payable through the other attempt, so this one must neither overwrite its
      // session nor cancel the order: it answers "being prepared" and the
      // shopper's next submit picks up the winner.
      const rows = await this.db.query<RowDataPacket[]>(
        `SELECT status, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ?`,
        [order.id, shop.id],
      );
      if (
        rows[0]?.status === 'pending' &&
        rows[0]?.paymentStatus === 'unpaid'
      ) {
        throw new SessionInProgressException();
      }
      throw new OrderNotPayableError();
    }
    return session.checkoutUrl;
  }

  // The payment gateway failed for an order that has already committed. Cancel it
  // by the system cancel (everything it took goes back) ONLY when no payment
  // session was ever recorded for it: then no URL was ever handed to the shopper
  // and nothing payable exists. If a session IS recorded (a replay that failed
  // after an earlier success) the order is left pending and that session stays
  // payable, because cancelling would let a payment land on a cancelled order with
  // no refund path. The cause is logged as class, status and provider code only
  // (a gateway message can carry a partial key); the shopper gets a safe error.
  private async failAfterGateway(
    shop: ShopRow,
    order: Awaited<ReturnType<PublicService['checkoutOrderResponse']>>,
    gatewayName: string,
    cause: unknown,
  ): Promise<{ order: typeof order; checkoutUrl: string | null }> {
    const orderId = order.id;
    logger.error(`order #${orderId}: payment session could not be created`, {
      orderId,
      shopId: shop.id,
      gateway: gatewayName,
      ...describeProviderError(cause),
    });
    let cancelled = false;
    try {
      cancelled = await this.ordersService.cancelAfterGatewayFailure(
        shop.id,
        orderId,
        gatewayName,
      );
    } catch (cancelErr) {
      logger.error(
        `order #${orderId}: auto-cancel after a gateway failure FAILED, the order is still pending and holds stock and tenders`,
        { orderId, shopId: shop.id, ...describeProviderError(cancelErr) },
      );
    }
    if (cancelled) throw new PaymentUnavailableException(true);
    // Not cancelled: either it keeps a live session (still pending), or it moved
    // on while we asked (paid or cancelled by someone else). Say what is true.
    const fresh = await this.db.query<RowDataPacket[]>(
      `SELECT status, paymentStatus FROM \`order\` WHERE id = ? AND shopId = ?`,
      [orderId, shop.id],
    );
    if (
      fresh[0]?.status === 'pending' &&
      fresh[0]?.paymentStatus === 'unpaid'
    ) {
      throw new PaymentUnavailableException(false);
    }
    return this.settledOutcome(shop, orderId);
  }

  private async placeOrder(
    shop: ShopRow,
    dto: CreatePublicOrderDto,
    sessionCustomer: CustomerContext | null,
    idempotency: { key: string; fingerprint: string } | null,
    clientIp?: string,
  ) {
    // A separate receiver: both or neither (400 otherwise); NULL/NULL = the customer.
    const receiver = resolveOrderReceiver(dto);
    if (dto.isGift && dto.orderType === 'delivery' && !receiver) {
      throw new BadRequestException(
        'Enter the name and phone of the person who gets the gift',
      );
    }
    const outletRows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ? AND shopId = ? AND active = 1 LIMIT 1`,
      [dto.outletId, shop.id],
    );
    const outlet = outletRows[0];
    if (!outlet) {
      throw new BadRequestException('outletId is invalid for this shop');
    }

    if (dto.orderType === 'delivery' && !outlet.deliveryEnabled) {
      throw new BadRequestException('This outlet does not offer delivery');
    }
    if (dto.orderType === 'pickup' && !outlet.pickupEnabled) {
      throw new BadRequestException('This outlet does not offer pickup');
    }
    await this.assertPaymentMethodAvailable(
      shop as unknown as Record<string, unknown> & {
        id: number;
        paymentGateway: string;
      },
      dto.orderType,
      dto.paymentMethod,
    );
    if (
      dto.isGift &&
      receiver &&
      PAID_AT_THE_DOOR.includes(dto.paymentMethod)
    ) {
      const problem = giftPaymentProblem({
        isGift: true,
        hasReceiver: true,
        hidePrices: Boolean(dto.giftHidePrices),
        hideSender: Boolean(dto.giftHideSender),
        paymentMethod: dto.paymentMethod,
        canPayBefore: await this.canPayOnline(shop, dto.orderType),
      });
      if (problem) throw new BadRequestException(GIFT_PAYMENT_MESSAGE[problem]);
    }
    await this.assertTakingOrders(shop, outlet, dto.orderType);
    if (dto.deliveryDate) {
      this.assertWithinAcceptanceWindow(shop, dto.deliveryDate);
    }
    // null unless the shop set limits, closed dates or notice for its dates.
    const place = await this.fulfilmentLimits.prepareClaim(
      shop,
      outlet.id,
      dto.orderType,
      dto.items.map((i) => i.productId),
      dto.deliveryDate
        ? dateKeyInTimezone(new Date(dto.deliveryDate), shop.timezone)
        : undefined,
      dto.deliveryTimeSlot,
    );
    if (!place && dto.deliveryDate) {
      this.assertValidTimeSlot(
        shop,
        dto.orderType,
        dto.deliveryDate,
        dto.deliveryTimeSlot,
      );
    }

    const resolvedItems = await this.productsService.resolveOrderItems(
      shop.id,
      dto.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        variantId: i.variantId,
        giftCardAmount: i.giftCardAmount,
      })),
    );
    assertOrderWithinLimits(resolvedItems);
    for (const { product } of resolvedItems) {
      if (product.status !== PUBLIC_PRODUCT_STATUS) {
        throw new BadRequestException(
          `${product.name} is not currently available`,
        );
      }
    }

    // Region, delivery fee, discount code and tax/total: ONE function shared
    // with the public delivery-fee quote, so the quote can never diverge from
    // what this order is charged.
    // Required for delivery only: a pickup customer gives no address to place in
    // a region (the storefront no longer asks; it used to send a silent
    // "Dubai"). Resolved before the fee, because zone matching needs the
    // region's name.
    const region = await this.regionsService.resolveForShop(shop.id, dto, {
      required: dto.orderType === 'delivery',
    });
    const {
      deliveryFee,
      discount,
      discountAmount,
      discountCodeSnapshot,
      totals,
      orderTotal,
      addressUnverified,
    } = await this.priceCheckout(shop, outlet, dto, resolvedItems, region, {
      clientIp,
    });
    const { taxAmount, total } = totals;
    const dropoffPin =
      dto.orderType === 'delivery' &&
      !dto.addressManual &&
      isUsablePin(dto.latitude, dto.longitude)
        ? { lat: dto.latitude!, lng: dto.longitude! }
        : null;
    const itemsData = resolvedItems.map(
      (
        {
          product,
          variant,
          quantity,
          price,
          autoDiscountAmount,
          unitCost,
          variantLabel,
          taxClassId,
          taxRate,
        },
        idx,
      ) => ({
        productId: product.id as number,
        productName: product.name as string,
        variantId: variant?.id ?? null,
        variantLabel: variantLabel ?? null,
        quantity,
        priceAtPurchase: price,
        autoDiscountAmount,
        unitCost,
        note: dto.items[idx].note || null,
        taxClassId,
        taxRate,
        // Each line's own captured tax, rounded once at persist to this
        // currency's real precision - the same round-once-per-stored-column
        // policy the order total follows.
        taxAmount: String(
          roundMoney(totals.lines[idx].taxAmount, shop.currency),
        ),
      }),
    );

    // Gift card applies against the final total (after tax/delivery), not
    // the pre-tax subtotal a discount reduces — it's a payment credit, not
    // a price reduction. Resolved/validated before the transaction (same
    // "bad code fails before any writes" discipline as discountCode above),
    // the atomic balance claim happens inside it via GiftCardsService.redeem.
    let giftCard: { id: number; code: string } | null = null;
    let giftCardAmountApplied = 0;
    if (dto.giftCardCode) {
      // Reserved before the lookup (CodeGuessLimiter); a failure keeps its slot.
      const ticket = this.codeGuessLimiter.reserve(
        shop.id,
        clientIp,
        dto.giftCardCode,
      );
      let evaluated: EvaluateGiftCardResult;
      try {
        evaluated = await this.giftCardsService.validateCode(
          shop.id,
          dto.giftCardCode,
        );
      } catch (err) {
        ticket.refund();
        throw err;
      }
      if (!evaluated.valid) {
        throw new BadRequestException(GENERIC_GIFT_CARD_MESSAGE);
      }
      ticket.refund();
      giftCard = { id: evaluated.giftCardId!, code: evaluated.code! };
      giftCardAmountApplied = Math.min(evaluated.remainingBalance!, orderTotal);
    }
    // What's actually owed through the selected paymentMethod after the
    // gift card credit — 0 when the card fully covers the order, in which
    // case no online-payment session is created at all (see below) and the
    // order is marked paid immediately, since nothing further is owed.
    // Store credit (CUS-6) applies after the gift card, to what is still payable,
    // in THIS shop's currency only (credit never converts). Everything is integer
    // minor units; the figure is the server's: the request carries a boolean.
    // The balance read here is advisory - StoreCreditService.spend re-checks it
    // under the customer row lock inside the order transaction and 409s if it
    // moved, so the order is never written with credit that is not there.
    const factor = minorUnitFactor(shop.currency);
    let storeCreditMinor = 0;
    if (dto.useStoreCredit) {
      if (!sessionCustomer || sessionCustomer.shopId !== shop.id) {
        throw new UnauthorizedException('Log in to use your store credit');
      }
      const payableMinor =
        Math.round(orderTotal * factor) -
        Math.round(giftCardAmountApplied * factor);
      const haveMinor = await this.storeCreditService.balanceMinor(
        shop.id,
        sessionCustomer.customerId,
        shop.currency,
      );
      if (haveMinor <= 0) {
        throw new ConflictException(
          `You have no store credit in ${shop.currency} to use`,
        );
      }
      storeCreditMinor = Math.max(0, Math.min(haveMinor, payableMinor));
    }
    const storeCreditAmount = storeCreditMinor / factor;
    const remainderTotal =
      storeCreditMinor > 0
        ? (Math.round(orderTotal * factor) -
            Math.round(giftCardAmountApplied * factor) -
            storeCreditMinor) /
          factor
        : orderTotal - giftCardAmountApplied;

    // The order belongs to the SIGNED-IN account, not to whichever record the
    // typed phone number happens to match.
    const customer = sessionCustomer
      ? await this.sessionCustomerRow(shop.id, sessionCustomer.customerId)
      : await this.customersService.findOrCreateForOrder(shop.id, {
          language: requestLanguage(),
          name: dto.customerName,
          phone: dto.customerPhone,
          email: dto.customerEmail,
        });

    const person = discount
      ? await this.discountsService.customersWithSamePhone(
          shop.id,
          discount,
          customer.id,
        )
      : [];

    // Resolved before the transaction (doesn't need order.id), applied
    // inside it (needs the order to exist) — an invalid/expired/blocked
    // code resolves to null and checkout proceeds with no attribution,
    // never a blocked order.
    const attribution = await this.affiliateService.resolveAttribution(
      shop.id,
      dto.referralCode,
      total,
    );

    // Never blocks the order: a malformed or absent attribution is stored as
    // NULL (unknown) / a trimmed object, not a 400.
    const attributionData = sanitizeAttribution(dto.attribution);

    // Sent to pay online: not an order until it is paid.
    const awaitingPayment = Boolean(
      this.gatewayFor(shop, dto.paymentMethod) && remainderTotal > 0,
    );
    const cartItems = awaitingPayment
      ? await this.cartSnapshot(shop.id, dto, resolvedItems)
      : [];
    const cartIds = awaitingPayment
      ? []
      : await this.abandonedCartsService.openCartsOf(shop.id, {
          phone: dto.customerPhone,
          email: dto.customerEmail,
          customerId: customer.id as number,
        });

    const orderId = await this.db.transaction(async (conn) => {
      // The day's lock comes before every other one, and nothing holding another
      // lock ever waits for it except a move of an existing order (order first).
      if (place) await this.fulfilmentLimits.lockDay(conn, place);
      // Every lock first, then the counts: the first plain read fixes what this
      // transaction can see. The person's rows (lowest id first) come before the credit
      // lock, which is one of them.
      if (discount) {
        await this.discountsService.lockPerson(conn, shop.id, discount, person);
      }
      // Store credit: lock the customer row before the stock and ledger rows, so
      // every flow that touches one customer's credit (checkout, cancel, return,
      // admin adjustment, merge) takes locks in the same order.
      if (storeCreditMinor > 0) {
        await this.storeCreditService.lockCustomer(conn, shop.id, customer.id);
      }
      if (place) await this.fulfilmentLimits.assertPlaceLeft(conn, place);
      if (discount) {
        await this.discountsService.assertPerCustomerLimit(
          conn,
          shop.id,
          discount,
          person,
        );
      }
      const capturedRate = await this.currencyRatesService.resolveForCapture(
        shop.currency,
        conn,
      );
      // Reserved at the moment the storefront customer checks out, not
      // deferred to merchant confirmation like the admin-entered order flow
      // — a real customer transaction needs the stock guarantee
      // immediately. Every product/variant resolves through
      // consumeForOrderItems now (Phase A: shadow or real recipe) — the
      // CAS-style `stockQuantity >= quantity` guard means two concurrent
      // checkouts for the last unit can't both succeed: only one UPDATE
      // matches, the other gets count 0 and this throws. See
      // orders.service.ts's channel === 'storefront' checks for why the
      // confirm-time decrement is skipped for these orders, and why
      // cancelling a still-pending one restocks immediately.
      // continueSellingOutOfStock/an untracked product skip the floor guard
      // entirely (stock may go negative) via the item's own allowNegative
      // flag rather than blocking the sale — see resolveOrderItems. A gift
      // card is never physical inventory (isGiftCard filtered out below);
      // trackInventory should already be false on one regardless, but this
      // is a defensive second guard, not the only one. actorUserId: null —
      // no authenticated staff user exists on this anonymous storefront
      // path (see stockmovement.actorUserId's schema comment).
      const consumedRows: ConsumedRow[] = [];
      const ingredientsConsumed =
        await this.productsService.consumeForOrderItems(
          conn,
          shop.id,
          outlet.id,
          resolvedItems
            .filter(({ product }) => !product.isGiftCard)
            .map(({ product, variant, quantity, allowNegative }) => ({
              productId: product.id as number,
              variantId: variant?.id ?? null,
              quantity,
              allowNegative,
            })),
          -1,
          {
            throwOnInsufficientStock: true,
            actorUserId: null,
            collect: consumedRows,
          },
        );

      // Nested inside withShopOrderNumber deliberately - see that function's
      // comment. Claiming the number must complete before this AUTO_INCREMENT
      // insert clobbers LAST_INSERT_ID() on this connection.
      const result = await withShopOrderNumber(
        conn,
        shop.id,
        async (shopOrderNumber) => {
          const idemParams = [
            idempotency?.key ?? null,
            idempotency?.fingerprint ?? null,
          ];
          const [res] = await withTrackingToken((trackingToken) =>
            conn.query(
              `INSERT INTO \`order\` (
          shopId, ingredientsConsumedAt, consumptionRecordedAt, outletId, customerId, customerName, customerPhone, customerEmail,
          customerAddress, regionId, area, deliveryDate, deliveryTimeSlot, deliveryNotes, receiverMessage, cartNote,
          receiverName, receiverPhone, isGift, giftHidePrices, giftHideSender,
          channel, source, orderType, paymentMethod, deliveryFee, taxAmount, discountId, discountCode, discountAmount,
          giftCardId, giftCardCode, giftCardAmount, storeCreditAmount, total, paymentStatus, trackingToken, shopOrderNumber,
          currency, rateBaseCurrency, exchangeRate, attributionJson, addressUnverified,
          dropoffLatitude, dropoffLongitude,
          idempotencyKey, idempotencyFingerprint, language, awaitingPayment
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                shop.id,
                ingredientsConsumed ? new Date() : null,
                // The stock record below is authoritative for this order from the
                // start, even when it consumed nothing (see OrdersService.create).
                new Date(),
                outlet.id,
                customer.id,
                dto.customerName,
                dto.customerPhone,
                dto.customerEmail ?? null,
                dto.customerAddress,
                region.regionId,
                dto.area ?? null,
                dto.deliveryDate ? new Date(dto.deliveryDate) : null,
                dto.deliveryTimeSlot ?? null,
                dto.deliveryNotes ?? null,
                dto.receiverMessage ?? null,
                dto.cartNote?.trim() || null,
                receiver?.name ?? null,
                receiver?.phone ?? null,
                ...giftColumns(dto),
                'storefront',
                // orders/order-sources.ts: the shop's own Requital storefront.
                'website' satisfies OrderSource,
                dto.orderType,
                dto.paymentMethod,
                deliveryFee,
                roundMoney(taxAmount, shop.currency),
                discount?.id ?? null,
                discountCodeSnapshot ?? null,
                discount ? discountAmount : null,
                giftCard?.id ?? null,
                giftCard?.code ?? null,
                giftCard ? giftCardAmountApplied : null,
                storeCreditMinor > 0 ? storeCreditAmount : null,
                orderTotal,
                // Nothing left to collect through the selected paymentMethod when
                // the gift card covers the order in full — marked paid at
                // creation rather than left 'unpaid' waiting for a payment event
                // that was never going to happen (no online-payment session is
                // created for a zero remainder either, see below).
                remainderTotal <= 0 ? 'paid' : 'unpaid',
                trackingToken,
                shopOrderNumber,
                // Frozen at creation. This path already had shop.currency in hand and
                // passed it straight to the payment gateway as the charge currency —
                // now the order records what it was actually charged in, instead of
                // that being re-derived from a mutable setting later.
                shop.currency,
                // See the matching comment in OrdersService.create — same freeze, same
                // reason, and read on the transaction's own connection so a platform
                // admin changing a rate mid-checkout cannot land between the read and
                // the insert.
                capturedRate?.rateBaseCurrency ?? null,
                capturedRate?.exchangeRate ?? null,
                // MKT-14: where the order came from, plus the cookie-consent state at
                // this moment. NULL = the browser sent nothing (unknown).
                attributionData ? JSON.stringify(attributionData) : null,
                // F9: typed address with no map pin (Maps unavailable): flagged so the
                // merchant confirms it with the customer.
                addressUnverified ? 1 : 0,
                // F1: the shopper's own map pin, kept for the courier dropoff. Only a
                // delivery order with a real, shopper-placed pin: never a pickup, never a
                // typed address (addressManual: no pin exists, and the point the server
                // geocodes for the radius check is a guess that is not stored).
                ...(dropoffPin
                  ? [dropoffPin.lat, dropoffPin.lng]
                  : [null, null]),
                ...idemParams,
                shop.arabicEnabled ? requestLanguage() : 'en',
                awaitingPayment ? 1 : 0,
              ],
            ),
          );
          return res;
        },
      );
      const newOrderId = (result as { insertId: number }).insertId;

      if (itemsData.length > 0) {
        const placeholders = itemsData
          .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .join(', ');
        await conn.query(
          `INSERT INTO orderitem (orderId, productId, productName, variantId, variantLabel, quantity, priceAtPurchase, autoDiscountAmount, unitCost, note, taxClassId, taxRate, taxAmount)
           VALUES ${placeholders}`,
          itemsData.flatMap((d) => [
            newOrderId,
            d.productId,
            d.productName,
            d.variantId,
            d.variantLabel,
            d.quantity,
            d.priceAtPurchase,
            d.autoDiscountAmount,
            d.unitCost,
            d.note,
            d.taxClassId,
            d.taxRate,
            d.taxAmount,
          ]),
        );
      }

      await this.productsService.recordOrderConsumption(
        conn,
        shop.id,
        newOrderId,
        consumedRows,
      );

      if (discount) {
        await this.discountsService.redeem(
          conn,
          discount,
          newOrderId,
          customer.id,
        );
      }

      if (storeCreditMinor > 0) {
        await this.storeCreditService.spend(
          conn,
          shop.id,
          customer.id,
          newOrderId,
          shop.currency,
          storeCreditMinor,
        );
      }

      if (giftCard && giftCardAmountApplied > 0) {
        await this.giftCardsService.redeem(
          conn,
          giftCard.id,
          giftCardAmountApplied,
          newOrderId,
        );
      }

      if (attribution) {
        await this.affiliateService.recordAttribution(
          conn,
          shop.id,
          newOrderId,
          attribution,
        );
      }

      // Gift Cards: any line item(s) that WERE themselves gift-card
      // purchases (not the giftCardCode redeemed above, which is a
      // completely separate concept — one is "paying with a card," this is
      // "buying a card") get issued as real, redeemable giftcard rows now
      // that the order exists. One card per unit — see
      // GiftCardsService.issueForOrder. Self-purchase only for this pass:
      // emailed to the order's own customerEmail, no separate recipient
      // field (see the task's own scope note on gift-to-someone-else).
      const giftCardLines = resolvedItems
        .filter(({ product }) => product.isGiftCard)
        .map(({ price, quantity }) => ({ amount: Number(price), quantity }));
      if (giftCardLines.length > 0) {
        await this.giftCardsService.issueForOrder(
          conn,
          shop.id,
          newOrderId,
          customer.id,
          giftCardLines,
          dto.customerEmail ?? null,
          shop.name,
          // Sold by an unpaid ONLINE order: the codes are emailed once it is paid.
          {
            deferEmail: awaitingPayment,
          },
        );
      }

      if (awaitingPayment) {
        await conn.query(
          `INSERT INTO unpaidorder (orderId, shopId, holdUntil) VALUES (?, ?, NOW(3) + INTERVAL ${UNPAID_HOLD_MINUTES} MINUTE)`,
          [newOrderId, shop.id],
        );
        // "Did not finish paying", until the payment says otherwise.
        await this.abandonedCartsService.save(conn, shop.id, {
          customerName: dto.customerName,
          customerPhone: dto.customerPhone,
          customerEmail: dto.customerEmail ?? null,
          outletId: outlet.id,
          items: cartItems,
          unpaidOrderId: newOrderId,
        });
      } else {
        await this.abandonedCartsService.markRecovered(
          conn,
          shop.id,
          dto.customerPhone,
          newOrderId,
          cartIds,
        );
        await noteForBooks(conn, shop.id, 'order', newOrderId, 'placed');
      }

      return newOrderId;
    });

    const order = await this.checkoutOrderResponse(orderId);

    const gatewayName = this.gatewayFor(shop, dto.paymentMethod);
    // A gift card covering the order in full leaves nothing to charge: no
    // checkout session is created whichever online paymentMethod was selected
    // (the order was already marked 'paid' at creation above).
    if (!(gatewayName && remainderTotal > 0)) {
      // MKT-4: an order that needs no online payment (pay on delivery / pickup,
      // or fully covered by a gift card) is a conversion NOW. An online-payment
      // order is not one until it is paid: PaymentsService.applyWebhookResult
      // queues it then, which also covers the reconciliation sweep. Same job key
      // either way, so the two triggers can never produce two events.
      await this.conversionEventsService.enqueuePurchase(order.id);
      this.notifyOrderPlaced(shop.id, order);
      return { order, checkoutUrl: null };
    }
    // The order has committed and holds stock, a discount use and tenders. If the
    // gateway cannot give the shopper a session, obtainPaymentSession cancels it
    // (when nothing payable exists for it) and throws a safe error; nothing has
    // been announced, by design.
    // The customer's "we received your order", the shop's alert and the rest wait for the
    // payment (PaymentsService.applyWebhookResult).
    return this.obtainPaymentSession(shop, order, gatewayName, remainderTotal);
  }

  // The cart as its recovery link brings it back.
  private async cartSnapshot(
    shopId: number,
    dto: CreatePublicOrderDto,
    items: Awaited<ReturnType<ProductsService['resolveOrderItems']>>,
  ): Promise<CartItemSnapshot[]> {
    const ids = [...new Set(items.map((i) => i.product.id as number))];
    const images = await this.db.query<RowDataPacket[]>(
      `SELECT pi.productId, pi.url FROM productimage pi JOIN product p ON p.id = pi.productId AND p.shopId = ?
        WHERE pi.productId IN (${ids.map(() => '?').join(', ')}) ORDER BY pi.\`order\` DESC, pi.id DESC`,
      [shopId, ...ids],
    );
    const first = new Map(
      images.map((i) => [i.productId as number, i.url as string]),
    );
    return items.map(
      (
        { product, variant, variantLabel, quantity, price },
        idx,
      ): CartItemSnapshot => ({
        productId: product.id as number,
        ...(variant && { variantId: variant.id as number }),
        name: product.name as string,
        ...(variantLabel && { variantLabel }),
        price: Number(price),
        quantity,
        thumbnail: first.get(product.id as number) ?? '',
        ...(Boolean(product.isGiftCard) && { isGiftCard: true }),
        ...(dto.items[idx].note && { note: dto.items[idx].note }),
      }),
    );
  }

  // "We received your order" to the customer plus the merchant alert, for an order that
  // needs no online payment. One that does is announced when it is paid
  // (OrderNotificationsService.announcePlaced). Not awaited, deliberately: a slow or down
  // email/WhatsApp provider must never delay (or, if it throws, fail) checkout for
  // a real customer, the same fire-and-forget/.catch()-guarded discipline as
  // NotifySubscriptionsService.triggerForProduct. The order has already committed
  // by this point; a notification failure is logged, not surfaced.
  private notifyOrderPlaced(
    shopId: number,
    order: Awaited<ReturnType<PublicService['checkoutOrderResponse']>>,
  ) {
    // Exactly once per order: a CAS on order.placedNotifiedAt, so a replayed
    // checkout that finds the announcement unsent can send it, and one that finds
    // it sent cannot send it twice.
    this.db
      .execute(
        `UPDATE \`order\` SET placedNotifiedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND placedNotifiedAt IS NULL`,
        [order.id, shopId],
      )
      .then((res) =>
        res.affectedRows === 1
          ? this.orderNotificationsService.notifyOrderConfirmed(shopId, order)
          : undefined,
      )
      .catch((err: unknown) => {
        logger.error(`order #${order.id}: notifyOrderConfirmed failed`, {
          orderId: order.id,
          shopId,
          error: err instanceof Error ? err.message : String(err),
        });
        // Not announced after all: reopen the marker so a replay can send it,
        // instead of an order that reads "announced" and never was.
        this.db
          .execute(
            `UPDATE \`order\` SET placedNotifiedAt = NULL WHERE id = ? AND shopId = ?`,
            [order.id, shopId],
          )
          .catch(() => undefined);
      });
  }

  // The single pricing path for a storefront checkout, used by createOrder AND
  // quoteDelivery. Throws the same exceptions createOrder always threw (region,
  // radius, zone, minimum order, discount code); nothing here writes.
  private async priceCheckout(
    shop: ShopRow,
    outlet: OutletRow,
    input: Pick<
      CreatePublicOrderDto,
      | 'orderType'
      | 'regionId'
      | 'area'
      | 'latitude'
      | 'longitude'
      | 'discountCode'
      | 'deliveryDate'
    > & { addressManual?: boolean; customerAddress?: string },
    resolvedItems: Awaited<ReturnType<ProductsService['resolveOrderItems']>>,
    // Already checked against the shop's own country by the caller
    // (RegionsService.resolveForShop): the caller is the one that writes it.
    region: { regionId: number | null; regionName: string | null },
    // A quote is re-asked on every debounced address change: it must not write
    // the "matched no zone" warning createOrder logs once per real order.
    // staff: a manual order is warned about a minimum, never refused for it.
    opts: { quiet?: boolean; clientIp?: string; staff?: boolean } = {},
  ) {
    const lines = resolvedItems.map((r) => ({
      productId: r.product.id as number,
      price: r.price,
      quantity: r.quantity,
      amount: Number(r.price) * r.quantity,
      autoCombinable: r.autoCombinable,
      taxRate: r.taxRate,
      taxClassId: r.taxClassId,
    }));
    let subtotal = 0;
    for (const l of lines) subtotal += l.amount;

    let zoneName: string | null = null;
    let deliveryFee = 0;
    let addressUnverified = false;
    let areaMinimum = 0;
    if (input.orderType !== 'pickup') {
      const resolved = await this.resolveDeliveryFee(
        shop,
        outlet,
        input,
        subtotal,
        region.regionName ?? '',
        region.regionId,
        opts.quiet,
        // Only an order (not a quote) geocodes a typed address, and only when
        // the shopper's Maps was unavailable and no pin was given (F9).
        input.addressManual && input.latitude == null
          ? {
              geocodeQuery: opts.quiet
                ? null
                : [input.customerAddress, region.regionName, shop.country]
                    .filter(Boolean)
                    .join(', ')
                    .slice(0, GEOCODE_QUERY_MAX_LENGTH),
              address: input.customerAddress ?? '',
            }
          : null,
      );
      deliveryFee = Number(resolved.fee);
      zoneName = resolved.zoneName;
      addressUnverified = resolved.addressUnverified;
      areaMinimum = resolved.areaMinimum;
    }
    const rules = await this.fulfilmentLimits.pricing(
      shop.id,
      outlet.id,
      input.orderType === 'pickup' ? 'pickup' : 'delivery',
      input.deliveryDate
        ? dateKeyInTimezone(new Date(input.deliveryDate), shop.timezone)
        : undefined,
      shop,
    );
    // An area with a minimum of its own was checked with its fee, and stands in for
    // the shop's. A special date's minimum holds everywhere.
    if (
      rules.minOrder !== null &&
      !opts.staff &&
      (rules.minimumOfDay || !areaMinimum) &&
      subtotal < rules.minOrder
    ) {
      throw new BadRequestException(
        minimumOrderMessage(
          input.orderType === 'pickup' ? 'pickup' : 'delivery',
          rules.minOrder,
          subtotal,
          shop.currency,
        ),
      );
    }
    if (rules.fee) {
      deliveryFee = roundMoney(
        (rules.fee.mode === 'extra' ? deliveryFee : 0) +
          Number(rules.fee.amount),
        shop.currency,
      );
    }

    // Resolved before any write - an invalid/expired/exhausted code throws here
    // rather than silently checking out at full price, unlike affiliate
    // attribution (which never blocks checkout): a discount the customer
    // explicitly entered and expects applied is a different UX contract than
    // passive referral tracking.
    let discount: {
      id: number;
      usageLimit: number | null;
      usageLimitPerCustomer: number | null;
    } | null = null;
    let discountAmount = 0;
    let discountCodeSnapshot: string | undefined;
    if (input.discountCode) {
      // Reserved before the lookup and settled after it (CodeGuessLimiter).
      const ticket = this.codeGuessLimiter.reserve(
        shop.id,
        opts.clientIp,
        input.discountCode,
      );
      let resolved: Awaited<ReturnType<DiscountsService['resolveByCode']>>;
      let evaluated: EvaluateResult;
      try {
        resolved = await this.discountsService.resolveByCode(
          shop.id,
          input.discountCode,
        );
        // Eligibility and the amount come from the resolved lines (server
        // prices, server collection membership), never from client-supplied ids.
        evaluated = this.settleDiscount(
          ticket,
          await this.discountsService.evaluate(resolved, {
            lines: await this.discountsService.buildLines(
              shop.id,
              lines.map((d) => ({
                productId: d.productId,
                price: d.price,
                quantity: d.quantity,
                autoCombinable: d.autoCombinable,
              })),
            ),
            currency: shop.currency,
          }),
        );
      } catch (err) {
        ticket.refund();
        throw err;
      }
      if (!evaluated.valid) {
        throw new BadRequestException(
          evaluated.message ?? 'This discount code cannot be applied',
        );
      }
      discount = resolved!;
      discountAmount = evaluated.discountAmount ?? 0;
      discountCodeSnapshot = evaluated.code;
      if (evaluated.freeShipping) {
        deliveryFee = 0;
      }
    }
    // Tax is computed PER LINE against each product's own tax class, and the
    // order-level discount is apportioned across the lines inside
    // computeOrderTotals - tax is owed on what the customer actually pays for
    // the goods, not the pre-discount list price.
    const totals = computeOrderTotals({
      lines: lines.map((d) => ({
        amount: d.amount,
        taxRate: d.taxRate,
        taxClassId: d.taxClassId,
      })),
      deliveryFee,
      discountAmount,
      taxInclusive: shop.taxInclusive,
      taxOnDelivery: Boolean(shop.taxOnDelivery),
      // Delivery is the shop's own service, so it carries the shop's default
      // (standard) rate rather than any product's class.
      deliveryTaxRate: Number(shop.taxRate),
    });
    // Rounded once, here, to the smallest unit this shop's currency actually
    // has - not a hardcoded 2dp, which silently truncated the third decimal of
    // a KWD/BHD/OMR total.
    const orderTotal = roundMoney(totals.total, shop.currency);
    return {
      region,
      subtotal,
      deliveryFee,
      zoneName,
      addressUnverified,
      discount,
      discountAmount,
      discountCodeSnapshot,
      totals,
      orderTotal,
    };
  }

  // Staff pricing for an admin custom order (DraftOrdersService). It is
  // priceCheckout itself, the function every storefront order is charged by, so
  // the builder's bill split and a storefront checkout of the same cart cannot
  // drift: same zone fee, same discount evaluation, same per-line tax. The
  // address is treated as typed text (a staff order has no map pin), and the
  // call is quiet (no "no zone matched" warning per keystroke). Writes nothing.
  async priceForStaff(
    shopId: number,
    outletId: number,
    input: {
      orderType?: string;
      regionId: number | null;
      regionName: string | null;
      area?: string;
      discountCode?: string;
      customerAddress?: string;
      deliveryDate?: string;
    },
    resolvedItems: Awaited<ReturnType<ProductsService['resolveOrderItems']>>,
    staffKey: string,
  ) {
    const shops = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE id = ?`,
      [shopId],
    );
    const outlets = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, shopId],
    );
    if (!shops[0] || !outlets[0]) {
      throw new BadRequestException('outletId is invalid for this shop');
    }
    return this.priceCheckout(
      shops[0],
      outlets[0],
      {
        orderType: input.orderType as CreatePublicOrderDto['orderType'],
        regionId: input.regionId ?? undefined,
        area: input.area,
        discountCode: input.discountCode,
        addressManual: true,
        customerAddress: input.customerAddress,
        deliveryDate: input.deliveryDate,
      },
      resolvedItems,
      { regionId: input.regionId, regionName: input.regionName },
      { quiet: true, clientIp: staffKey, staff: true },
    );
  }

  // Public, read-only delivery-fee quote for the cart and checkout summary. It
  // creates nothing and runs the exact pricing createOrder runs (priceCheckout),
  // so what it returns is what the order will be charged. Gift card and store
  // credit are payment credits applied after the total and are deliberately not
  // part of a quote. A rejection createOrder would answer with a 400 comes back
  // as status 'unavailable' carrying that same message.
  async quoteDelivery(
    shopSlug: string,
    dto: QuoteDeliveryDto,
    clientIp?: string,
  ) {
    const shop = await this.resolveShop(shopSlug);
    this.assertPublished(shop);
    const outletRows = await this.db.query<(OutletRow & RowDataPacket)[]>(
      `SELECT * FROM outlet WHERE id = ? AND shopId = ? AND active = 1 LIMIT 1`,
      [dto.outletId, shop.id],
    );
    const outlet = outletRows[0];
    if (!outlet) {
      throw new BadRequestException('outletId is invalid for this shop');
    }
    // Uniform refusal BEFORE anything is priced: an id that is not an Available
    // product of THIS shop (unpublished, archived, deleted, another tenant's)
    // gets one identical answer with no amount in it, so this unauthenticated
    // route can neither read an unpublished product's price nor tell which
    // ids exist.
    const askedIds = [...new Set(dto.items.map((i) => i.productId))];
    const availableRows = await this.db.query<
      ({ id: number } & RowDataPacket)[]
    >(
      `SELECT id FROM product WHERE shopId = ? AND ${publicProductSql()} AND id IN (${askedIds
        .map(() => '?')
        .join(', ')})`,
      [shop.id, ...askedIds],
    );
    if (availableRows.length !== askedIds.length) {
      return {
        currency: shop.currency,
        orderType: dto.orderType,
        taxInclusive: shop.taxInclusive,
        status: 'unavailable' as const,
        reason: 'An item in your cart is no longer available',
        zone: null,
        subtotal: null,
        discountAmount: null,
        discountCode: null,
        taxAmount: null,
        deliveryFee: null,
        total: null,
      };
    }
    const resolvedItems = await this.productsService.resolveOrderItems(
      shop.id,
      dto.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        variantId: i.variantId,
        giftCardAmount: i.giftCardAmount,
      })),
    );
    assertOrderWithinLimits(resolvedItems);
    const base = {
      currency: shop.currency,
      orderType: dto.orderType,
      taxInclusive: shop.taxInclusive,
      status: 'quoted' as
        'quoted' | 'pickup_free' | 'needs_address' | 'unavailable',
      reason: null as string | null,
      zone: null as string | null,
      subtotal: null as string | null,
      discountAmount: null as string | null,
      discountCode: null as string | null,
      taxAmount: null as string | null,
      deliveryFee: null as string | null,
      total: null as string | null,
    };
    const money = (n: number) => String(roundMoney(n, shop.currency));
    const goodsSubtotal = resolvedItems.reduce(
      (sum, r) => sum + Number(r.price) * r.quantity,
      0,
    );
    const unquoted = (
      status: 'needs_address' | 'unavailable',
      reason: string | null,
    ) => ({ ...base, status, reason, subtotal: money(goodsSubtotal) });

    if (dto.orderType === 'delivery' && !outlet.deliveryEnabled) {
      return unquoted('unavailable', 'This outlet does not offer delivery');
    }
    if (dto.orderType === 'pickup' && !outlet.pickupEnabled) {
      return unquoted('unavailable', 'This outlet does not offer pickup');
    }
    // Nothing to place the customer with yet: never a fee, never a guess.
    if (
      dto.orderType === 'delivery' &&
      dto.regionId == null &&
      dto.latitude == null &&
      !dto.area
    ) {
      return unquoted('needs_address', null);
    }
    try {
      // Delivery in a country that has regions needs one chosen first; until
      // then it is an incomplete address, not an unavailable one.
      const region = await this.regionsService
        .resolveForShop(shop.id, dto, {
          required: dto.orderType === 'delivery',
        })
        .catch((err: unknown) => {
          throw err instanceof BadRequestException && dto.regionId == null
            ? new DeliveryAddressRequiredException(err.message)
            : err;
        });
      const priced = await this.priceCheckout(
        shop,
        outlet,
        dto,
        resolvedItems,
        region,
        { quiet: true, clientIp },
      );
      return {
        ...base,
        status:
          dto.orderType === 'pickup'
            ? ('pickup_free' as const)
            : ('quoted' as const),
        zone: priced.zoneName,
        subtotal: money(priced.subtotal),
        discountAmount: money(priced.discountAmount),
        discountCode: priced.discountCodeSnapshot ?? null,
        taxAmount: money(priced.totals.taxAmount),
        deliveryFee: money(priced.deliveryFee),
        total: String(priced.orderTotal),
      };
    } catch (err) {
      if (err instanceof DeliveryAddressRequiredException) {
        return unquoted('needs_address', err.message);
      }
      if (err instanceof BadRequestException) {
        return unquoted('unavailable', err.message);
      }
      // A client that has used up its code-guess budget: the debounced quote
      // re-fires on every address change, so this answers in the quote's own
      // shape (generic, nothing about any code) instead of an error status.
      if (err instanceof CodeGuessLockedException) {
        return unquoted('unavailable', CODE_GUESS_LOCKED_MESSAGE);
      }
      throw err;
    }
  }

  private async resolveDeliveryFee(
    shop: { id: number; defaultDeliveryFee: string },
    outlet: {
      id: number;
      latitude: number | null;
      longitude: number | null;
      deliveryRadiusKm: number | null;
    },
    dto: Pick<CreatePublicOrderDto, 'area' | 'latitude' | 'longitude'>,
    subtotal: number,
    regionName: string,
    regionId: number | null,
    quiet = false,
    // F9: Google Maps was unavailable to the shopper and no pin was given. The
    // address is then typed text: geocoded server-side when we are placing an
    // order on a radius outlet, else accepted, and either way flagged.
    manual: { geocodeQuery: string | null; address: string } | null = null,
  ): Promise<{
    fee: string;
    zoneName: string | null;
    addressUnverified: boolean;
    // The matched area's own minimum order (already checked), 0 = it has none.
    areaMinimum: number;
  }> {
    let lat = dto.latitude ?? null;
    let lng = dto.longitude ?? null;
    const addressUnverified = manual != null && (lat == null || lng == null);
    // Radius is the eligibility boundary — if configured, coordinates are
    // required to prove the customer is inside it. Zones (below) then
    // decide the actual fee; radius never itself sets a fee.
    if (outlet.deliveryRadiusKm != null) {
      if ((lat == null || lng == null) && manual) {
        if (manual.geocodeQuery != null) {
          if (manual.address.trim().length < MANUAL_ADDRESS_MIN_LENGTH) {
            throw new DeliveryAddressRequiredException(
              'Please enter your full delivery address',
            );
          }
          // A failed or empty lookup is not a rejection: the address is
          // accepted and flagged so the merchant confirms it with the customer.
          // A found point still has to be inside the radius (real rejection).
          const found = await geocodeAddress(manual.geocodeQuery).catch(
            () => null,
          );
          if (found) {
            lat = found.latitude;
            lng = found.longitude;
          }
        }
      } else if (lat == null || lng == null) {
        throw new DeliveryAddressRequiredException(
          'Your location is required to confirm delivery is available at this address',
        );
      }
    }
    if (outlet.deliveryRadiusKm != null && lat != null && lng != null) {
      const distance = haversineDistanceKm(
        lat,
        lng,
        outlet.latitude!,
        outlet.longitude!,
      );
      if (distance > outlet.deliveryRadiusKm) {
        throw new BadRequestException(
          'This address is outside the outlet’s delivery radius',
        );
      }
    }

    const zones = await this.db.query<(DeliveryzoneRow & RowDataPacket)[]>(
      `SELECT * FROM deliveryzone WHERE outletId = ? AND isActive = 1`,
      [outlet.id],
    );
    // Zone matching never uses a map circle in manual-address mode (F9): the quote
    // cannot geocode (it is re-asked on every change) and the order can, so a
    // geocoded point matching a placed-circle zone would make the order charge a
    // different fee than it quoted. Zones then match by name/region only, in
    // both. The geocoded point is used for the radius check above and nothing else.
    const pin = !manual && lat != null && lng != null ? { lat, lng } : null;
    // Which rule decides the zone: until a merchant has reviewed and confirmed
    // every active zone's regions, the shop keeps the old name matching and no fee
    // changes. See delivery-zones/zone-matching-mode.ts.
    const { mode } = await getZoneMatchingMode(this.db, shop.id);
    let zone: (typeof zones)[number] | null;
    if (mode === 'regions') {
      const regionRows =
        zones.length === 0
          ? []
          : await this.db.query<
              ({ zoneId: number; regionId: number } & RowDataPacket)[]
            >(
              `SELECT zoneId, regionId FROM deliveryzoneregion WHERE zoneId IN (${zones
                .map(() => '?')
                .join(', ')})`,
              zones.map((z) => z.id),
            );
      const regionIdsByZone = new Map<number, number[]>();
      for (const r of regionRows) {
        const list = regionIdsByZone.get(r.zoneId) ?? [];
        list.push(r.regionId);
        regionIdsByZone.set(r.zoneId, list);
      }
      zone = matchDeliveryZoneByRegion(
        zones.map((z) => ({
          ...z,
          regionIds: regionIdsByZone.get(z.id) ?? [],
        })),
        regionId,
        pin,
      );
    } else {
      zone = matchDeliveryZone(zones, dto.area, regionName, pin);
    }
    if (zone) {
      if (subtotal < Number(zone.minOrderAmount)) {
        throw new BadRequestException(
          `Minimum order amount for this area is ${trimDecimal(zone.minOrderAmount)}`,
        );
      }
      return {
        fee: zone.fee,
        zoneName: zone.name,
        addressUnverified,
        areaMinimum: Number(zone.minOrderAmount),
      };
    }

    if (zones.length > 0) {
      // Zones ARE configured for this outlet, but this address didn't match
      // any of them — a merchant zone-name typo or a genuinely uncovered
      // address look identical from here, so this must never silently fall
      // through to the flat default fee. The only intentional fallback is
      // "radius-based delivery is also configured": the outlet has explicitly
      // said "anything within N km is deliverable", so honor that, but flag
      // it loudly so a merchant can notice the zone mismatch. In manual-address
      // mode (F9) the radius was NOT necessarily proven: when the typed address
      // could not be geocoded the default fee is charged on an UNVERIFIED
      // address. That is the accepted ceiling of the manual path, and the order
      // is flagged addressUnverified so the merchant confirms it with the
      // customer before dispatch. A matched zone's minOrderAmount still applies
      // above. With no radius configured either, there's no signal this address
      // is deliverable at all — block rather than guess.
      if (outlet.deliveryRadiusKm == null) {
        throw new BadRequestException(
          'Delivery is not available to this address. It did not match any configured delivery zone',
        );
      }
      if (!quiet) {
        logger.warn(
          'address matched no configured delivery zone, falling back to the shop default delivery fee via radius eligibility; check for a zone-name mismatch',
          {
            outletId: outlet.id,
            area: dto.area ?? null,
            regionName,
            regionId,
            zoneMatchingMode: mode,
          },
        );
      }
    }

    return {
      fee: shop.defaultDeliveryFee,
      zoneName: null,
      addressUnverified,
      areaMinimum: 0,
    };
  }

  // Is there any way to pay this shop before delivery? The same rule checkout uses to
  // list the methods (storefront/lib/payment-methods.ts).
  private async canPayOnline(shop: ShopRow, orderType: 'delivery' | 'pickup') {
    const card =
      orderType === 'delivery'
        ? shop.deliveryPaymentCardOnline
        : shop.pickupPaymentCardOnline;
    const providers = [
      ...(card ? [shop.paymentGateway] : []),
      ...INDEPENDENT_ONLINE_PROVIDERS,
    ];
    for (const provider of providers) {
      if (await this.paymentSettingsService.isUsable(shop.id, provider))
        return true;
    }
    return false;
  }

  private async assertPaymentMethodAvailable(
    shop: Record<string, unknown> & { id: number; paymentGateway: string },
    orderType: 'delivery' | 'pickup',
    paymentMethod: string,
  ) {
    if (
      (INDEPENDENT_ONLINE_PROVIDERS as readonly string[]).includes(
        paymentMethod,
      )
    ) {
      // Not delivery/pickup-scoped — a single enabled flag gates both, same
      // as the Payment Gateways settings page's "visibility toggle" framing.
      const enabled = await this.paymentSettingsService.isUsable(
        shop.id,
        paymentMethod,
      );
      if (!enabled) {
        throw new BadRequestException(
          `'${paymentMethod}' is not an available payment method`,
        );
      }
      return;
    }

    const flags =
      orderType === 'delivery' ? DELIVERY_PAYMENT_FLAGS : PICKUP_PAYMENT_FLAGS;
    const flagKey = (flags as Record<string, string>)[paymentMethod];
    if (!flagKey || !shop[flagKey]) {
      throw new BadRequestException(
        `'${paymentMethod}' is not an available payment method for ${orderType}`,
      );
    }
    if (paymentMethod === 'card_online') {
      // The boolean flag says card_online is offered, but is the shop's
      // active card processor (Nomod/Stripe) actually enabled? A merchant
      // who's explicitly turned off both would otherwise still show "Pay
      // online" client-side (see storefront's cardProcessorEnabled AND),
      // but a direct API call needs the same real check the settings page
      // enforces, not just a client-side hint.
      const processorEnabled = await this.paymentSettingsService.isUsable(
        shop.id,
        shop.paymentGateway,
      );
      if (!processorEnabled) {
        throw new BadRequestException(
          'Online card payment is not currently available',
        );
      }
    }
  }

  // Open now by the usual hours, or by the hours the shop gave this very date. A
  // branch that staff closed by hand stays closed either way.
  private async assertTakingOrders(
    shop: ShopRow,
    outlet: OutletRow,
    orderType: 'delivery' | 'pickup',
  ) {
    try {
      this.assertFulfillmentOpen(shop, outlet, orderType);
    } catch (err) {
      const shutByHand = !computeIsOpen(
        null,
        outlet.closedOverride,
        outlet.closedOverrideSetAt,
        shop.timezone,
      );
      if (
        shutByHand ||
        !(await this.fulfilmentLimits.openBySpecialHours(
          shop,
          outlet.id,
          orderType,
        ))
      ) {
        throw err;
      }
    }
  }

  private assertFulfillmentOpen(
    shop: { timezone: string; deliveryHours: unknown; pickupHours: unknown },
    outlet: {
      businessHours: unknown;
      closedOverride: boolean;
      closedOverrideSetAt: Date | null;
    },
    orderType: 'delivery' | 'pickup',
  ) {
    const outletOpen = computeIsOpen(
      outlet.businessHours,
      outlet.closedOverride,
      outlet.closedOverrideSetAt,
      shop.timezone,
    );
    if (!outletOpen) {
      throw new BadRequestException('This outlet is currently closed');
    }
    const fulfillmentHours =
      orderType === 'delivery' ? shop.deliveryHours : shop.pickupHours;
    // No override at the shop-hours level — closedOverride is an outlet-only
    // concept (already checked above); a null fulfillmentHours record means
    // "always open" for that fulfillment type, same convention as outlet
    // hours.
    const fulfillmentOpen = computeIsOpen(
      fulfillmentHours,
      false,
      null,
      shop.timezone,
    );
    if (!fulfillmentOpen) {
      throw new BadRequestException(
        `${orderType === 'delivery' ? 'Delivery' : 'Pickup'} is not available right now`,
      );
    }
  }

  private assertWithinAcceptanceWindow(
    shop: {
      timezone: string;
      allowSameDayOrders: boolean;
      allowNextDayOrders: boolean;
    },
    deliveryDate: string,
  ) {
    const requestedKey = dateKeyInTimezone(
      new Date(deliveryDate),
      shop.timezone,
    );
    const todayKey = dateKeyInTimezone(new Date(), shop.timezone);
    const tomorrowKey = dateKeyInTimezone(
      new Date(Date.now() + 24 * 60 * 60 * 1000),
      shop.timezone,
    );

    if (requestedKey < todayKey) {
      throw new BadRequestException('The selected date has already passed');
    }
    if (requestedKey === todayKey && !shop.allowSameDayOrders) {
      throw new BadRequestException(
        'Same-day orders are not available right now',
      );
    }
    if (requestedKey === tomorrowKey && !shop.allowNextDayOrders) {
      throw new BadRequestException(
        'Next-day orders are not available right now',
      );
    }
  }

  // Authoritative counterpart to the storefront's own client-side slot
  // generation (lib/slots.ts) — a time slot is required once a delivery/
  // pickup date is chosen, and the submitted value must be a real, still-
  // available slot for that date, not just any string. Regenerating the
  // valid-slot list server-side (via the hand-mirrored generateValidTimeSlots,
  // see time-slots.ts's own comment) and checking membership covers format
  // validity, business-hours compliance, and the same-day cutoff in one
  // check — closing the "held the checkout page open past the cutoff, or
  // skipped the client-side filtering entirely" bypass a client-only check
  // can't.
  private assertValidTimeSlot(
    shop: {
      timezone: string;
      deliveryHours: unknown;
      pickupHours: unknown;
      deliveryTimeSlotGapMinutes: number;
      pickupTimeSlotGapMinutes: number;
    },
    orderType: string,
    deliveryDate: string,
    deliveryTimeSlot: string | undefined,
  ) {
    if (!deliveryTimeSlot) {
      throw new BadRequestException('A time slot is required');
    }
    const hours = (
      orderType === 'pickup' ? shop.pickupHours : shop.deliveryHours
    ) as Parameters<typeof generateValidTimeSlots>[1];
    const gapMinutes =
      orderType === 'pickup'
        ? shop.pickupTimeSlotGapMinutes
        : shop.deliveryTimeSlotGapMinutes;
    const validSlots = generateValidTimeSlots(
      // Bare "YYYY-MM-DD" parses as UTC midnight per the ISO 8601 date-only
      // spec — the same construction assertWithinAcceptanceWindow already
      // uses just above, kept identical here rather than appending a local
      // "T00:00:00" (which would parse in the *server's* local timezone,
      // not the shop's, and could disagree with the already-validated date
      // key above).
      new Date(deliveryDate),
      hours,
      gapMinutes,
      shop.timezone,
      new Date(),
    );
    if (!validSlots.includes(deliveryTimeSlot)) {
      throw new BadRequestException('This time slot is no longer available');
    }
  }

  // The shop behind a slug for a public page that is not catalogue content (the
  // custom-order pay page): the same not-found rule as every public read,
  // including a suspended shop, but no "published" requirement.
  resolveShopBySlug(shopSlug: string): Promise<ShopRow> {
    return this.resolveShop(shopSlug);
  }

  // The shop row behind a public slug, with the same 404s every public read
  // gets (unknown or suspended). Publication is left to the caller: the
  // sitemap 404s an unpublished shop, robots.txt answers "disallow all".
  async resolvePublicShop(shopSlug: string): Promise<ShopRow> {
    return this.resolveShop(shopSlug);
  }

  private async resolveShop(shopSlug: string): Promise<ShopRow> {
    const rows = await this.db.query<(ShopRow & RowDataPacket)[]>(
      `SELECT * FROM shop WHERE subdomain = ? LIMIT 1`,
      [shopSlug],
    );
    const shop = rows[0];
    if (!shop) {
      throw new NotFoundException(`Shop '${shopSlug}' not found`);
    }
    // A suspended shop's storefront goes fully offline — stricter than
    // assertPublished below (which two callers deliberately opt out of for
    // "coming soon"/order-tracking UX). resolveShop is the one real choke
    // point every public content-serving call routes through, so the check
    // belongs here, not in assertPublished, to actually cover all of them.
    if (shop.suspendedAt) {
      throw new NotFoundException(`Shop '${shopSlug}' not found`);
    }
    return shop;
  }

  // Every content-serving endpoint (products/collections/outlets/checkout)
  // is blocked for an unpublished shop — a 404 here reads identically to
  // "shop doesn't exist" for these endpoints, which is intentional: nothing
  // about an unpublished shop's real content should be reachable at all,
  // even by someone who knows the exact slug. getShop() deliberately does
  // NOT call this — the storefront still needs the shop's own name/branding
  // to render a "Coming soon" page instead of a dead end (see
  // ShopLayoutClient), and lookupOrder() (order tracking) also doesn't, so
  // an order placed before the shop was unpublished stays trackable.
  private assertPublished(shop: { subdomain: string; published: boolean }) {
    if (!shop.published) {
      throw new NotFoundException(`Shop '${shop.subdomain}' not found`);
    }
  }

  private async assertOutletBelongsToShop(shopId: number, outletId: number) {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ? LIMIT 1`,
      [outletId, shopId],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Outlet ${outletId} not found`);
    }
  }
}
