import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class ShopNamesQueryDto {
  // "4,7,11": at most 100 shops.
  @IsOptional()
  @Matches(/^\d{1,10}(,\d{1,10}){0,99}$/)
  ids?: string;

  // Part of a name or web address: the first 10 shops.
  @IsOptional()
  @IsString()
  @MaxLength(191)
  q?: string;
}
