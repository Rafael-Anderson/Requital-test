import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateProductAvailabilityDto } from './dto/update-product-availability.dto';
import { AdjustStockDto } from './dto/adjust-stock.dto';
import { TransferStockDto } from './dto/transfer-stock.dto';
import { AdjustStockWithReasonDto } from './dto/adjust-stock-with-reason.dto';
import { SetLowStockThresholdDto } from './dto/set-low-stock-threshold.dto';
import { ListStockMovementsQueryDto } from './dto/list-stock-movements-query.dto';
import { BulkProductIdsDto } from './dto/bulk-product-ids.dto';
import { BulkUpdateProductStatusDto } from './dto/bulk-update-product-status.dto';
import { BulkPriceUpdateDto } from './dto/bulk-price-update.dto';
import { ListProductsQueryDto } from './dto/list-products-query.dto';
import { CheckSlugQueryDto } from './dto/check-slug-query.dto';
import { ListProductsPageQueryDto } from './dto/list-products-page-query.dto';
import { ImportQueryDto } from './dto/import-query.dto';
import { ProductShopifyImportService } from './product-shopify-import.service';
import { UpdateProductOptionsDto } from './dto/update-product-options.dto';
import { UpdateVariantDto } from './dto/update-variant.dto';
import { createImageUploadOptions } from '../common/image-upload.config';
import { StorageService } from '../storage/storage.service';
import { tableUploadOptions } from '../common/csv-upload.config';
import type { ProductImportSource } from './product-shopify-import.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';

// Reads are open to every role except the rider (a cashier's copy carries no
// costs, see HideCostsInterceptor); per-outlet stock adjustment and the
// availability toggle also to 'branch', for its own outlet. Everything that edits
// the shared catalog *structure* (name, price, images, collection
// assignment, create/delete) is admin and manager only, same as Outlets/DeliveryZones.
// Shopify, Salla and Zid share one mapper-plus-classifier pipeline; the plain
// Requital CSV keeps its own.
function platformSource(
  source: ImportQueryDto['source'],
): ProductImportSource | undefined {
  return source === 'shopify' || source === 'salla' || source === 'zid'
    ? source
    : undefined;
}

// .xlsx is only understood by the Salla and Zid importers.
function assertCsvOnly(file: Express.Multer.File) {
  if (!file.originalname.toLowerCase().endsWith('.csv')) {
    throw new BadRequestException(
      'Only .csv files are accepted for this import',
    );
  }
}

