import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { createImageUploadOptions } from '../../../common/image-upload.config';
import type { TenantContext } from '../../../common/tenant-context';
import { DeliverooPickingService } from './deliveroo-picking.service';
import { DeliverooRetailService } from './deliveroo-retail.service';

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/;

class ItemAmendmentDto {
  @IsString()
  @MaxLength(191)
  @Matches(ID)
  itemId!: string;

  @IsInt()
  @Min(0)
  @Max(999)
  finalQuantity!: number;
}

class UpdateDeliverooItemsDto {
  @ValidateNested({ each: true })
  @Type(() => ItemAmendmentDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  amendments!: ItemAmendmentDto[];
}

class SubstituteDto {
  @IsString()
  @MaxLength(191)
  @Matches(ID)
  substitutionId!: string;

  // How many of the replacement; left out = as many as were ordered.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999)
  quantity?: number;
}

class SubstitutionsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  needle?: string;
}

class PickedDto {
  @IsBoolean()
  picked!: boolean;
}

class MoreTimeDto {
  @IsInt()
  @Min(1)
  @Max(10)
  minutes!: number;
}

class SiteBrandQueryDto {
  @IsString()
  @MaxLength(191)
  @Matches(ID)
  siteId!: string;
}

// Integrations > Deliveroo and the Deliveroo panel on a Deliveroo order.
@Controller('deliveroo')
export class DeliverooRetailController {
  constructor(
    private readonly retail: DeliverooRetailService,
    private readonly pick: DeliverooPickingService,
  ) {}

  @Roles('admin')
  @Get('overview')
  overview(@CurrentUser() ctx: TenantContext) {
    return this.retail.overview(ctx);
  }

  // Deliveroo's Get Site Brand ID for the brand id field of Add location.
  // Admin only, 10 per minute per client (each one is a Deliveroo API call).
  @Roles('admin')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Get('site-brand')
  siteBrand(@CurrentUser() ctx: TenantContext, @Query() q: SiteBrandQueryDto) {
    return this.retail.siteBrand(ctx, q.siteId);
  }

  // The cover image customers see on Deliveroo; DELETE goes back to the one made
  // from the shop's branding.
  @Roles('admin')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('cover-image')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  uploadCover(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Choose an image');
    return this.retail.uploadCover(ctx, file);
  }

  @Roles('admin')
  @Delete('cover-image')
  resetCover(@CurrentUser() ctx: TenantContext) {
    return this.retail.resetCover(ctx);
  }

  @Roles('admin')
  @Post('connections/:id/sync')
  sync(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.retail.requestSync(ctx, id);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('orders/:orderId')
  order(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.retail.orderPanel(ctx, orderId);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Post('orders/:orderId/items')
  updateItems(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UpdateDeliverooItemsDto,
  ) {
    return this.retail.updateItems(ctx, orderId, dto.amendments);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('orders/:orderId/items/:itemId/picked')
  picked(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('itemId') itemId: string,
    @Body() dto: PickedDto,
  ) {
    if (!ID.test(itemId)) throw new BadRequestException('Unknown item');
    return this.pick.setPicked(ctx, orderId, itemId, dto.picked);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'cashier')
  @Post('orders/:orderId/more-time')
  moreTime(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: MoreTimeDto,
  ) {
    return this.pick.moreTime(ctx, orderId, dto.minutes);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Get('orders/:orderId/items/:itemId/substitutions')
  substitutions(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('itemId') itemId: string,
    @Query() q: SubstitutionsQueryDto,
  ) {
    return this.retail.substitutions(ctx, orderId, itemId, q);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager')
  @Post('orders/:orderId/items/:itemId/substitute')
  substitute(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('itemId') itemId: string,
    @Body() dto: SubstituteDto,
  ) {
    return this.retail.substitute(
      ctx,
      orderId,
      itemId,
      dto.substitutionId,
      dto.quantity,
    );
  }
}
