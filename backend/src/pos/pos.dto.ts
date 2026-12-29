import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_LINE_QUANTITY } from '../common/order-limits';
import { IsCalendarDay } from '../fulfilment-limits/dto/is-calendar-day';
import { RETURN_REASONS } from '../returns/returns.constants';

export const POS_METHODS = [
  'cash',
  'card_terminal',
  'bank_transfer',
  'other',
] as const;
// Paid with something the customer already bought or was given: no money moves, so it is
// on the report but never in a count.
export const POS_CREDITS = ['gift_card', 'store_credit'] as const;
export const POS_WAYS = [...POS_METHODS, ...POS_CREDITS] as const;
export type PosWay = (typeof POS_WAYS)[number];
export const REFUND_WAYS = [...POS_METHODS, 'store_credit'] as const;
// Orders from outside the till that also show in the kitchen.
export const KITCHEN_ORDERS = ['none', 'apps', 'all'] as const;
// What the QR code on a table does.
export const GUEST_ORDERS = ['off', 'menu', 'ask', 'direct'] as const;
export type PosMethod = (typeof POS_METHODS)[number];

export const POS_MODES = ['counter', 'restaurant'] as const;

// Keys are made on the till (a UUID).
export const KEY_SHAPE = /^[A-Za-z0-9_-]{8,64}$/;

export class OutletQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId?: number;
}

export class SalesQueryDto extends OutletQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

export class CustomerSearchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  search: string;
}

export const STEP_TYPES = [
  'add',
  'change',
  'note',
  'label',
  'customer',
  'discount',
  'course',
  'guests',
  'service',
  'prices',
] as const;

export class PickDto {
  @IsInt()
  @IsPositive()
  id: number;

  @IsInt()
  @IsPositive()
  @Max(20)
  quantity: number;
}

export class PosStepDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsIn(STEP_TYPES)
  type: (typeof STEP_TYPES)[number];

  // add, change, note
  @IsOptional()
  @Matches(KEY_SHAPE)
  line?: string;

  @IsOptional()
  @IsInt()
  @IsPositive()
  productId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  @Max(MAX_LINE_QUANTITY)
  quantity?: number;

  // add: the answers to the questions this product asks
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => PickDto)
  picks?: PickDto[];

  // add, course. NULL: right away.
  @IsOptional()
  @IsIn([1, 2, 3])
  course?: number | null;

  // guests
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  guests?: number;

  // service: charge it on this bill, or not
  @IsOptional()
  @IsBoolean()
  on?: boolean;

  // prices: which special price list. NULL or left out: the normal prices.
  @IsOptional()
  @IsInt()
  @IsPositive()
  priceListId?: number | null;

  // change: how many more (or fewer), never "the quantity is now".
  @IsOptional()
  @IsInt()
  @Min(-MAX_LINE_QUANTITY)
  @Max(MAX_LINE_QUANTITY)
  by?: number;

  // add, for something that is not in the catalogue
  @IsOptional()
  @IsString()
  @MaxLength(120)
  customName?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  customPrice?: number;

  // note (empty clears it), label (the name of a held bill)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  text?: string;

  // customer: an existing one, or a name with a phone. Neither: no customer.
  @IsOptional()
  @IsInt()
  @IsPositive()
  customerId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  @IsOptional()
  @Matches(/^\+?[0-9][0-9\s-]{5,19}$/, {
    message: 'Enter a phone number with digits only',
  })
  customerPhone?: string;

  // discount. No kind: take the discount off.
  @IsOptional()
  @IsIn(['percent', 'fixed', 'code'])
  discountKind?: 'percent' | 'fixed' | 'code';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  discountValue?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  discountCode?: string;
}

export class PosStepsDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  outletId?: number;

  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PosStepDto)
  steps: PosStepDto[];
}

export class PosPaymentDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsIn(POS_WAYS)
  method: PosWay;

  @ValidateIf((o: PosPaymentDto) => o.method === 'gift_card')
  @IsString()
  @MinLength(4)
  @MaxLength(60)
  giftCode?: string;

  // The open till the money goes into.
  @IsInt()
  @IsPositive()
  shiftId: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amount: number;

  // Cash handed over; the change is worked out here.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  tendered?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string;

  // What the screen said was still to pay.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedDue: number;

  @IsOptional()
  @IsBoolean()
  sellAnyway?: boolean;
}

export class GiftCodeDto {
  @IsString()
  @MinLength(4)
  @MaxLength(60)
  code: string;
}

export class PosReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}

class PosRefundItemDto {
  @IsInt()
  @IsPositive()
  orderItemId: number;

  @IsInt()
  @IsPositive()
  quantity: number;
}

export class PosRefundDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PosRefundItemDto)
  items: PosRefundItemDto[];

  @IsIn(RETURN_REASONS)
  reason: (typeof RETURN_REASONS)[number];

  // For what was paid with money. A gift card or store credit gets its own part back.
  @IsIn(REFUND_WAYS)
  method: (typeof REFUND_WAYS)[number];

  // The open till the money comes out of.
  @IsInt()
  @IsPositive()
  shiftId: number;

  @IsOptional()
  @IsBoolean()
  restock?: boolean;
}

export class PosSettingsDto {
  @IsOptional()
  @IsIn(POS_MODES)
  mode?: (typeof POS_MODES)[number];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  cashierMaxDiscountPercent?: number;

  @IsOptional()
  @IsBoolean()
  cashierCustomItems?: boolean;

