import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

// Every number: left out or null = not set here, 0 = no limit.
export class LimitValuesDto {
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

  // At most 60 days.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  leadMinutes?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1000000)
  minOrderAmount?: number | null;
}

export class SaveLimitsDto {
  // Left out = the whole shop.
  @IsOptional()
  @IsInt()
  @IsPositive()
  outletId?: number | null;

  @ValidateNested()
  @Type(() => LimitValuesDto)
  delivery: LimitValuesDto = new LimitValuesDto();

  @ValidateNested()
  @Type(() => LimitValuesDto)
  pickup: LimitValuesDto = new LimitValuesDto();
}
