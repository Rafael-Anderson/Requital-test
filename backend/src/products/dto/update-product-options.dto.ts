import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { MAX_PRODUCT_OPTIONS } from '../variant-generator';

class ProductOptionInput {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  // Free text values, e.g. ["Small", "Medium", "Large"] — order in the
  // array is the display/reorder order (see ProductsService.updateOptions).
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  values: string[];

  // The colour of each value, in the same order; "" = none. Left out = keep the
  // saved colours.
  @IsOptional()
  @IsArray()
  @Matches(/^(#[0-9a-fA-F]{6})?$/, { each: true })
  colors?: string[];
}

// Full replace, same convention as collectionIds/tags on UpdateProductDto — an
// empty array removes all options and reverts the product to a single
// implicit variant (deletes every productoption/productvariant row for it).
export class UpdateProductOptionsDto {
  @IsArray()
  @ArrayMaxSize(MAX_PRODUCT_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => ProductOptionInput)
  options: ProductOptionInput[];
}
