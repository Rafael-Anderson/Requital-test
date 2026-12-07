import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

// A per-shop monthly AI scan limit. null = back to the platform default.
export class SetScanAiLimitDto {
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(100000)
  limit!: number | null;
}

export class ScanAiUsageQueryDto {
  @IsOptional()
  @IsString()
  month?: string;
}
