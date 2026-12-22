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
  IsInt,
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
  constructor(private readonly retail: DeliverooRetailService) {}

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

  @Roles('admin', 'branch', 'order_manager', 'viewer')
  @Get('orders/:orderId')
  order(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
  ) {
    return this.retail.orderPanel(ctx, orderId);
  }

  @Roles('admin', 'branch', 'order_manager')
  @Post('orders/:orderId/items')
  updateItems(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UpdateDeliverooItemsDto,
  ) {
    return this.retail.updateItems(ctx, orderId, dto.amendments);
  }

  @Roles('admin', 'branch', 'order_manager')
  @Get('orders/:orderId/items/:itemId/substitutions')
  substitutions(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('itemId') itemId: string,
  ) {
    return this.retail.substitutions(ctx, orderId, itemId);
  }

  @Roles('admin', 'branch', 'order_manager')
  @Post('orders/:orderId/items/:itemId/substitute')
  substitute(
    @CurrentUser() ctx: TenantContext,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Param('itemId') itemId: string,
    @Body() dto: SubstituteDto,
  ) {
    return this.retail.substitute(ctx, orderId, itemId, dto.substitutionId);
  }
}
