import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { TenantContext } from '../common/tenant-context';
import { createImageUploadOptions } from '../common/image-upload.config';
import { SupplierBillsService } from './supplier-bills.service';
import { SupplierPaymentsService } from './supplier-payments.service';
import {
  BankListQueryDto,
  BillDto,
  ConfirmBillDto,
  ListBillsQueryDto,
  ListPaymentsQueryDto,
  OptionalNoteDto,
  PaymentDto,
  ReadBillQueryDto,
  ReasonDto,
  ToBillQueryDto,
} from './buying.dto';

// Supplier bills and what was paid on them. Typing and confirming a bill is open to a
// branch for its own branch; accepting a difference and recording a payment is not.
@Roles('admin', 'manager', 'branch')
@Controller('buying')
export class SupplierBillsController {
  constructor(
    private readonly bills: SupplierBillsService,
    private readonly payments: SupplierPaymentsService,
  ) {}

  @Get('bills')
  list(@CurrentUser() ctx: TenantContext, @Query() q: ListBillsQueryDto) {
    return this.bills.list(ctx, q);
  }

  @Get('bills/to-bill')
  toBill(@CurrentUser() ctx: TenantContext, @Query() q: ToBillQueryDto) {
    return this.bills.toBill(ctx, q.supplierId, q.poId);
  }

  @HttpCode(200)
  @Post('bills/read')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  read(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ReadBillQueryDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Choose a file');
    return this.bills.read(ctx, file, q.supplierId);
  }

  // Behind the staff sign-in, never cached, never opened as a page of its own.
  @Get('bill-files/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async file(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const f = await this.bills.file(ctx, id);
    return new StreamableFile(f.bytes, { type: f.type });
  }

  @Post('bills')
  create(@CurrentUser() ctx: TenantContext, @Body() dto: BillDto) {
    return this.bills.save(ctx, dto);
  }

  @Get('bills/:id')
  detail(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bills.detail(ctx, id);
  }

  @Put('bills/:id')
  save(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BillDto,
  ) {
    return this.bills.save(ctx, dto, id);
  }

  @HttpCode(200)
  @Post('bills/:id/confirm')
  confirm(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ConfirmBillDto,
  ) {
    return this.bills.confirm(ctx, id, dto.sameNumberIsFine);
  }

  @HttpCode(200)
  @Post('bills/:id/void')
  void(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.bills.void(ctx, id, dto.reason);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('bills/:id/looked')
  looked(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OptionalNoteDto,
  ) {
    return this.bills.looked(ctx, id, dto.note);
  }

  // ---- payments ----

  @Roles('admin', 'manager')
  @Get('payments')
  listPayments(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ListPaymentsQueryDto,
  ) {
    return this.payments.list(ctx, q);
  }

  @Roles('admin', 'manager')
  @Post('payments')
  pay(@CurrentUser() ctx: TenantContext, @Body() dto: PaymentDto) {
    return this.payments.record(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Get('payments/bank-list.csv')
  async bankList(
    @CurrentUser() ctx: TenantContext,
    @Query() q: BankListQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const csv = await this.payments.bankList(
      ctx,
      q.bills.split(',').map(Number),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="supplier-payments.csv"',
    );
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('payments/:id/void')
  voidPayment(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.payments.void(ctx, id, dto.reason);
  }
}
