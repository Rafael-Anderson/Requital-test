import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  SetMetadata,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RIDER_ROUTE_KEY, Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { ALERT_TOPICS, type AlertTopic } from './alert-topics';
import { AlertsService } from './alerts.service';

export class AlertDeviceDto {
  @IsIn(['android', 'ios'])
  platform!: 'android' | 'ios';

  // Google's installation id, or Apple's device token.
  @Matches(/^[A-Za-z0-9_:-]{10,400}$/)
  address!: string;

  @IsOptional()
  @IsBoolean()
  test?: boolean;
}

export class AlertChoicesDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? [...new Set<unknown>(value)] : value,
  )
  @IsArray()
  @ArrayMaxSize(ALERT_TOPICS.length)
  @IsIn(ALERT_TOPICS, { each: true })
  off?: AlertTopic[];

  // From now. 0 = not muted any more.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(7 * 24 * 60)
  muteMinutes?: number;
}

// A person's own alerts in the phone app and what they want to hear, on every
// device. Everything here is the caller's own; a viewer has nothing to be told.
@Controller('alerts')
@SetMetadata(RIDER_ROUTE_KEY, true)
@Roles('admin', 'manager', 'branch', 'order_manager', 'cashier', 'rider')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  get(@CurrentUser() ctx: TenantContext) {
    return this.alerts.get(ctx);
  }

  @Put()
  choose(@CurrentUser() ctx: TenantContext, @Body() dto: AlertChoicesDto) {
    return this.alerts.choose(ctx, dto);
  }

  @Put('device')
  on(@CurrentUser() ctx: TenantContext, @Body() dto: AlertDeviceDto) {
    return this.alerts.deviceOn(ctx, dto);
  }

  @Delete('device')
  off(@CurrentUser() ctx: TenantContext) {
    return this.alerts.deviceOff(ctx);
  }

  @Post('test')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  test(@CurrentUser() ctx: TenantContext) {
    return this.alerts.test(ctx);
  }
}
