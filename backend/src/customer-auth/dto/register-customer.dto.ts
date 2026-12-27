import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterCustomerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name: string;

  // Same shape as the storefront checkout's phone field (see
  // CreatePublicOrderDto.customerPhone) — registration and guest checkout
  // accept the same phone format.
  @Matches(/^\+?[0-9][0-9\s-]{5,19}$/, {
    message:
      'phone must contain only digits, spaces, hyphens, and an optional leading +',
  })
  phone: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  // Proof from POST .../auth/phone-otp/verify. Read only for a shop with
  // phone_otp_register on; ignored otherwise.
  @IsOptional()
  @IsString()
  @MaxLength(64)
  phoneProof?: string;

  // "This number has an account, but it is not mine": opens a separate account.
  @IsOptional()
  @IsBoolean()
  separateAccount?: boolean;

  @IsString()
  @MinLength(8)
  @MaxLength(72) // bcrypt silently truncates beyond 72 bytes
  password: string;
}
