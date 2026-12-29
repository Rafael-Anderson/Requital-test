import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SUPPORTED_CURRENCIES } from '../shop/dto/update-shop.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[A-Za-z0-9_-]{8,64}$/;

// `null` clears a field, leaving it out keeps it (class-validator skips both).
export class BuyingSettingsDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000_000)
  approvalLimit?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  overReceivePercent?: number | null;

  @IsOptional()
  @IsIn(['ordered', 'received'])
  billPolicy?: 'ordered' | 'received';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  priceTolerancePercent?: number;
}

export class SupplierDetailDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  taxNumber?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  paymentDays?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  bankName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  accountName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  iban?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  swift?: string | null;
}

export class UnitDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name: string;

  @IsInt()
  @Min(1)
  @Max(100_000)
  factor: number;
}

export class ItemPolicyDto {
  @ValidateIf((o: ItemPolicyDto) => o.billPolicy !== null)
  @IsIn(['ordered', 'received'])
  billPolicy: 'ordered' | 'received' | null;
}

export class SupplierPriceDto {
  @IsInt()
  @Min(1)
  ingredientId: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  unitId?: number | null;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  minQuantity: number;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100_000_000)
  price: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent?: number;

  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  leadTimeDays?: number | null;

  @IsOptional()
  @Matches(DAY)
  validFrom?: string | null;

  @IsOptional()
  @Matches(DAY)
  validTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  supplierSku?: string | null;
}

export class SupplierOrderDto {
  // First choice first. A supplier left out has no place.
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  supplierIds: number[];
}

export class NoteDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  supplierId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  ingredientId?: number;

  @IsIn(['warn', 'block'])
  kind: 'warn' | 'block';

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  text: string;
}

export class NotesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  supplierId?: number;

  // 12,34
  @IsOptional()
  @Matches(/^\d{1,9}(,\d{1,9}){0,199}$/)
  items?: string;
}

export class QuantityLineDto {
  @IsInt()
  @Min(1)
  ingredientId: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  unitId?: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity: number;
}

export class PriceRequestDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @Matches(DAY)
  answerBy?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  supplierIds: number[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuantityLineDto)
  lines: QuantityLineDto[];
}

export class SendPaperDto {
  @IsIn(['email', 'print'])
  how: 'email' | 'print';

  @ValidateIf((o: SendPaperDto) => o.how === 'email')
  @IsEmail()
  @MaxLength(191)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

class QuoteLineDto {
  @IsInt()
  @Min(1)
  lineId: number;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100_000_000)
  price: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent?: number;
}

export class SupplierAnswerDto {
  @IsBoolean()
  declined: boolean;

  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  leadTimeDays?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100_000_000)
  freight?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  prices: QuoteLineDto[];
}

class ChoiceDto {
  @IsInt()
  @Min(1)
  lineId: number;

  @IsInt()
  @Min(1)
  supplierId: number;
}

export class ChooseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChoiceDto)
  choices: ChoiceDto[];

  // The answers that were not chosen: closed, or kept open to order from later.
  @IsBoolean()
  closeOthers: boolean;

  // Put the chosen prices on the suppliers' price lists.
  @IsOptional()
  @IsBoolean()
  keepPrices?: boolean;
}

class AgreementLineDto extends QuantityLineDto {
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100_000_000)
  price: number;
}

export class AgreementDto {
  @IsInt()
  @Min(1)
  supplierId: number;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  title?: string | null;

  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @Matches(DAY)
  startsOn: string;

  @Matches(DAY)
  endsOn: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AgreementLineDto)
  lines: AgreementLineDto[];
}

export class TemplateDto {
  @IsInt()
  @Min(1)
  supplierId: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuantityLineDto)
  lines: QuantityLineDto[];
}

export class AgreementDrawDto {
  @IsInt()
  @Min(1)
  lineId: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity: number;
}

export class OrderFromDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;

  // For an agreement: how many of each line this time.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AgreementDrawDto)
  lines?: AgreementDrawDto[];
}

export class SuggestQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @Matches(DAY)
  from: string;

  @Matches(DAY)
  to: string;

  // Days the order should last.
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(180)
  cover: number;
}

