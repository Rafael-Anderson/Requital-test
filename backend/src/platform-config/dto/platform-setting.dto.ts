import { IsString, MaxLength } from 'class-validator';

export class SetPlatformSettingDto {
  // Shape rules live in the registry (per key, with a friendly message).
  @IsString()
  @MaxLength(8192)
  value!: string;

  // A fresh two-factor code (TOTP or recovery code) for the acting admin.
  @IsString()
  @MaxLength(64)
  code!: string;
}

export class ClearPlatformSettingDto {
  @IsString()
  @MaxLength(64)
  code!: string;
}
