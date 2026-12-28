import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../fulfilment-limits/dto/is-calendar-day';
import { KEY_SHAPE, PickDto } from './pos.dto';

const PHONE = /^\+?[0-9][0-9\s-]{5,19}$/;
const PHONE_SAID = { message: 'Enter a phone number with digits only' };

export class TokenQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  token?: string;
}

export class GuestOrdersQueryDto extends TokenQueryDto {
  // The keys this phone made, with commas between them.
  @IsOptional()
  @Matches(/^[A-Za-z0-9_,-]{0,1400}$/)
  keys?: string;
}

export class GuestItemDto {
  @IsInt()
  @IsPositive()
  productId: number;

  @IsOptional()
  @IsInt()
  @IsPositive()
  variantId?: number;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => PickDto)
  picks?: PickDto[];

  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;
}

export class GuestOrderDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => GuestItemDto)
  items: GuestItemDto[];

  // What the phone showed. Another amount here means a price changed meanwhile.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedTotal: number;
}

export class KioskOrderDto extends GuestOrderDto {
  @IsBoolean()
  takeAway: boolean;

  // The number on the stand they took to their table.
  @IsOptional()
  @Matches(/^[0-9]{1,3}$/)
  place?: string;
}

export class GuestCallDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsIn(['bill', 'help'])
  kind: 'bill' | 'help';
}

export class RefuseDto {
  @IsOptional()
  @IsString()
  @MaxLength(140)
  reason?: string;
}

export class CodesDto {
  @IsInt()
  @IsPositive()
  outletId: number;
}

export class GuestMenuDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  collectionIds: number[];
}

export class TimesQueryDto {
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsCalendarDay()
  day: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  guests: number;
}

export class BookTableDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsInt()
  @IsPositive()
  outletId: number;

  @IsDateString({ strict: true })
  startsAt: string;

  @IsInt()
  @Min(1)
  @Max(50)
  guests: number;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @Matches(PHONE, PHONE_SAID)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class BookingsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId?: number;

  @IsOptional()
  @IsCalendarDay()
  day?: string;
}

// Taken by staff, on the phone or at the door.
export class StaffBookingDto {
  @Matches(KEY_SHAPE)
  key: string;

  @IsInt()
  @IsPositive()
  outletId: number;

  @IsCalendarDay()
  day: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  time: string;

  @IsInt()
  @Min(1)
  @Max(500)
  guests: number;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsOptional()
  @Matches(PHONE, PHONE_SAID)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;

  @IsOptional()
  @IsInt()
  @IsPositive()
  tableId?: number;
}

export class BookingStatusDto {
  @IsIn(['confirmed', 'refused', 'cancelled', 'no_show'])
  status: 'confirmed' | 'refused' | 'cancelled' | 'no_show';
}

export class BookingTableDto {
  @IsInt()
  @IsPositive()
  tableId: number;
}

export class SeatBookingDto extends BookingTableDto {
  // The key of the bill that is opened.
  @Matches(KEY_SHAPE)
  key: string;
}

export class BookingDayDto {
  @IsInt()
  @IsPositive()
  outletId: number;

  @IsCalendarDay()
  day: string;

  @IsBoolean()
  closed: boolean;
}
