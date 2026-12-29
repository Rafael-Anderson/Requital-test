import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsObject,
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
import { QUOTE_STARTER_KEYS, type QuoteStarter } from './quote-starters';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[A-Za-z0-9_-]{8,64}$/;
const MONEY_MAX = 100_000_000;

// `null` clears a field, leaving it out keeps it (class-validator skips both).

export class CompanySettingsDto {
  @IsOptional() @IsInt() @Min(1) @Max(365) quoteDays?: number;
  @IsOptional()
  @IsIn(['ordered', 'delivered'])
  invoicePolicy?: 'ordered' | 'delivered';
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentDays?: number;
  @IsOptional() @IsIn(['warn', 'block']) creditLimitAction?: 'warn' | 'block';
  @IsOptional() @IsBoolean() branchSeesMargin?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(60) quoteReminderDays?: number | null;
  @IsOptional() @IsString() @MaxLength(5000) quoteTerms?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) bankDetails?: string | null;
}

export class ReminderStepDto {
  @IsInt() @Min(-60) @Max(365) days: number;
  @IsString() @IsNotEmpty() @MaxLength(191) subject: string;
  @IsString() @IsNotEmpty() @MaxLength(5000) body: string;
  @IsBoolean() isOn: boolean;
}

// ------------------------------------------------------------- companies

export class ListCompaniesDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['active', 'archived']) state?: 'active' | 'archived';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class CompanyDto {
  @IsIn(['company', 'person']) kind: 'company' | 'person';
  @IsString() @IsNotEmpty() @MaxLength(191) name: string;
  @IsOptional() @IsString() @MaxLength(191) legalName?: string | null;
  @IsOptional() @IsString() @MaxLength(40) trn?: string | null;
  @ValidateIf((o: CompanyDto) => Boolean(o.email))
  @IsEmail()
  @MaxLength(191)
  email?: string | null;
  @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @Matches(/^[A-Z]{2}$/) countryCode?: string | null;
  @IsOptional() @IsIn(['en', 'ar']) language?: 'en' | 'ar' | null;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;
  // The rest is money: an admin or a manager sets it.
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentDays?: number | null;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MONEY_MAX)
  creditLimit?: number | null;
  @IsOptional() @IsInt() @Min(1) priceListId?: number | null;
  @IsOptional() @IsInt() @Min(1) salespersonUserId?: number | null;
  @IsOptional()
  @IsIn(['ordered', 'delivered'])
  invoicePolicy?: 'ordered' | 'delivered' | null;
  @IsOptional() @IsBoolean() monthlyInvoice?: boolean;
  @IsOptional() @IsBoolean() noReminders?: boolean;
}

export class PersonDto {
  @IsString() @IsNotEmpty() @MaxLength(191) name: string;
  @IsOptional() @IsString() @MaxLength(80) role?: string | null;
  @ValidateIf((o: PersonDto) => Boolean(o.email))
  @IsEmail()
  @MaxLength(191)
  email?: string | null;
  @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @IsBoolean() getsInvoices?: boolean;
  @IsOptional() @IsBoolean() seesMoney?: boolean;
  @IsOptional() @IsInt() @Min(1) customerId?: number | null;
}

export class AddressDto {
  @IsString() @IsNotEmpty() @MaxLength(80) label: string;
  @IsString() @IsNotEmpty() @MaxLength(1000) address: string;
  @IsOptional() @IsInt() @Min(1) regionId?: number | null;
  @IsOptional() @IsString() @MaxLength(191) area?: string | null;
  @IsOptional() @IsString() @MaxLength(191) receiverName?: string | null;
  @IsOptional() @IsString() @MaxLength(30) receiverPhone?: string | null;
}

export class ArchiveDto {
  @IsBoolean() archived: boolean;
}

// ---------------------------------------------------------------- quotes

