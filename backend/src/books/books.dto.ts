import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CATEGORIES } from './book-accounts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const KEY = /^[A-Za-z0-9_-]{8,64}$/;
const MOST = 1_000_000_000;

export const PAID_WITH = ['bank', 'cash', 'card', 'staff', 'owner'] as const;
export const TAX_KINDS = [
  'standard',
  'zero',
  'exempt',
  'reverse',
  'none',
] as const;

export class KeyDto {
  @Matches(KEY)
  clientKey: string;
}

export class ReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class CostDto extends KeyDto {
  @IsIn(CATEGORIES)
  category: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  description: string;

  // What was paid, with the tax that is in it.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MOST)
  total: number;

  @IsIn(TAX_KINDS)
  taxKind: (typeof TAX_KINDS)[number];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  // As printed on the receipt. Without it the server works it out.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  taxAmount?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsIn(PAID_WITH)
  paidWith: (typeof PAID_WITH)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  labelId?: number | null;
}

export class ExpenseDto extends CostDto {
  @Matches(DAY)
  spentOn: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  paidTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  paidToTrn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  receiptNumber?: string | null;

  // Who paid with their own money.
  @IsOptional()
  @IsInt()
  @Min(1)
  staffUserId?: number | null;
}

export class RepeatingDto extends CostDto {
  @IsInt()
  @Min(1)
  @Max(12)
  everyMonths: number;

  @Matches(DAY)
  firstOn: string;

  @IsOptional()
  @Matches(DAY)
  endsOn?: string | null;
}

export class PaidBackDto {
  @Matches(DAY)
  paidOn: string;

  @IsIn(['bank', 'cash'])
  paidWith: 'bank' | 'cash';
}

export class SpreadDto extends CostDto {
  @Matches(DAY)
  paidOn: string;

  @Matches(MONTH)
  firstMonth: string;

  @IsInt()
  @Min(1)
  @Max(600)
  months: number;
}

export class AssetDto extends KeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @Matches(DAY)
  boughtOn: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MOST)
  total: number;

  @IsIn(TAX_KINDS)
  taxKind: (typeof TAX_KINDS)[number];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100)
  taxRate?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  taxAmount?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsIn(PAID_WITH)
  paidWith: (typeof PAID_WITH)[number];

  @IsInt()
  @Min(1)
  @Max(600)
  months: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  leftover?: number;

  // For something bought before the books started.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  lostBefore?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;
}

export class SellAssetDto {
  @Matches(DAY)
  soldOn: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  soldFor: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  taxAmount?: number;

  @IsIn(['bank', 'cash'])
  paidInto: 'bank' | 'cash';
}

export class LoanDto extends KeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  lender: string;

  @Matches(DAY)
  takenOn: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MOST)
  amount: number;

  @IsIn(['bank', 'cash'])
  paidInto: 'bank' | 'cash';
}

export class LoanPaymentDto extends KeyDto {
  @Matches(DAY)
  paidOn: string;

  @IsIn(['bank', 'cash'])
  paidWith: 'bank' | 'cash';

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  principal: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  interest: number;
}

export const MOVE_KINDS = [
  'move',
  'payout',
  'owner_in',
  'owner_out',
  'tax',
] as const;

export class MoveDto extends KeyDto {
  @IsIn(MOVE_KINDS)
  kind: (typeof MOVE_KINDS)[number];

  @Matches(DAY)
  movedOn: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MOST)
  amount: number;

  // For a payout: what was kept back, without its tax, and that tax.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  fee?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  feeTax?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  from?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  to?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

export class LabelDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  budget?: number | null;

  @IsOptional()
  @Matches(DAY)
  startsOn?: string | null;

  @IsOptional()
  @Matches(DAY)
  endsOn?: string | null;
}

export class PaperDto {
  @IsIn(['order', 'supplierbill'])
  source: 'order' | 'supplierbill';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  sourceId: number;
}

export class LabelLinkDto extends PaperDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  labelId?: number | null;
}

// Papers where the shop's own records do not say what money was for.
export const CHOICES = [
  'order',
  'return',
  'companypayment',
  'giftcard',
  'cashmove',
] as const;

export class ChoiceDto {
  @IsIn(CHOICES)
  source: (typeof CHOICES)[number];

  @IsInt()
  @Min(1)
  sourceId: number;

  @IsInt()
  @Min(1)
  accountId: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string | null;
}

export class RateDto {
  @Matches(/^[A-Z]{3}$/)
  currency: string;

  @Matches(DAY)
  day: string;

  @IsNumber({ maxDecimalPlaces: 10 })
  @Min(0.0000001)
  @Max(1_000_000)
  rate: number;
}

export class CostOfItemDto extends KeyDto {
  @IsInt()
  @Min(1)
  ingredientId: number;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(MOST)
  cost: number;
}

export class AccountDto {
  @Matches(/^[0-9A-Za-z-]{2,10}$/)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsIn(['asset', 'liability', 'equity', 'income', 'cost'])
  type?: 'asset' | 'liability' | 'equity' | 'income' | 'cost';

  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class EntryLineDto {
  @IsInt()
  @Min(1)
  accountId: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  debit?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  credit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  labelId?: number | null;
}

export class EntryDto extends KeyDto {
  @Matches(DAY)
  day: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  text: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EntryLineDto)
  lines: EntryLineDto[];
}

export class ReverseDto extends KeyDto {
  @Matches(DAY)
  day: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;
}

export class LockDto {
  @IsIn(['tax', 'all'])
  what: 'tax' | 'all';

  // NULL opens it again.
  @IsOptional()
  @Matches(DAY)
  until?: string | null;
}

// The opening balances, in the currency of the books. What is left out is taken from the
// shop's own records.
export class OpeningAmountDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  id?: number | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MOST)
  @Max(MOST)
  amount: number;
}

export class OpeningDto {
  @Matches(DAY)
  startDate: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MOST)
  @Max(MOST)
  bank: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  tills: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  safe: number;

  // Still to be paid on the company card.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MOST)
  @Max(MOST)
  card: number;

  // Above zero: to pay. Below zero: to get back.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MOST)
  @Max(MOST)
  tax: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  staff: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MOST)
  loans: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MOST)
  @Max(MOST)
  capital: number;

  // Corrections of what the shop's own records say, for things from before Requital.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OpeningAmountDto)
  alsoOwedToYou?: OpeningAmountDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OpeningAmountDto)
  alsoYouOwe?: OpeningAmountDto[];

  // Gateways and delivery apps: what they hold for the shop on that day.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OpeningAmountDto)
  onTheWay?: OpeningAmountDto[];
}

export class StartDto extends OpeningDto {
  // The preview this was read from. Something else in between answers with a new one.
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  seen: string;
}

export class ListDto {
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  labelId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  source?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sourceId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(['waiting', 'staff'])
  only?: 'waiting' | 'staff';
}

export class StartDayDto {
  @Matches(DAY)
  startDate: string;
}
