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
  reason: string;
}

export class CostDto extends KeyDto {
  category: string;

  description: string;

  // What was paid, with the tax that is in it.
  total: number;

  taxKind: (typeof TAX_KINDS)[number];

  taxRate?: number;

  // As printed on the receipt. Without it the server works it out.
  taxAmount?: number;

  currency?: string;

  paidWith: (typeof PAID_WITH)[number];

  outletId?: number | null;

  labelId?: number | null;
}

export class ExpenseDto extends CostDto {
  @Matches(DAY)
  spentOn: string;

  paidTo?: string | null;

  paidToTrn?: string | null;

  receiptNumber?: string | null;

  // Who paid with their own money.
  staffUserId?: number | null;
}

export class RepeatingDto extends CostDto {
  everyMonths: number;

  @Matches(DAY)
  firstOn: string;

  @Matches(DAY)
  endsOn?: string | null;
}

export class PaidBackDto {
  @Matches(DAY)
  paidOn: string;

  paidWith: 'bank' | 'cash';
}

export class SpreadDto extends CostDto {
  @Matches(DAY)
  paidOn: string;

  @Matches(MONTH)
  firstMonth: string;

  months: number;
}

export class AssetDto extends KeyDto {
  name: string;

  @Matches(DAY)
  boughtOn: string;

  total: number;

  taxKind: (typeof TAX_KINDS)[number];

  taxRate?: number;

  taxAmount?: number;

  currency?: string;

  paidWith: (typeof PAID_WITH)[number];

  months: number;

  leftover?: number;

  // For something bought before the books started.
  lostBefore?: number;

  outletId?: number | null;
}

export class SellAssetDto {
  @Matches(DAY)
  soldOn: string;

  soldFor: number;

  taxAmount?: number;

  paidInto: 'bank' | 'cash';
}

export class LoanDto extends KeyDto {
  lender: string;

  @Matches(DAY)
  takenOn: string;

  amount: number;

  paidInto: 'bank' | 'cash';
}

export class LoanPaymentDto extends KeyDto {
  @Matches(DAY)
  paidOn: string;

  paidWith: 'bank' | 'cash';

  principal: number;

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
  kind: (typeof MOVE_KINDS)[number];

  @Matches(DAY)
  movedOn: string;

  amount: number;

  // For a payout: what was kept back, without its tax, and that tax.
  fee?: number;

  feeTax?: number;

  from?: string;

  to?: string;

  outletId?: number | null;

  note?: string | null;
}

export class LabelDto {
  name: string;

  budget?: number | null;

  @Matches(DAY)
  startsOn?: string | null;

  @Matches(DAY)
  endsOn?: string | null;
}

export class LabelLinkDto {
  source: 'order' | 'supplierbill';

  sourceId: number;

  labelId?: number | null;
}

export class ChoiceDto {
  source: string;

  sourceId: number;

  accountId: number;

  note?: string | null;
}

export class RateDto {
  currency: string;

  @Matches(DAY)
  day: string;

  rate: number;
}

export class CostOfItemDto extends KeyDto {
  ingredientId: number;

  cost: number;
}

export class AccountDto {
  @Matches(/^[0-9A-Za-z-]{2,10}$/)
  code: string;

  name: string;

  type?: 'asset' | 'liability' | 'equity' | 'income' | 'cost';

  archived?: boolean;
}

export class EntryLineDto {
  accountId: number;

  debit?: number;

  credit?: number;

  outletId?: number | null;

  labelId?: number | null;
}

export class EntryDto extends KeyDto {
  @Matches(DAY)
  day: string;

  text: string;

  lines: EntryLineDto[];
}

export class ReverseDto extends KeyDto {
  @Matches(DAY)
  day: string;

  reason: string;
}

export class LockDto {
  what: 'tax' | 'all';

  // NULL opens it again.
  @Matches(DAY)
  until?: string | null;
}

// The opening balances, in the currency of the books. What is left out is taken from the
// shop's own records.
export class OpeningAmountDto {
  id?: number | null;

  name?: string;

  amount: number;
}

export class OpeningDto {
  @Matches(DAY)
  startDate: string;

  bank: number;

  tills: number;

  safe: number;

  // Still to be paid on the company card.
  card: number;

  // Above zero: to pay. Below zero: to get back.
  tax: number;

  staff: number;

  loans: number;

  capital: number;

  // Corrections of what the shop's own records say, for things from before Requital.
  alsoOwedToYou?: OpeningAmountDto[];

  alsoYouOwe?: OpeningAmountDto[];

  // Gateways and delivery apps: what they hold for the shop on that day.
  onTheWay?: OpeningAmountDto[];
}

export class StartDto extends OpeningDto {
  // The preview this was read from. Something else in between answers with a new one.
  seen: string;
}

export class ListDto {
  @Matches(DAY)
  from?: string;

  @Matches(DAY)
  to?: string;

  page?: number;

  outletId?: number;

  labelId?: number;

  accountId?: number;

  source?: string;

  sourceId?: number;

  search?: string;

  only?: 'waiting' | 'staff';
}

export class StartDayDto {
  @Matches(DAY)
  startDate: string;
}