export class ListQuotesDto {
  @IsOptional()
  @IsIn([
    'open',
    'draft',
    'sent',
    'seen',
    'accepted',
    'declined',
    'expired',
    'cancelled',
  ])
  state?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) companyId?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) outletId?: number;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class QuoteLineDto {
  @Matches(/^[A-Za-z0-9_-]{1,24}$/) id: string;
  @IsIn(['item', 'section', 'note']) kind: 'item' | 'section' | 'note';
  @IsOptional() @IsString() @MaxLength(2000) text: string | null;
  @IsOptional() @IsInt() @Min(1) productId: number | null;
  @IsOptional() @IsInt() @Min(1) variantId: number | null;
  @IsOptional() @IsString() @MaxLength(191) name: string | null;
  @IsOptional() @IsString() @MaxLength(191) variantLabel: string | null;
  @IsOptional() @IsString() @MaxLength(500) photo: string | null;
  @IsInt() @Min(1) @Max(100_000) quantity: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MONEY_MAX) price: number;
  @IsBoolean() autoPrice: boolean;
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPercent: number;
  @IsBoolean() optional: boolean;
  @IsBoolean() taxable: boolean;
}

export class QuoteDiscountDto {
  @IsIn(['percent', 'fixed']) type: 'percent' | 'fixed';
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MONEY_MAX) value: number;
}

export class QuoteDepositDto {
  @IsIn(['percent', 'amount']) type: 'percent' | 'amount';
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MONEY_MAX) value: number;
}

export class QuoteContentDto {
  @IsIn([1]) v: 1;
  @IsOptional() @IsString() @MaxLength(5000) intro: string | null;
  @IsOptional() @IsString() @MaxLength(5000) terms: string | null;
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
  @IsBoolean() showDiscounts: boolean;
  @IsOptional()
  @ValidateNested()
  @Type(() => QuoteDiscountDto)
  discount: QuoteDiscountDto | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => QuoteDepositDto)
  deposit: QuoteDepositDto | null;
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  photos: string[];
  @IsIn(['delivery', 'pickup']) orderType: 'delivery' | 'pickup';
  @IsOptional() @IsString() @MaxLength(1000) address: string | null;
  @IsOptional() @IsInt() @Min(1) regionId: number | null;
  @IsOptional() @IsString() @MaxLength(191) area: string | null;
  @IsOptional() @Matches(DAY) deliveryDate: string | null;
  @IsOptional() @IsString() @MaxLength(100) deliveryTimeSlot: string | null;
  @IsOptional() @IsString() @MaxLength(191) receiverName: string | null;
  @IsOptional() @IsString() @MaxLength(30) receiverPhone: string | null;
  @IsOptional() @IsString() @MaxLength(1000) note: string | null;
  @IsOptional() @IsString() @MaxLength(80) poNumber: string | null;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MONEY_MAX)
  deliveryFee: number | null;
}

export class NewQuoteDto {
  @IsInt() @Min(1) companyId: number;
  @IsOptional() @IsInt() @Min(1) personId?: number | null;
  @IsInt() @Min(1) outletId: number;
  @IsOptional() @IsString() @MaxLength(191) title?: string | null;
  @IsOptional() @IsInt() @Min(1) templateId?: number | null;
  @IsOptional() @IsIn(QUOTE_STARTER_KEYS) starter?: QuoteStarter | null;
  @IsOptional() @IsInt() @Min(1) copyOf?: number | null;
}

export class QuoteDto {
  // The version of the page that was open: a second editor is told.
  @IsISO8601() updatedAt: string;
  @IsOptional() @IsString() @MaxLength(191) title?: string | null;
  @IsOptional() @IsInt() @Min(1) personId?: number | null;
  @Matches(DAY) validUntil: string;
  @IsOptional() @IsInt() @Min(1) salespersonUserId?: number | null;
  @IsInt() @Min(1) outletId: number;
  @ValidateNested() @Type(() => QuoteContentDto) content: QuoteContentDto;
}

export class QuotePreviewDto {
  @IsInt() @Min(1) companyId: number;
  @IsInt() @Min(1) outletId: number;
  @ValidateNested() @Type(() => QuoteContentDto) content: QuoteContentDto;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  extras?: string[];
}

