import { Body, Controller, Delete, Get, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { PushSubscriptionDto } from './push-subscription.dto';
import { PushService } from './push.service';

// New-order notifications for whoever works on orders, on their own phone. Off
// until the person turns them on. Riders have their own (rider/push).
@Controller('push')
@Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
export class PushController {
  constructor(private readonly push: PushService) {}

  // null = the platform has no key, so nobody is offered notifications.
  @Get()
  key() {
    return { key: this.push.publicKey() };
  }

  @Put()
  on(@CurrentUser() ctx: TenantContext, @Body() dto: PushSubscriptionDto) {
    return this.push.subscribe(ctx, dto);
  }

  @Delete()
  off(@CurrentUser() ctx: TenantContext) {
    return this.push.unsubscribe(ctx);
  }

  @Post('test')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async test(@CurrentUser() ctx: TenantContext) {
    const sent = await this.push.send(
      ctx.shopId,
      [ctx.userId],
      {
        topic: 'test',
        title: 'Notifications work',
        body: 'New orders will show here like this',
        url: '/orders',
        tag: 'test',
        ttlSeconds: 60,
      },
      ctx.sessionId ?? '',
    );
    return { sent: sent > 0 };
  }
}
