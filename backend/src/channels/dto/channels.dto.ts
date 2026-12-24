import { Type } from 'class-transformer';
import { SanitizeCredential } from '../../common/credential-sanitize';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const ID = { min: 1, max: 191 };
// A marketplace id ends up in a routing key and in outbound URL paths: letters,
// digits and . _ : - only, starting with a letter or digit (so '.' and '..' are
// refused).
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const ID_MESSAGE =
  'must start with a letter or digit and contain only letters, digits and . _ : -';

export class CreateChannelConnectionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId: number;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  provider: string;

  @IsOptional()
  @SanitizeCredential()
  @IsString()
  @MinLength(ID.min)
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalLocationId?: string;

  @IsOptional()
  @SanitizeCredential()
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalBrandId?: string;

  @IsOptional()
  @SanitizeCredential()
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalSiteId?: string;

  // Deliveroo: 'retail' = Retail Platform Suite (Picking + Catalogue). Omitted =
  // the original Partner Platform Order API flow.
  @IsOptional()
  @IsIn(['retail'])
  apiSuite?: 'retail';

  // WRITE-ONLY. Flat string map; encrypted at rest, never returned.
  @IsOptional()
  @SanitizeCredential()
  @IsObject()
  credentials?: Record<string, string>;

  // WRITE-ONLY.
  @IsOptional()
  @SanitizeCredential()
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  webhookSecret?: string;
}

// provider and outletId are immutable after create. null clears a field.
export class UpdateChannelConnectionDto {
  @IsOptional()
  @SanitizeCredential()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MinLength(ID.min)
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalLocationId?: string | null;

  @IsOptional()
  @SanitizeCredential()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalBrandId?: string | null;

  @IsOptional()
  @SanitizeCredential()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalSiteId?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsIn(['retail'])
  apiSuite?: 'retail' | null;

  @IsOptional()
  @SanitizeCredential()
  @ValidateIf((_o, v) => v !== null)
  @IsObject()
  credentials?: Record<string, string> | null;

  @IsOptional()
  @SanitizeCredential()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  webhookSecret?: string | null;

  // Opt-in, OFF by default: lets the sweep confirm accepted scheduled orders
  // itself. Confirming commits the merchant to prepare the order.
  @IsOptional()
  @IsBoolean()
  autoConfirmScheduled?: boolean;
}

export class SetChannelEnabledDto {
  @IsBoolean()
  enabled: boolean;
}

export class CreateChannelMappingDto {
  @IsString()
  @MinLength(ID.min)
  @MaxLength(ID.max)
  externalItemId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  provider: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  variantId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalName?: string;
}

export class ResolveUnmappedItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  variantId?: number;
}

export class ClearLateChannelOrdersDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;
}

export class ListChannelOrdersQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;

  @IsOptional()
  @IsIn([
    'needs_mapping',
    'pending_acceptance',
    'accepted',
    'rejected',
    'cancelled_upstream',
    'cleared_late',
  ])
  state?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class RejectChannelOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

// What platform staff confirmed with the marketplace. All three are required
// keys (brand/site may be an explicit null) so staff state the whole tuple.
export class VerifyChannelLocationDto {
  @IsString()
  @MinLength(ID.min)
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalLocationId: string;

  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalBrandId: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(ID.max)
  @Matches(ID_PATTERN, { message: ID_MESSAGE })
  externalSiteId: string | null;
}

export class AvailabilityItemDto {
  @IsString()
  @MinLength(ID.min)
  @MaxLength(ID.max)
  externalItemId: string;

  @IsBoolean()
  available: boolean;
}

export class SetChannelAvailabilityDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AvailabilityItemDto)
  items: AvailabilityItemDto[];
}

export class SetChannelPrepTimeDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  minutes: number;
}
