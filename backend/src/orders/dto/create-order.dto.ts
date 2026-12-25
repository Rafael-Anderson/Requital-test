import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_LINE_QUANTITY, MAX_ORDER_LINES } from '../../common/order-limits';

class OrderItemInput {
  @IsInt()
  @IsPositive()
  productId: number;

  // Required when the product has options configured, omitted otherwise —
  // enforced in ProductsService.resolveOrderItems.
  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_LINE_QUANTITY)
  quantity: number;

  // Admin-only manual price adjustment (phone orders, draft orders) — wins
  // over the product/variant's own price when set. Deliberately absent from
  // the public/storefront order DTO — a customer can never set their own price.
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  priceOverride?: number;
}

export class CreateOrderDto {
  @IsString()
  @IsNotEmpty()
  customerName: string;

  @IsString()
  @IsNotEmpty()
  customerPhone: string;

  @IsOptional()
  @IsString()
  customerEmail?: string;

  // Deliberately a free-text field — UAE addresses commonly rely on
  // landmarks/area names rather than a structured street format.
  @IsString()
  @IsNotEmpty()
  customerAddress: string;

  // The region, by id. Options come from GET /regions (staff) or
  // GET /public/:shopSlug/regions (storefront).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number;

  @IsOptional()
  @IsString()
  area?: string;

  @IsOptional()
  @IsDateString()
  deliveryDate?: string;

  @IsOptional()
  @IsString()
  deliveryTimeSlot?: string;

  @IsOptional()
  @IsString()
  deliveryNotes?: string;

  @IsOptional()
  @IsString()
  receiverMessage?: string;

  // A separate receiver (the person who gets the order). Both or neither; see
  // common/order-receiver.ts. Absent = the customer is the receiver.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  receiverName?: string;

  @IsOptional()
  @Matches(/^\+?[0-9][0-9\s-]{5,19}$/, {
    message:
      'receiverPhone must contain only digits, spaces, hyphens, and an optional leading +',
  })
  receiverPhone?: string;

  // A merchant manually applying an affiliate code to an order entered
  // on their behalf — same resolution as the storefront flow (see
  // AffiliateService.resolveAttribution); an unknown/expired/blocked code is
  // silently ignored, never blocks order creation.
  @IsOptional()
  @IsString()
  referralCode?: string;

  // Re-validated and atomically claimed server-side at creation time (see
  // OrdersService.create) — a client-supplied discountAmount is never
  // trusted, only the code itself.
  @IsOptional()
  @IsString()
  discountCode?: string;

  // Attribution / source channel, e.g. "Website organic", "Instagram", "Walk-in".
  // Free text rather than an enum, with ONE exception: the marketplace names
  // (deliveroo, talabat, ...) are reserved for orders the marketplace ingestion
  // writes, because the backend does branch on them (stock holding, payments,
  // messaging, editing). OrdersService.create rejects them, case-insensitively.
  @IsOptional()
  @IsString()
  @MaxLength(191)
  @Matches(/^(?!\s*(deliveroo|talabat|stub_marketplace)\s*$)/i, {
    message: 'That channel name is reserved for marketplace orders',
  })
  channel?: string;

  @IsOptional()
  @IsIn(['delivery', 'pickup'])
  orderType?: string;

  // Required for an admin creating an order (they aren't scoped to one
  // outlet). Ignored for a branch user — the service always forces their
  // own outlet regardless of what's sent here.
  @IsOptional()
  @IsInt()
  @IsPositive()
  outletId?: number;

  // Omitted means "use the shop's defaultDeliveryFee at creation time" — see
  // OrdersService.create. 0 is valid and distinct from omitted (e.g. pickup).
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  deliveryFee?: number;

  // Staff saw that the date is full, closed or too soon, and takes it anyway.
  @IsOptional()
  @IsBoolean()
  allowOverLimit?: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ORDER_LINES)
  @ValidateNested({ each: true })
  @Type(() => OrderItemInput)
  items: OrderItemInput[];
}
