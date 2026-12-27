import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { GiveMoneyBackDto } from './dto/give-money-back.dto';
import { MoneyBackService } from './money-back.service';

@Controller('orders/:orderId/money-back')
export class MoneyBackController {
  constructor(private readonly moneyBack: MoneyBackService) {}

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get()
  forOrder(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.moneyBack.forOrder(ctx, orderId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Post()
  give(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: GiveMoneyBackDto,
  ) {
    return this.moneyBack.give(ctx, orderId, dto);
  }
}
