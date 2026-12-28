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
] as const;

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

  @IsIn(POS_METHODS)
  method: PosMethod;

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

  @IsIn(POS_METHODS)
  method: PosMethod;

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
