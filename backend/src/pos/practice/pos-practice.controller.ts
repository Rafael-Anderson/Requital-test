import { Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import type { TenantContext } from '../../common/tenant-context';
import {
  PosPracticeService,
  PRACTICE_KINDS,
  type PracticeKind,
} from './pos-practice.service';

export class PracticeDto {
  @IsIn(PRACTICE_KINDS)
  kind: PracticeKind;

  // Whose stock and tables are copied. Not needed for somebody tied to one branch.
  @IsOptional()
  @IsInt()
  outletId?: number;
}

// Setting practice mode up and clearing it. These work on the real shop, so PracticeGuard
// is not here.
@Roles('admin', 'manager', 'branch')
@Controller('pos/practice')
export class PosPracticeController {
  constructor(private readonly practice: PosPracticeService) {}

  @Roles(
    'admin',
    'manager',
    'branch',
    'order_manager',
    'cashier',
    'waiter',
    'kitchen',
  )
  @Get()
  state(@CurrentUser() ctx: TenantContext) {
    return this.practice.state(ctx);
  }

  @HttpCode(200)
  @Post()
  start(@CurrentUser() ctx: TenantContext, @Body() dto: PracticeDto) {
    return this.practice.start(ctx, dto.kind, dto.outletId);
  }

  @Delete()
  clear(@CurrentUser() ctx: TenantContext) {
    return this.practice.clear(ctx);
  }
}
