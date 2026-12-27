import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { PlatformAdminGuard } from '../platform-auth/guards/platform-admin.guard';
import { ReadyToSellService } from './ready-to-sell.service';

// Platform admins only. Reads only.
@Public()
@UseGuards(PlatformAdminGuard)
@Controller('platform-admin/ready-to-sell')
export class ReadyToSellController {
  constructor(private readonly ready: ReadyToSellService) {}

  @Get()
  shops() {
    return this.ready.shops();
  }

  @Get(':shopId')
  shop(
    @Param('shopId', ParseIntPipe) shopId: number,
    @Query('again') again?: string,
  ) {
    return this.ready.shop(shopId, again === '1');
  }
}