  @IsOptional()
  @IsBoolean()
  cashierRefunds?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  receiptFooter?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50)
  serviceChargePercent?: number;

  @IsOptional()
  @IsBoolean()
  waiterPayments?: boolean;

  @IsOptional()
  @IsIn(KITCHEN_ORDERS)
  kitchenOrders?: (typeof KITCHEN_ORDERS)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  kitchenLateMinutes?: number;

  @IsOptional()
  @IsIn(GUEST_ORDERS)
  guestOrders?: (typeof GUEST_ORDERS)[number];

  @IsOptional()
  @IsBoolean()
  kioskOn?: boolean;

  @IsOptional()
  @IsBoolean()
  bookingOn?: boolean;

  @IsOptional()
  @IsBoolean()
  bookingAuto?: boolean;

  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(480)
  bookingMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  bookingMaxGuests?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(180)
  bookingDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2880)
  bookingNoticeMinutes?: number;

  // The smallest coin; null switches rounding off.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  cashRounding?: number | null;
}

export class TillDto {
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class TillChangeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class OpenTillDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsInt()
  @IsPositive()
  tillId: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(10_000_000)
  openingCash: number;
}

export class CashMoveDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsIn(['in', 'out'])
  direction: 'in' | 'out';

  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive()
  @Max(10_000_000)
  amount: number;

  @IsString()
  @MinLength(2)
  @MaxLength(255)
  reason: string;
}

class CountDto {
  @IsIn(POS_METHODS)
  method: PosMethod;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(10_000_000)
  counted: number;
}

export class CountsDto {
  @IsArray()
  @ArrayMaxSize(POS_METHODS.length)
  @ValidateNested({ each: true })
  @Type(() => CountDto)
  counts: CountDto[];
}

export class CloseTillDto extends CountsDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class DayQueryDto extends OutletQueryDto {
  @IsOptional()
  @IsCalendarDay()
  date?: string;
}

// ------------------------------------------------------------------ restaurant

export const PLAN_WIDTH = 12;
export const PLAN_HEIGHT = 40;

export class PlanTableDto {
  // None: a new table.
  @IsOptional()
  @IsInt()
  @IsPositive()
  id?: number;

  @IsString()
  @MinLength(1)
  @MaxLength(12)
  name: string;

  @IsInt()
  @Min(1)
  @Max(100)
  seats: number;

  @IsIn(['square', 'round'])
  shape: 'square' | 'round';

  @IsInt()
  @Min(0)
  @Max(PLAN_WIDTH - 2)
  x: number;

  @IsInt()
  @Min(0)
  @Max(PLAN_HEIGHT - 2)
  y: number;

  @IsInt()
  @Min(2)
  @Max(PLAN_WIDTH)
  w: number;

  @IsInt()
  @Min(2)
  @Max(PLAN_WIDTH)
  h: number;

  // May be given to a booking from the website.
  @IsOptional()
  @IsBoolean()
  bookable?: boolean;
}

export class PlanFloorDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  id?: number;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name: string;

  @IsArray()
  @ArrayMaxSize(150)
  @ValidateNested({ each: true })
  @Type(() => PlanTableDto)
  tables: PlanTableDto[];
}

export class PlanDto {
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => PlanFloorDto)
  floors: PlanFloorDto[];
}

export class OpenTableDto {
  // The key of the bill, if the table has none yet.
  @Matches(KEY_SHAPE)
  key: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  guests?: number;
}

export class TabTablesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  tableIds: number[];
}

class SplitLineDto {
  @Matches(KEY_SHAPE)
  line: string;

  @IsInt()
  @IsPositive()
  quantity: number;
}

export class SplitTabDto {
  // The key of the new bill. The same key again changes nothing.
  @Matches(KEY_SHAPE)
  key: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SplitLineDto)
  lines: SplitLineDto[];
}

export class JoinTabDto {
  // The bill that is added to this one.
  @Matches(KEY_SHAPE)
  from: string;
}

export class ChoiceDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  id?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  productId?: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number;

  // Instead of a product.
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  extraPrice: number;
}

export class ChoiceGroupDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @IsInt()
  @Min(0)
  @Max(20)
  minPick: number;

  @IsInt()
  @Min(1)
  @Max(20)
  maxPick: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => ChoiceDto)
  choices: ChoiceDto[];

  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  productIds: number[];
}

export class ListPriceDto {
  @IsInt()
  @IsPositive()
  productId: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number | null;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  price: number;
}

export class PriceListDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  percentOff: number;

  @IsBoolean()
  cashierMayChoose: boolean;

  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ListPriceDto)
  prices: ListPriceDto[];

  @IsArray()
  @ArrayMaxSize(2000)
  @IsInt({ each: true })
  customerIds: number[];
}

export class StationDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  id?: number;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name: string;

  // Gets every item that belongs to no other screen.
  @IsBoolean()
  takesRest: boolean;

  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  collectionIds: number[];
}

export class StationsDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => StationDto)
  stations: StationDto[];
}

export class KitchenQueryDto extends OutletQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  stationId?: number;
}

export class KitchenItemsDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  outletId?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @IsInt({ each: true })
  ids: number[];
}

export class KitchenReadyDto extends KitchenItemsDto {
  @IsBoolean()
  ready: boolean;
}

export class CallCourseDto {
  @IsInt()
  @Min(1)
  @Max(3)
  course: number;
}
