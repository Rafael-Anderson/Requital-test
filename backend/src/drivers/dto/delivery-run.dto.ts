import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsBoolean,
  IsArray,
  IsIn,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const PROOF_REQUIREMENTS = [
  'photo_or_otp',
  'photo',
  'otp',
  'none',
] as const;
export type ProofRequirement = (typeof PROOF_REQUIREMENTS)[number];

export const RUN_STATUSES = [
  'draft',
  'dispatched',
  'in_progress',
  'completed',
  'cancelled',
] as const;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// At most this many stops on one run: a bound so a request cannot ask the
// service to validate thousands of orders in one go.
export const MAX_STOPS_PER_RUN = 50;

export class CreateDeliveryRunDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  driverId: number;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'runDate must be YYYY-MM-DD' })
  runDate?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsIn(PROOF_REQUIREMENTS)
  proofRequirement?: ProofRequirement;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_STOPS_PER_RUN)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  orderIds?: number[];
}

export class UpdateDeliveryRunDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  driverId?: number;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'runDate must be YYYY-MM-DD' })
  runDate?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsIn(PROOF_REQUIREMENTS)
  proofRequirement?: ProofRequirement;
}

export class AddStopsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_STOPS_PER_RUN)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  orderIds: number[];
}

export class ReorderStopsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_STOPS_PER_RUN)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  stopIds: number[];
}

export class ListDeliveryRunsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  driverId?: number;

  @IsOptional()
  @IsIn(RUN_STATUSES)
  status?: (typeof RUN_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ReadyOrdersQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;
}

export class SendLinkDto {
  @IsIn(['whatsapp'])
  channel: 'whatsapp';
}

export class CashReconciliationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  driverId?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SetDeliveryPhotoVisibilityDto {
  // true = the buyer no longer sees this order's delivery photo.
  @IsBoolean()
  hidden!: boolean;
}

export class CashReceivedDto {
  @IsInt()
  @Min(1)
  driverId!: number;

  // Only the cash of this branch's deliveries. Left out: every branch.
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;

  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  // The amount staff saw on screen. A delivery closed since then changes it, and
  // the request is refused rather than settling cash nobody counted.
  @Matches(/^\d{1,12}(\.\d{1,3})?$/)
  expected!: string;

  @Matches(/^\d{1,12}(\.\d{1,3})?$/)
  received!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(255)
  note?: string;
}