@Controller('products')
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly storageService: StorageService,
    private readonly shopifyImport: ProductShopifyImportService,
  ) {}

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get()
  findAll(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListProductsPageQueryDto,
  ) {
    return this.productsService.findAll(ctx, query.outletId, {
      page: query.page,
      pageSize: query.pageSize,
      collectionId: query.collectionId,
      search: query.search,
      tag: query.tag,
    });
  }

  // Before `:id`, so "tags" and "slug-check" are not read as product ids.
  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get('tags')
  listTags(@CurrentUser() ctx: TenantContext) {
    return this.productsService.listTags(ctx);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer')
  @Get('slug-check')
  checkSlug(
    @CurrentUser() ctx: TenantContext,
    @Query() query: CheckSlugQueryDto,
  ) {
    return this.productsService.checkSlug(ctx, query.slug, query.excludeId);
  }

  @Roles('admin', 'manager')
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  uploadImage(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    return this.storageService.uploadImage(ctx.shopId, 'products', file);
  }

  // 'viewer' explicitly excluded — this had no role guard at all before,
  // meaning a read-only account could otherwise mutate stock. Not opened to
  // 'order_manager' either: stock/availability sit outside the orders
  // domain that role is scoped to.
  @Roles('admin', 'manager', 'branch')
  @Patch('stock/bulk-adjust')
  adjustStock(@CurrentUser() ctx: TenantContext, @Body() dto: AdjustStockDto) {
    return this.productsService.adjustStock(ctx, dto);
  }

  // Structural (moves stock between branches) — admin-only, same tier as
  // Outlets CRUD, not opened to 'branch' (a branch account only ever acts
  // within its own outlet elsewhere in this app).
  @Roles('admin', 'manager')
  @Post('stock/transfer')
  transferStock(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: TransferStockDto,
  ) {
    return this.productsService.transferStock(ctx, dto);
  }

  // Read-only — parses and validates the uploaded CSV but writes nothing.
  // Registered ahead of :id routes for the same reason as bulk-status/
  // bulk-delete below (a literal 'import' segment could otherwise be
  // captured by a :id param route matching the same method/segment count).
  @Roles('admin', 'manager')
  @Post('import/preview')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  previewImport(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ImportQueryDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    const source = platformSource(query.source);
    if (source) {
      return this.shopifyImport.preview(ctx, file, { ...query, source });
    }
    assertCsvOnly(file);
    return this.productsService.previewImportProducts(ctx, file);
  }

  // The client re-submits the same file rather than a preview id — see
  // ProductsService.confirmImportProducts for why this pair is stateless.
  // `?source=shopify` runs the Shopify column mapper on the same contract.
  @Roles('admin', 'manager')
  @Post('import/confirm')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  confirmImport(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ImportQueryDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    const source = platformSource(query.source);
    if (source) {
      return this.shopifyImport.confirm(ctx, file, { ...query, source });
    }
    assertCsvOnly(file);
    return this.productsService.confirmImportProducts(
      ctx,
      file,
      query.outletId,
    );
  }

  // Same access tier as bulk-adjust above — this is its reason-coded
  // replacement, not a separate stricter surface.
  @Roles('admin', 'manager', 'branch')
  @Post('stock/adjust')
  adjustStockWithReason(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: AdjustStockWithReasonDto,
  ) {
    return this.productsService.adjustStockWithReason(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch')
  @Get('stock/movements')
  listStockMovements(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListStockMovementsQueryDto,
  ) {
    return this.productsService.listStockMovements(ctx, query);
  }

  // Same access tier as the other stock endpoints — a branch user setting
  // their own outlet's reorder point is normal day-to-day inventory
  // management, not a catalog-structure edit.
  @Roles('admin', 'manager', 'branch')
  @Patch('stock/threshold')
  setLowStockThreshold(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: SetLowStockThresholdDto,
  ) {
    return this.productsService.setLowStockThreshold(ctx, dto);
  }

  @Roles('admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier')
  @Get(':id')
  findOne(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: ListProductsQueryDto,
  ) {
    return this.productsService.findOne(
      ctx,
      id,
      query.outletId,
      query.allOutlets,
    );
  }

  @Roles('admin', 'manager')
  @Post()
  create(@CurrentUser() ctx: TenantContext, @Body() dto: CreateProductDto) {
    return this.productsService.create(ctx, dto);
  }

  // "Rename image files to match product names" (old URLs keep working).
  @Roles('admin', 'manager')
  @Post(':id/rename-images')
  renameImages(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.productsService.renameImages(ctx, id);
  }

  @Roles('admin', 'manager')
  @Post(':id/duplicate')
  duplicate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.productsService.duplicate(ctx, id);
  }

  // Registered ahead of PATCH :id — a literal "bulk-status" segment would
  // otherwise match the :id param route first (same HTTP method, same
  // segment count) and 400 out of ParseIntPipe before ever reaching this
  // handler. Same reasoning applies to DELETE bulk-delete below.
  @Roles('admin', 'manager')
  @Patch('bulk-status')
  bulkUpdateStatus(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: BulkUpdateProductStatusDto,
  ) {
    return this.productsService.bulkUpdateStatus(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Delete('bulk-delete')
  bulkRemove(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: BulkProductIdsDto,
  ) {
    return this.productsService.bulkRemove(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Patch('bulk-price')
  bulkUpdatePrice(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: BulkPriceUpdateDto,
  ) {
    return this.productsService.bulkUpdatePrice(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Patch(':id')
  update(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(ctx, id, dto);
  }

  // Full replace of the option/value set — see ProductsService.updateOptions
  // for the reconciliation rules that keep already-edited variants intact.
  @Roles('admin', 'manager')
  @Put(':id/options')
  updateOptions(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductOptionsDto,
  ) {
    return this.productsService.updateOptions(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Patch(':id/variants/:variantId')
  updateVariant(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('variantId', ParseIntPipe) variantId: number,
    @Body() dto: UpdateVariantDto,
  ) {
    return this.productsService.updateVariant(ctx, id, variantId, dto);
  }

  // Deliberately its own route + DTO (status only) rather than folded into
  // PATCH /:id — that endpoint is admin-only and this one isn't, so they
  // can't share a body a branch user could pad with a name/price change.
  // 'viewer' excluded same as adjustStock above (previously unguarded).
  @Roles('admin', 'manager', 'branch')
  @Patch(':id/availability')
  updateAvailability(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductAvailabilityDto,
  ) {
    return this.productsService.updateAvailability(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Delete(':id')
  remove(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.productsService.remove(ctx, id);
  }
}
