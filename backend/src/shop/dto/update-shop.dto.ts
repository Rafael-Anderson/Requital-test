import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  Min,
  MaxLength,
} from 'class-validator';
import { normalizeTrn } from '../../common/normalize';
import { IsIanaTimeZone } from '../../common/validators/is-iana-time-zone.validator';

// The single source of truth for which currencies the backend will accept.
// Widening this list is the deliberate, visible act that turns multi-currency
// on - which is why it is a named constant rather than an inline literal.
//
// WIDENED (Phase 2a / A6). It was ['AED'] while the money layer was being built:
// every amount carried an implicit currency, so a second one would have produced
// silently wrong charges, invoices and reports. The groundwork that had to land
// first, and has:
//   A1  every money-bearing row records its OWN currency (never re-read live)
//   A2  an exchange-rate table, and the rate frozen onto each order
//   A3  one rounding policy keyed off the currency's real minor-unit factor,
//       applied once per stored column at persist
//   A4  a refund is denominated in the currency of the charge it reverses
//   A5  every backend consumer and both frontends read the CAPTURED currency
// `minorUnitFactor` has always known all seven (KWD/BHD/OMR are 1000, not 100),
// which is what makes this a list change rather than an audit of every
// conversion in the codebase.
//
// The order matches the admin dropdown: AED first as the platform's home market.
export const SUPPORTED_CURRENCIES = [
  'AED',
  'SAR',
  'KWD',
  'QAR',
  'BHD',
  'OMR',
  'USD',
] as const;

export class UpdateShopDto {
  // Gates storefront visibility — see PublicService.assertPublished and the
  // admin "Publish your store" action (Settings > Business Information). A
  // plain boolean, not a one-way "publish" endpoint: a merchant can also
  // unpublish (e.g. going on hiatus) through the same field.
  @IsOptional()
  @IsBoolean()
  published?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  // TEMPORARY LOCK, to be removed when real multi-currency ships (Phase 2a,
  // audit docs/plans/product-capability-audit.md D6 / I18N-4). Note there is a
  // second, unrelated "D6" in docs/plans/google-shopping-listing.md about
  // shipping - this is the multi-currency one.
  //
  // The admin has offered a seven-option currency dropdown for a long time
  // while this field validated only @IsString() @MaxLength(10), so any merchant
  // could set a currency the platform cannot actually honour. Nothing downstream
  // is currency-aware enough to survive it:
  //   - StripePaymentProvider serialises amounts in minor units, and until the
  //     companion fix in common/currency-minor-units.ts it multiplied by 100
  //     unconditionally - wrong by 10x for the three-decimal currencies
  //     (KWD/BHD/OMR) that same dropdown offered
  //   - ~~PayPal's refundPayment hardcodes 'AED'~~ fixed in Phase 2a/A4:
  //     RefundPaymentParams now carries the original charge's currency, read off
  //     paymenttransaction.currency
  //   - every admin money display and all three notification templates
  //     concatenate a literal "AED"
  // So the value reached a real payment gateway as the charge currency; this was
  // never display-only. Every shop in the database is AED today, so locking to
  // AED takes nothing away from anyone - it only closes a door that should not
  // have been open.
  //
  // This is the enforcement point for the whole field: shop.service.ts's update
  // is the ONLY write path to shop.currency (signup never sets it, so new shops
  // take the column default 'AED').
  @IsOptional()
  @IsString()
  @MaxLength(10)
  @IsIn(SUPPORTED_CURRENCIES, {
    message: `currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}`,
  })
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  legalName?: string;

  @IsOptional()
  @IsIn(['brand', 'legal'])
  trademarkFormat?: string;

  @IsOptional()
  @IsString()
  logoUrl?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  whatsappCountryCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  whatsappNumber?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @IsIanaTimeZone()
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  notifyWhatsapp?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyCustomersWhatsapp?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyEmail?: boolean;

  // Abandoned Cart Recovery — off by default, deliberate opt-in (see
  // schema.prisma's comment on shop.notifyAbandonedCart).
  @IsOptional()
  @IsBoolean()
  notifyAbandonedCart?: boolean;

  @IsOptional()
  @IsInt()
  @IsPositive()
  abandonedCartWindowMinutes?: number;

  // Low Stock daily digest — off by default.
  @IsOptional()
  @IsBoolean()
  notifyLowStockDigest?: boolean;

  // ANL-5 scheduled report emails, both opt-in and off by default - see the
  // migration for why a platform-wide default-on would be discovered in
  // merchants' inboxes.
  @IsOptional()
  @IsBoolean()
  notifyDailySalesSummary?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyWeeklyDigest?: boolean;

  // Bill of Materials auto-deduction — on by default (see schema.prisma's
  // comment on shop.autoDeductIngredientStock for why this one defaults
  // differently from the notify* toggles above).
  @IsOptional()
  @IsBoolean()
  autoDeductIngredientStock?: boolean;

  // --- Store Configuration ---

  @IsOptional()
  @IsString()
  @MaxLength(100)
  businessType?: string;

  @IsOptional()
  @IsIn(['en', 'ar'])
  defaultLanguage?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  defaultDeliveryFee?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  taxDisplayText?: string;

