import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  SANDBOX_ACTIONS,
  type SandboxAction,
} from '../../channels/providers/deliveroo/deliveroo-picking.service';

export class RunDeliverooSandboxDto {
  @IsIn(SANDBOX_ACTIONS)
  action!: SandboxAction;

  @IsOptional()
  @IsInt()
  connectionId?: number;

  @IsOptional()
  @IsInt()
  orderId?: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/)
  itemId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{1,64}$/)
  barcode?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  minutes?: number;
}
