import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ALL_STAFF_ROLES, type UserRole } from '../../common/tenant-context';
import { RiderFieldsDto } from './create-branch-user.dto';

const ROLES = [...ALL_STAFF_ROLES];

export class UpdateStaffUserDto extends RiderFieldsDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name?: string;

  // Only while the invite is still open, or to add one to a phone-only account:
  // changing a used email would hand the account to another inbox.
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  // null clears it.
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(32)
  phone?: string | null;

  @IsOptional()
  @IsIn(ROLES)
  role?: UserRole;

  // Required when the resulting role works at one outlet; see
  // StaffAccountsService.update.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId?: number;

  @IsOptional()
  @IsBoolean()
  canDeliver?: boolean;
}

export class DeliveryDto {
  @IsIn(['email', 'link'])
  delivery: 'email' | 'link';
}

export class TransferOwnershipDto {
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  userId: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  currentPassword: string;
}
