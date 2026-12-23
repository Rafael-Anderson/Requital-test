import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';

export class HomeQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;
}
