import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { SUPPORTED_CURRENCIES } from '../../shop/dto/update-shop.dto';

// ---- owner ----

export class BillingDetailsDto {
  @IsString() @MinLength(2) @MaxLength(191) legalName: string;
  @IsEmail() @MaxLength(191) email: string;
  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @IsEmail()
  @MaxLength(191)
  extraEmail?: string;
  @IsString() @Matches(/^[A-Z]{2}$/) countryCode: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(255) address?: string;
  // A UAE TRN is 15 digits. Other countries: letters, digits and dashes.
  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @Matches(/^[A-Za-z0-9-]{5,32}$/, {
    message: 'Enter the tax number without spaces.',
  })
  taxId?: string;
  // Needed only when two-factor is on and saved details change.
  @IsOptional() @IsString() @MaxLength(32) code?: string;
}

export class ChoosePlanDto {
  @IsInt() @IsPositive() planPriceId: number;
  @IsOptional() @IsBoolean() acknowledgeLeavingLegacy?: boolean;
}

export class PreviewChangeDto {
  @IsInt() @IsPositive() planPriceId: number;
}

export class ConfirmChangeDto {
  @IsInt() @IsPositive() planPriceId: number;
  // Both come back from the preview, so what is charged is what was shown.
  @IsOptional() @IsInt() @IsPositive() prorationDate?: number;
  @IsOptional() @IsNumber() @Min(0) expectedTotal?: number;
}

export class CancelPlanDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

// ---- platform admin ----

export class BillingSwitchDto {
  @IsBoolean() enabled: boolean;
}

export class BillingSettingsDto {
  @IsOptional() @IsInt() @IsPositive() trialPlanId?: number;
  @IsInt() @Min(1) @Max(90) trialDays: number;
  @IsInt() @Min(1) @Max(90) trialGraceDays: number;
  @IsInt() @Min(3) @Max(90) paymentGraceDays: number;
  @IsInt() @Min(7) @Max(180) cancelAfterDays: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(30) vatPercent: number;
}

export class CreatePlanDto {
  @IsString() @Length(2, 60) name: string;
}

export class UpdatePlanDto {
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsString() @MaxLength(255) description?: string;
  // null = no guide
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  orderGuide?: number | null;
  @IsOptional() @IsBoolean() onSale?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(99) sortOrder?: number;
}

export class PlanFeatureDto {
  @IsBoolean() included: boolean;
}

export class PlanPriceDto {
  @IsIn(SUPPORTED_CURRENCIES) currency: string;
  @IsIn(['month', 'year']) interval: string;
  @IsNumber({ maxDecimalPlaces: 3 }) amount: number;
}

export class ListBillingShopsDto {
  @IsOptional()
  @IsIn(['trial', 'paying', 'late', 'offline', 'cancelled', 'free', 'legacy'])
  state?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class GiveTrialDto {
  @IsInt() @Min(1) @Max(365) days: number;
  @IsString() @Length(3, 500) note: string;
}

export class GiveFreePlanDto {
  @IsInt() @IsPositive() planId: number;
  // Left out = free until Requital changes it.
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsString() @Length(3, 500) note: string;
}

export class RestoreLegacyDto {
  @IsString() @MaxLength(191) shopName: string;
  @IsString() @Length(3, 500) note: string;
}
