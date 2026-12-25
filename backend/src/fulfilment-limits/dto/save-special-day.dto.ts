import { Type } from 'class-transformer';
import {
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
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from './is-calendar-day';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class SpecialDayValuesDto {
  // null = as usual, true = closed, false = open although the whole shop is closed.
  @IsOptional()
  @IsBoolean()
  closed?: boolean | null;

  @IsOptional()
  @Matches(TIME, { message: 'openTime must be HH:MM' })
  openTime?: string | null;

  @IsOptional()
  @Matches(TIME, { message: 'closeTime must be HH:MM' })
  closeTime?: string | null;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(1440)
  slotMinutes?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  maxPerSlot?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  maxPerDay?: number | null;

  // Shop wall clock, "YYYY-MM-DDTHH:MM".
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'orderBy must be a date and time',
  })
  orderBy?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1000000)
  minOrderAmount?: number | null;

  @IsOptional()
  @IsIn(['fixed', 'extra'])
  feeMode?: 'fixed' | 'extra' | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100000)
  feeAmount?: number | null;
}

export class SaveSpecialDayDto {
  @IsOptional()
  @IsInt()
  @IsPositive()
  outletId?: number | null;

  @IsCalendarDay()
  day: string;

  // For a holiday of several days.
  @IsOptional()
  @IsCalendarDay()
  lastDay?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string | null;

  @ValidateNested()
  @Type(() => SpecialDayValuesDto)
  delivery: SpecialDayValuesDto = new SpecialDayValuesDto();

  @ValidateNested()
  @Type(() => SpecialDayValuesDto)
  pickup: SpecialDayValuesDto = new SpecialDayValuesDto();
}
