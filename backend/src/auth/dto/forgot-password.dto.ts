import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class ForgotPasswordDto {
  // An email or a phone number.
  @ValidateIf((dto: ForgotPasswordDto) => dto.email === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  identifier?: string;

  // The older name of the same field; still accepted.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  email?: string;
}
