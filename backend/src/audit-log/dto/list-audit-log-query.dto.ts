import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class ListAuditLogQueryDto {
  // One kind, or several separated by commas ("supplier,purchaseorder").
  @IsOptional()
  @IsString()
  @MaxLength(500)
  entityType?: string;

  // Whole days where the shop is, both included.
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date such as 2026-02-14' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date such as 2026-02-14' })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  actorUserId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  actorLabel?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  pageSize?: number;
}