export class QuoteDeliveryDto {
  @IsOptional() @IsString() @MaxLength(1000) address?: string | null;
  @IsOptional() @IsInt() @Min(1) regionId?: number | null;
  @IsOptional() @IsString() @MaxLength(191) area?: string | null;
  @IsOptional() @Matches(DAY) deliveryDate?: string | null;
  @IsOptional() @IsString() @MaxLength(100) deliveryTimeSlot?: string | null;
  @IsOptional() @IsString() @MaxLength(191) receiverName?: string | null;
  @IsOptional() @IsString() @MaxLength(30) receiverPhone?: string | null;
}

export class AllowDto {
  @IsOptional() @IsBoolean() allowOverLimit?: boolean;
  @IsOptional() @IsBoolean() allowOverCredit?: boolean;
}

export class StaffAcceptDto extends AllowDto {
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) extras: string[];
  @IsString() @IsNotEmpty() @MaxLength(191) name: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
}

export class SendQuoteDto {
  // Empty: only open the link, for WhatsApp or paper.
  @IsOptional() @IsEmail() @MaxLength(191) email?: string | null;
  @IsOptional() @IsString() @MaxLength(3000) message?: string | null;
}

export class SendMailDto {
  @IsEmail() @MaxLength(191) email: string;
  @IsOptional() @IsString() @MaxLength(3000) message?: string | null;
}

export class TextDto {
  @IsString() @IsNotEmpty() @MaxLength(2000) text: string;
}

export class QuoteTemplateDto {
  @IsInt() @Min(1) quoteId: number;
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
}

// ------------------------------------------------------- the customer's page

export class PublicPriceDto {
  @IsInt() @Min(1) version: number;
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(24, { each: true })
  extras: string[];
}

export class PublicAcceptDto extends PublicPriceDto {
  @IsNumber() @Min(0) total: number;
  @IsString() @IsNotEmpty() @MaxLength(191) name: string;
  // Exactly one of the two.
  @IsOptional() @IsString() @MaxLength(191) typed?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(200) drawn?: unknown[] | null;
}

export class PublicDeclineDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @IsString() @MaxLength(191) name?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string | null;
}

export class PublicQuestionDto {
  @IsString() @IsNotEmpty() @MaxLength(191) name: string;
  @IsString() @IsNotEmpty() @MaxLength(2000) text: string;
}

export class PublicPayDto {
  @IsIn(['deposit', 'all']) what: 'deposit' | 'all';
}

// --------------------------------------------------------------- invoices

export class ListInvoicesDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) companyId?: number;
  @IsOptional()
  @IsIn(['invoice', 'deposit', 'credit', 'proforma'])
  kind?: string;
  @IsOptional() @IsIn(['open', 'late', 'paid']) state?:
    'open' | 'late' | 'paid';
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class WaitingDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) companyId?: number;
}

export class InvoiceOrderLineDto {
  // NULL is the delivery fee.
  @IsOptional() @IsInt() @Min(1) itemId?: number | null;
  @IsInt() @Min(0) @Max(100_000) quantity: number;
}

export class InvoiceOrderDto {
  @IsInt() @Min(1) orderId: number;
  // Left out: everything that is left.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => InvoiceOrderLineDto)
  lines?: InvoiceOrderLineDto[];
}

export class InvoiceDto {
  @IsIn(['invoice', 'proforma']) kind: 'invoice' | 'proforma';
  @IsInt() @Min(1) companyId: number;
  @IsOptional() @IsInt() @Min(1) personId?: number | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => InvoiceOrderDto)
  orders: InvoiceOrderDto[];
  @IsOptional() @IsString() @MaxLength(80) poNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
  @Matches(KEY) clientKey: string;
}

export class DepositDto {
  @IsInt() @Min(1) orderId: number;
  @IsIn(['percent', 'amount']) type: 'percent' | 'amount';
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MONEY_MAX) value: number;
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
  @Matches(KEY) clientKey: string;
}