class SuggestedLineDto {
  @IsInt()
  @Min(1)
  ingredientId: number;

  @IsInt()
  @Min(1)
  supplierId: number;

  // In stock units; rounded up to whole boxes when the supplier sells boxes.
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity: number;
}

export class SuggestedOrdersDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => SuggestedLineDto)
  lines: SuggestedLineDto[];
}

export class ReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

export class OptionalNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

class ReverseLineDto {
  // The receipt's line.
  @IsInt()
  @Min(1)
  lineId: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity: number;
}

export class ReverseReceiptDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @Matches(KEY)
  clientKey: string;

  // Left out: everything that is left of the receipt.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReverseLineDto)
  lines?: ReverseLineDto[];
}

export class CostDto {
  @IsIn(['freight', 'customs', 'other'])
  kind: 'freight' | 'customs' | 'other';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000_000)
  amount: number;

  @IsIn(['value', 'quantity'])
  splitBy: 'value' | 'quantity';
}

export const EXPENSE_CATEGORIES = [
  'rent',
  'wages',
  'utilities',
  'phone',
  'fuel',
  'marketing',
  'software',
  'licence',
  'insurance',
  'repairs',
  'packaging',
  'delivery',
  'freight',
  'customs',
  'other',
] as const;
export const TAX_KINDS = [
  'standard',
  'zero',
  'exempt',
  'reverse',
  'none',
] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

export class BillLineDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  poLineId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  ingredientId?: number;

  @IsOptional()
  @IsIn(EXPENSE_CATEGORIES)
  category?: (typeof EXPENSE_CATEGORIES)[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description: string;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(1_000_000)
  quantity: number;

  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100_000_000)
  unitPrice: number;

  @IsIn(TAX_KINDS)
  taxKind: TaxKind;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate: number;
}

export class BillDto {
  @IsInt()
  @Min(1)
  supplierId: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;

  @IsIn(['bill', 'credit'])
  kind: 'bill' | 'credit';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  supplierNumber?: string | null;

  @Matches(DAY)
  billDate: string;

  @IsOptional()
  @Matches(DAY)
  dueDate?: string | null;

  @IsIn(SUPPORTED_CURRENCIES)
  currency: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  // The tax as printed, when it is a fils or two away from ours.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  taxTotal?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => BillLineDto)
  lines: BillLineDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  fileIds?: number[];

  // Save although this supplier already has a bill with this number.
  @IsOptional()
  @IsBoolean()
  sameNumberIsFine?: boolean;
}

export class ListBillsQueryDto {
  @IsOptional()
  @IsIn(['open', 'look', 'draft', 'done', 'all'])
  show?: 'open' | 'look' | 'draft' | 'done' | 'all';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

class PaymentPartDto {
  @IsInt()
  @Min(1)
  billId: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000_000)
  amount: number;
}

export class PaymentDto {
  // Made by the screen once per payment, so pressing twice records it once.
  @Matches(KEY)
  clientKey: string;

  @Matches(DAY)
  paidOn: string;

  @IsIn(['bank', 'cash', 'card', 'credit'])
  method: 'bank' | 'cash' | 'card' | 'credit';

  // Which credit note is used up, for method "credit".
  @ValidateIf((o: PaymentDto) => o.method === 'credit')
  @IsInt()
  @Min(1)
  creditBillId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PaymentPartDto)
  parts: PaymentPartDto[];

  // The person read that a bill says Wait or Look and pays it anyway.
  @IsOptional()
  @IsBoolean()
  anyway?: boolean;
}

export class ListPaymentsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

export class BankListQueryDto {
  @Matches(/^\d{1,10}(,\d{1,10}){0,199}$/)
  bills: string;
}

export class ComplaintDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  poId?: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  text: string;
}

export class ListByOutletQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId?: number;
}

export class ToBillQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  poId?: number;
}

export class ReadBillQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId?: number;
}

export class ConfirmBillDto {
  @IsOptional()
  @IsBoolean()
  sameNumberIsFine?: boolean;
}
