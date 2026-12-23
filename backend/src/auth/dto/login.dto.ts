import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class LoginDto {
  // An email or a phone number.
  @ValidateIf((dto: LoginDto) => dto.email === undefined)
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

  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password: string;

  // Answers a `chooseShop` response: one phone, accounts at several shops.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  shopId?: number;
}
