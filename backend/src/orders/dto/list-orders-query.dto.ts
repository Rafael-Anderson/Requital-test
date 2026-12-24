import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ORDER_STATUSES } from '../constants';
import type { OrderStatus } from '../constants';
import { ORDER_SOURCE_KEYS, type OrderSource } from '../order-sources';

export const ORDER_LIST_SORTS = ['newest', 'source'] as const;
export type OrderListSort = (typeof ORDER_LIST_SORTS)[number];

export class ListOrdersQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;

  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OrderStatus;

  // Comma-separated list, e.g. ?statuses=delivered,cancelled — an IN filter,
  // distinct from `status` above (single value). Not applied unless present:
  // the Order History table defaults to showing every status, this exists so
  // a status filter can be added as a UI control later without another
  // backend change.
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @IsArray()
  @IsIn(ORDER_STATUSES, { each: true })
  statuses?: OrderStatus[];

  // Matches against customer name, customer phone, or order id (when the
  // term is numeric) — case-insensitivity comes from MySQL's default
  // collation, not an explicit Prisma mode (unsupported on this provider).
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  // The phone's Done tab: orders delivered at or after this instant (the reader's own
  // midnight), whenever they were placed.
  @IsOptional()
  @IsDateString()
  deliveredSince?: string;

  // Leaves out marketplace orders whose time to accept has passed (the badge).
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true')
  acceptable?: boolean;

  // Admin-only filter (branch users are always forced to their own outlet
  // server-side regardless of this value — see resolveOutletFilter). Absent
  // for an admin means "all branches".
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  // Comma-separated order sources (orders/order-sources.ts), an IN filter on the
  // EFFECTIVE source (stored, or derived for older rows). Absent = every source.
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @IsIn(ORDER_SOURCE_KEYS, { each: true })
  sources?: OrderSource[];

  // Comma-separated Udora shop ids: only Udora orders from those linked Udora
  // shops (the Source filter's Udora sub-options). Absent = no Udora-shop filter.
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .filter(Boolean)
          .map((x) => Number(x))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  udoraShops?: number[];

  // 'newest' (default, the long-standing order) or 'source' (registry order,
  // then newest first, then id).
  @IsOptional()
  @IsIn(ORDER_LIST_SORTS)
  sort?: OrderListSort;
}