export class CreditLineDto {
  @IsInt() @Min(1) lineId: number;
  // Pieces that come back, or an amount with tax for a lower price. Neither: the line.
  @IsOptional() @IsInt() @Min(1) quantity?: number;
  @ValidateIf((o: CreditLineDto) => o.amount !== undefined)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MONEY_MAX)
  amount?: number;
}

export class CreditDto {
  // Left out: the whole invoice.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ArrayUnique((l: CreditLineDto) => l.lineId)
  @ValidateNested({ each: true })
  @Type(() => CreditLineDto)
  lines?: CreditLineDto[];
  @IsString() @IsNotEmpty() @MaxLength(1000) reason: string;
  // A mistake: the pieces go on a new invoice. Otherwise they came back.
  @IsBoolean() billAgain: boolean;
  @Matches(KEY) clientKey: string;
}

// ------------------------------------------------------------------ money

export class PaymentPartDto {
  @IsInt() @Min(1) invoiceId: number;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MONEY_MAX) amount: number;
}

export class CompanyPaymentDto {
  @IsIn(['in', 'out']) direction: 'in' | 'out';
  @Matches(DAY) paidOn: string;
  @IsIn(['bank', 'cash', 'card', 'cheque', 'other']) method: string;
  @IsOptional() @IsString() @MaxLength(191) reference?: string | null;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MONEY_MAX) amount: number;
  @IsIn(SUPPORTED_CURRENCIES) currency: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
  @IsOptional() @IsInt() @Min(1) outletId?: number | null;
  // Left out: the oldest invoices first.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique((p: PaymentPartDto) => p.invoiceId)
  @ValidateNested({ each: true })
  @Type(() => PaymentPartDto)
  parts?: PaymentPartDto[];
  @Matches(KEY) clientKey: string;
}

export class UseCreditDto {
  @IsIn(SUPPORTED_CURRENCIES) currency: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique((p: PaymentPartDto) => p.invoiceId)
  @ValidateNested({ each: true })
  @Type(() => PaymentPartDto)
  parts?: PaymentPartDto[];
}

export class ReasonTextDto {
  @IsString() @IsNotEmpty() @MaxLength(255) reason: string;
}

export class StatementDto {
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
}

// -------------------------------------------------------- repeating orders

export class StandingOrderDto {
  @IsInt() @Min(1) companyId: number;
  @IsOptional() @IsInt() @Min(1) personId?: number | null;
  @IsInt() @Min(1) outletId: number;
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsIn(['week', 'month']) every: 'week' | 'month';
  @IsInt() @Min(1) @Max(12) everyCount: number;
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays: number[];
  @Matches(DAY) startsOn: string;
  @IsOptional() @Matches(DAY) endsOn?: string | null;
  @IsInt() @Min(0) @Max(30) leadDays: number;
  @IsOptional() @IsInt() @Min(1) salespersonUserId?: number | null;
  @ValidateNested() @Type(() => QuoteContentDto) content: QuoteContentDto;
}

export class PauseDto {
  @IsBoolean() paused: boolean;
}

export class StandingQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) companyId?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) outletId?: number;
}

export class ConfirmRunDto extends AllowDto {
  // Only this once: what was agreed for the series stays.
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => QuoteContentDto)
  content?: QuoteContentDto;
}

// ------------------------------------------------------------- salespeople

export class SalespersonDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionPercent?: number | null;
}

export class SalesTargetDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month: string;
  // NULL takes the target away.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MONEY_MAX)
  amount?: number | null;
}

export class SalesReportDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month: string;
}

export class PayInvoicesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  invoiceIds: number[];
}

export class SeenDto {
  @IsInt() @Min(1) version: number;
}

export class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) companyId?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class SearchDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class SendStatementDto extends SendMailDto {
  @Matches(DAY) from: string;
  @Matches(DAY) to: string;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
}
