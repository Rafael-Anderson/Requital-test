import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SaveNoonKeyDto {
  // The downloaded .json key file, as text. Never echoed back or logged.
  @IsString()
  @MaxLength(20_000)
  keyFile!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  projectCode?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  countries?: string[];
}

export class NoonSettingsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  countries?: string[];

  @IsOptional()
  @IsObject()
  priceMarkup?: Record<string, number>;

  @IsOptional()
  @IsInt()
  @Min(0)
  stockBuffer?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class MapNoonWarehouseDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number | null;
}

export class NoonListingItemDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  variantId!: number | null;

  @IsString()
  @MaxLength(64)
  partnerSku!: string;

  @IsOptional()
  @IsString()
  @MaxLength(14)
  barcode?: string | null;
}

export class SaveNoonListingDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  categoryCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(191)
  brand?: string | null;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, string>;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => NoonListingItemDto)
  items!: NoonListingItemDto[];
}

export class NoonBulkSendDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  productIds!: number[];
}

export class NoonShipmentDto {
  @IsIn(['noon', 'own'])
  courier!: 'noon' | 'own';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  courierName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  awbNr?: string;
}

export class NoonInvoiceDto {
  // Base64 of the PDF; at most 5 MiB decoded (checked in the service).
  @IsString()
  @MaxLength(7_200_000)
  pdfBase64!: string;

  @IsString()
  @MaxLength(64)
  invoiceNr!: string;

  @IsString()
  @MaxLength(10)
  issuedAt!: string;
}

export class NoonSyncDto {
  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @IsOptional()
  @IsNumber()
  unused?: number;
}
