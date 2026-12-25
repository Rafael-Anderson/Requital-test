import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsCalendarDay } from './is-calendar-day';

export class OverviewQueryDto {
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsOptional()
  @IsCalendarDay()
  from?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(42)
  days?: number;
}

export class CheckLimitsQueryDto {
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsOptional()
  @IsIn(['delivery', 'pickup'])
  orderType?: string;

  @IsOptional()
  @IsCalendarDay()
  day?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  slot?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  exceptOrderId?: number;
}

export class RemoveDayQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId?: number;
}

// The shopper's calendar.
export class AvailabilityQueryDto {
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsIn(['delivery', 'pickup'])
  orderType: 'delivery' | 'pickup';

  @IsOptional()
  @IsCalendarDay()
  from?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(92)
  days?: number;

  // "12,40": what is in the cart, some products need longer notice.
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value
      ? value.split(',').map(Number)
      : undefined,
  )
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  productIds?: number[];
}
