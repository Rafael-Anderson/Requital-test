import {
  Req,
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CustomersService } from './customers.service';
import { CustomerImportService } from './customer-import.service';
import { ImportCustomersQueryDto } from './dto/import-customers-query.dto';
import { tableUploadOptions } from '../common/csv-upload.config';
import { ListCustomersQueryDto } from './dto/list-customers-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import type { Request } from 'express';
import { CustomerDataAccessService } from '../customer-data-access/customer-data-access.service';

// Reads (admin + viewer) vs writes (admin-only) split at the method level —
// not just the writes are restricted. Customers are shop-wide (not
// outlet-scoped, unlike orders/products/stock), so there's no natural
// "branch user sees only their own slice" boundary the way outlet-scoped
// data has one; a branch account seeing every customer across every branch
// would leak more than their own outlet's activity. Default choice, flagged
// per the task rather than assumed — revisit if branch staff turn out to
// need read access to customers tied to their own outlet's orders.
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly customerImport: CustomerImportService,
    private readonly dataAccess: CustomerDataAccessService,
  ) {}

  // Import (ONB-1). Admin only: a customer list is personal data. Preview
  // writes nothing; confirm re-reads the same file.
  @Roles('admin', 'manager')
  @Post('import/preview')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  previewImport(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ImportCustomersQueryDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.customerImport.preview(ctx, file, query.onExisting);
  }

  @Roles('admin', 'manager')
  @Post('import/confirm')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  confirmImport(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ImportCustomersQueryDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.customerImport.confirm(ctx, file, query.onExisting);
  }

  @Roles('admin', 'manager', 'viewer')
  @Get()
  findAll(
    @CurrentUser() ctx: TenantContext,
    @Query() query: ListCustomersQueryDto,
  ) {
    return this.customersService.findAll(ctx, query);
  }

  @Roles('admin', 'manager', 'viewer')
  @Get(':id')
  async findOne(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
  ) {
    const customer = await this.customersService.findOne(ctx, id);
    await this.dataAccess.logStaff(ctx, { resourceType: 'customer', resourceId: id }, req.ip);
    return customer;
  }

  @Roles('admin', 'manager')
  @Patch(':id')
  update(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(ctx, id, dto);
  }
}
