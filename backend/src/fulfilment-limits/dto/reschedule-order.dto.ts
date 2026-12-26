import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsCalendarDay } from './is-calendar-day';

export class RescheduleOrderDto {
  @IsCalendarDay()
  deliveryDate: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  deliveryTimeSlot: string;

  // Staff saw the warning and takes it anyway.
  @IsOptional()
  @IsBoolean()
  allowOverLimit?: boolean;

  // Email the new date and time to the customer who placed the order.
  @IsOptional()
  @IsBoolean()
  tellCustomer?: boolean;
}
