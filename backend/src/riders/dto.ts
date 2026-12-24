import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  IF_NOBODY,
  PROOFS,
  SEND_MODES,
  type RiderSettings,
  type SendMode,
} from './rider-settings';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class OutletQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  outletId?: number;
}

// On a branch, null = back to the shop's choice.
export class UpdateRiderSettingsDto {
  @IsOptional()
  @IsIn(SEND_MODES)
  defaultMode?: SendMode | null;

  @IsOptional()
  @IsBoolean()
  acceptEnabled?: boolean | null;

  @IsOptional()
  @IsBoolean()
  sendAutomatically?: boolean | null;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(600)
  acceptSeconds?: number | null;

  @IsOptional()
  @IsIn(IF_NOBODY)
  ifNobody?: RiderSettings['ifNobody'] | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxRounds?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  maxActiveOrders?: number | null;

  @IsOptional()
  @IsBoolean()
  declineReasonRequired?: boolean | null;

  @IsOptional()
  @IsBoolean()
  canHandBack?: boolean | null;

  @IsOptional()
  @IsIn(PROOFS)
  proof?: RiderSettings['proof'] | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  scheduledLeadMinutes?: number | null;
}

export class SendOrderDto {
  @IsInt()
  @Min(1)
  orderId!: number;

  @IsIn(SEND_MODES)
  mode!: SendMode;

  // Only for 'direct'.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsInt({ each: true })
  driverIds?: number[];

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(600)
  acceptSeconds?: number;

  // Take the order back from whoever has it (or was offered it) first.
  @IsOptional()
  @IsBoolean()
  replace?: boolean;

  // Give it to a chosen rider who already has the shop's maximum.
  @IsOptional()
  @IsBoolean()
  overLimit?: boolean;
}

export class RiderReasonDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  reason?: string;
}

export class RiderOnlineDto {
  @IsBoolean()
  online!: boolean;
}

export class RiderHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
}

// What the browser hands back when a rider allows notifications.
export { PushSubscriptionDto } from '../push/push-subscription.dto';

// What a rider's phone reports while a delivery is under way.
export class RiderLocationDto {
  @IsLatitude()
  lat!: number;

  @IsLongitude()
  lng!: number;

  // Metres.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  accuracy?: number;

  // How old it is. A phone's own clock may be wrong.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3600)
  agoSeconds?: number;
}
