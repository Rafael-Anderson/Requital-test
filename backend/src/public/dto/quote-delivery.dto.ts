import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../fulfilment-limits/dto/is-calendar-day';
import { MAX_LINE_QUANTITY, MAX_ORDER_LINES } from '../../common/order-limits';

class QuoteItemInput {
  @IsInt()
  @IsPositive()
  productId: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number;

  @IsInt()
  @IsPositive()
  @Max(MAX_LINE_QUANTITY)
  quantity: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  giftCardAmount?: number;
}

// The pricing-relevant subset of CreatePublicOrderDto. No customer fields at
// all: a quote needs no name, phone, email or street address.
export class QuoteDeliveryDto {
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsIn(['delivery', 'pickup'])
  orderType: 'delivery' | 'pickup';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  area?: string;

  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @IsLongitude()
  longitude?: number;

  // See CreatePublicOrderDto.addressManual. A quote never geocodes (it is asked
  // on every debounced change); it only stops demanding a pin.
  @IsOptional()
  @IsBoolean()
  addressManual?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  discountCode?: string;

  // The chosen date: some dates have their own delivery fee and minimum.
  @IsOptional()
  @IsCalendarDay()
  deliveryDate?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ORDER_LINES)
  @ValidateNested({ each: true })
  @Type(() => QuoteItemInput)
  items: QuoteItemInput[];
}
