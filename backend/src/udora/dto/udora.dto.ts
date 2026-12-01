import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { SanitizeCredential } from '../../common/credential-sanitize';

export class ConnectUdoraDto {
  // The API token from the Udora seller account (Profile > API integration).
  @SanitizeCredential()
  @IsString()
  @MaxLength(4096)
  apiToken!: string;

  // Optional webhook signing secret (Udora signs deliveries only when one was
  // provided to Udora). Omit or leave empty when none was set.
  @IsOptional()
  @SanitizeCredential()
  @IsString()
  @MaxLength(500)
  webhookSecret?: string;

  // Which outlet Udora orders go to (default: the shop's first outlet).
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;
}

export class PickUdoraShopDto {
  @IsInt()
  @Min(1)
  udoraShopId!: number;
}

export class UdoraSettingsDto {
  @IsBoolean()
  writeBackEnabled!: boolean;
}

export class UdoraPhotoDto {
  @IsIn(['before', 'after'])
  type!: 'before' | 'after';

  // Multipart sends strings: "true" means reuse the driver's proof photo.
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  useDriverProof?: boolean;
}