  // Tax registration number, printed on invoices. Digits only, like at signup; an
  // empty string clears it.
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeTrn(value) : value,
  )
  @MaxLength(50)
  trn?: string;

  @IsOptional()
  @IsIn(['grid', 'list'])
  productDisplayOrientation?: string;

  @IsOptional()
  @IsBoolean()
  productImageZoomEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  showCollectionMenu?: boolean;

  @IsOptional()
  @IsBoolean()
  allowPreOrders?: boolean;

  @IsOptional()
  @IsBoolean()
  customerConfirmationRequired?: boolean;

  @IsOptional()
  @IsBoolean()
  externalDeliveryEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  asapDeliveryEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  deliveryCalendarEnabled?: boolean;

  // JSON string — see shop.businessHours in schema.prisma for the shape.
  @IsOptional()
  @IsString()
  businessHours?: string;

  @IsOptional()
  @IsBoolean()
  whatsappFloatingButtonEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  birthdayDiscountEnabled?: boolean;

  // Which admin product-form experience this shop's merchants get — see
  // schema.prisma's comment on shop.productEditorMode.
  @IsOptional()
  @IsIn(['simple', 'advanced'])
  productEditorMode?: string;

  @IsOptional()
  @IsBoolean()
  customerSurveyEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  sendDeliveryPhotoToCustomer?: boolean;

  @IsOptional()
  @IsBoolean()
  showDeliveryTime?: boolean;

  @IsOptional()
  @IsBoolean()
  dynamicThemeBuilderEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  disableStoreCart?: boolean;

  @IsOptional()
  @IsIn(['buy_now', 'contact_to_order'])
  cartDisabledMode?: string;

  // --- Online Presence ---
  // Shape/domain validation happens in ShopService — keys and URL format
  // aren't expressible as a plain class-validator decorator here.
  @IsOptional()
  @IsObject()
  socialLinks?: Record<string, string>;

  // --- Delivery & Pickup (business-level, shared across every outlet) ---
  // "At least one payment method per context" is checked in ShopService —
  // not expressible as a per-field decorator.

  @IsOptional()
  @IsBoolean()
  deliveryPaymentCardOnline?: boolean;

  @IsOptional()
  @IsBoolean()
  deliveryPaymentCashOnDelivery?: boolean;

  @IsOptional()
  @IsBoolean()
  deliveryPaymentCardOnDelivery?: boolean;

  @IsOptional()
  @IsBoolean()
  pickupPaymentCardOnline?: boolean;

  @IsOptional()
  @IsBoolean()
  pickupPaymentCashOnPickup?: boolean;

  @IsOptional()
  @IsBoolean()
  pickupPaymentCardOnPickup?: boolean;

  @IsOptional()
  @IsObject()
  deliveryHours?: Record<
    string,
    { open: string; close: string; closed: boolean }
  >;

  @IsOptional()
  @IsObject()
  pickupHours?: Record<
    string,
    { open: string; close: string; closed: boolean }
  >;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  deliveryTimeSlotGapMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  deliveryPreparationTimeMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  deliveryPreparationPlusDeliveryTimeMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedDeliveryTimeFrom?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedDeliveryTimeTo?: number;

  @IsOptional()
  @IsIn(['minutes', 'hours'])
  estimatedDeliveryTimeUnit?: string;

  // #13 — "HH:MM" same-day cutoff, or null to turn the earliest-delivery
  // estimate off. @IsOptional() skips both null and undefined, so null
  // (clear) passes and reaches the UPDATE; undefined leaves it untouched.
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'sameDayCutoffTime must be HH:MM (24-hour)',
  })
  sameDayCutoffTime?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pickupTimeSlotGapMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pickupPreparationTimeMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pickupPreparationPlusTimeMinutes?: number;

  // --- Order Setting ---

  @IsOptional()
  @IsBoolean()
  allowSameDayOrders?: boolean;

  @IsOptional()
  @IsBoolean()
  allowNextDayOrders?: boolean;

  @IsOptional()
  @IsBoolean()
  giftOptionsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  occasionRemindersEnabled?: boolean;

  // Arabic for shoppers; see docs/reference/arabic.md.
  @IsOptional()
  @IsBoolean()
  arabicEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  arabicFirst?: boolean;

  @IsOptional()
  @IsBoolean()
  invoiceBilingual?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  taxRate?: number;

  @IsOptional()
  @IsBoolean()
  taxInclusive?: boolean;

  // Whether the delivery fee itself is taxable. false is what order-pricing.ts
  // has always done (tax on the goods subtotal only) - this is the switch its
  // own header comment asked for. Read by the per-line computation (B2), so
  // toggling it changes no total yet.
  @IsOptional()
  @IsBoolean()
  taxOnDelivery?: boolean;

  // paymentGateway is deliberately NOT settable here anymore — it moved to
  // PATCH /payment-settings/:provider, the only place that enforces the
  // nomod/stripe mutual-exclusivity rule. Leaving it reachable through this
  // generic shop-update endpoint too would let a direct API call bypass
  // that check entirely (whitelist:true + forbidNonWhitelisted:true on the
  // global ValidationPipe means a client that still sends it now gets a
  // clean 400, not a silent no-op). See PaymentSettingsService.
}
