import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination';
import { TRANSLATED_TYPES, type TranslatedType } from '../translation-fields';
import { GROUP_KEYS, type GroupKey } from '../translation-groups';

export class ListTranslationsQueryDto extends PaginationQueryDto {
  @IsIn(GROUP_KEYS)
  group: GroupKey;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  missing?: boolean;
}

export class EntityTranslationsQueryDto {
  @IsIn(TRANSLATED_TYPES)
  type: TranslatedType;

  @Type(() => Number)
  @IsInt()
  @IsPositive()
  id: number;
}

export class TranslationInput {
  @IsString()
  @MaxLength(100)
  key: string;

  // Empty takes the Arabic away: the shopper then reads the English.
  @IsString()
  @MaxLength(20_000)
  ar: string;
}

export class SaveTranslationsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TranslationInput)
  items: TranslationInput[];
}
