import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ClaimByCodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  trackingCode: string;
}

export class ClaimByEmailDto {
  @IsEmail()
  @MaxLength(191)
  email: string;
}

export class ConfirmClaimDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  token: string;
}
