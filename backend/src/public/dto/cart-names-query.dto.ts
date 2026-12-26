import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional } from 'class-validator';

const idList = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value
    ? value.split(',').map(Number)
    : undefined;

// "12,40": what is in the shopper's cart.
export class CartNamesQueryDto {
  @IsOptional()
  @Transform(idList)
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  products?: number[];

  @IsOptional()
  @Transform(idList)
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  variants?: number[];
}
