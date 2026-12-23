import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ALL_STAFF_ROLES, type UserRole } from '../../common/tenant-context';
import { ONE_OUTLET_ROLES } from '../staff-roles';

const ROLES = [...ALL_STAFF_ROLES];

// Where a person delivers. Used by the rider role and by "Can also deliver".
export class RiderFieldsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Type(() => Number)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  outletIds?: number[];

  // Empty regions and zones = every area.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Type(() => Number)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  regionIds?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @Type(() => Number)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  zoneIds?: number[];
}

// Which roles the caller may create is decided by StaffAccountsService (a Store
// manager cannot create admins or managers). Defaults to 'branch' when omitted,
// so every older caller of this endpoint keeps working unchanged.
export class CreateBranchUserDto extends RiderFieldsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name: string;

  // Required for every role except Rider and Cashier, who may have only a phone.
  @ValidateIf((dto: CreateBranchUserDto) => !!dto.email || !dto.phone)
  @IsEmail()
  @MaxLength(255)
  email?: string;

  // Normalised to E.164 in the shop's own country by the service.
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  // Omitted (the default from the admin UI) means the person sets their own
  // password from an invite link. Still accepted directly for callers (existing
  // tests, scripted setup) that want an immediately-usable account.
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password?: string;

  @IsOptional()
  @IsIn(ROLES)
  role?: UserRole;

  // The one-outlet roles need it; ignored for every other role.
  @ValidateIf((dto: CreateBranchUserDto) =>
    ONE_OUTLET_ROLES.has(dto.role ?? 'branch'),
  )
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  outletId?: number;

  // 'link' returns a single-use link to copy or send by WhatsApp.
  @IsOptional()
  @IsIn(['email', 'link'])
  delivery?: 'email' | 'link';

  @IsOptional()
  @IsBoolean()
  canDeliver?: boolean;

  // An existing driver (no account yet) this person is: keeps their history.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  driverId?: number;
}
