import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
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
import { tableUploadOptions } from '../common/csv-upload.config';
import { BuyingCatalogueService } from './buying-catalogue.service';
import { BuyingInsightsService } from './buying-insights.service';
import { BuyingPlansService } from './buying-plans.service';
import { PriceRequestsService } from './price-requests.service';
import { PurchasesService } from './purchases.service';
import {
  AgreementDto,
  BuyingSettingsDto,
  ChooseDto,
  ComplaintDto,
  CostDto,
  ItemPolicyDto,
  ListByOutletQueryDto,
  NoteDto,
  NotesQueryDto,
  OptionalNoteDto,
  OrderFromDto,
  PriceRequestDto,
  ReasonDto,
  ReverseReceiptDto,
  SendPaperDto,
  SuggestedOrdersDto,
  SuggestQueryDto,
  SupplierAnswerDto,
  SupplierDetailDto,
  SupplierOrderDto,
  SupplierPriceDto,
  TemplateDto,
  UnitDto,
} from './buying.dto';

const paper = (p: { pdf: Buffer; name: string }) =>
  new StreamableFile(p.pdf, {
    type: 'application/pdf',
    disposition: `inline; filename="${p.name.replace(/[^\w.-]/g, '')}"`,
  });

// Every route answers 404 until the shop has "buying_plus" (BuyingCoreService.assertOn).
// A branch manager works for their own branch; prices, notes, approvals and settings are
// for the people who run the whole shop.
@Roles('admin', 'manager', 'branch')
@Controller('buying')
export class BuyingController {
  constructor(
    private readonly catalogue: BuyingCatalogueService,
    private readonly requests: PriceRequestsService,
    private readonly purchases: PurchasesService,
    private readonly plans: BuyingPlansService,
    private readonly insights: BuyingInsightsService,
  ) {}

  @Get('overview')
  overview(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ListByOutletQueryDto,
  ) {
    return this.insights.overview(ctx, q.outletId);
  }

  @Get('settings')
  settings(@CurrentUser() ctx: TenantContext) {
    return this.catalogue.getSettings(ctx);
  }

  // The amount above which an order needs a yes is the owner's to set.
  @Roles('admin')
  @Patch('settings')
  saveSettings(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: BuyingSettingsDto,
  ) {
    return this.catalogue.saveSettings(ctx, dto);
  }

  // ---- suppliers ----

  @Get('suppliers/:id')
  supplier(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalogue.supplier(ctx, id);
  }

  @Roles('admin', 'manager')
  @Patch('suppliers/:id')
  saveSupplier(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SupplierDetailDto,
  ) {
    return this.catalogue.saveSupplier(ctx, id, dto);
  }

  @Get('suppliers/:id/score')
  score(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.insights.score(ctx, id);
  }

  @Roles('admin', 'manager')
  @Post('suppliers/:id/prices')
  addPrice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SupplierPriceDto,
  ) {
    return this.catalogue.savePrice(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Put('suppliers/:id/prices/:priceId')
  savePrice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('priceId', ParseIntPipe) priceId: number,
    @Body() dto: SupplierPriceDto,
  ) {
    return this.catalogue.savePrice(ctx, id, dto, priceId);
  }

  @Roles('admin', 'manager')
  @Delete('suppliers/:id/prices/:priceId')
  removePrice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('priceId', ParseIntPipe) priceId: number,
  ) {
    return this.catalogue.removePrice(ctx, id, priceId);
  }

  @Roles('admin', 'manager')
  @Get('suppliers/:id/prices.csv')
  async exportPrices(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    const csv = await this.catalogue.exportPrices(ctx, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="supplier-prices.csv"',
    );
    return csv;
  }

  // Without `save=1` it only says what it would do.
  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('suppliers/:id/prices/import')
  @UseInterceptors(FileInterceptor('file', tableUploadOptions))
  importPrices(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Query('save') save?: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Choose a file');
    return this.catalogue.importPrices(ctx, id, file, save === '1');
  }

  // ---- items ----

  @Get('items')
  items(@CurrentUser() ctx: TenantContext) {
    return this.catalogue.items(ctx);
  }

  @Get('items/:id')
  item(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalogue.item(ctx, id);
  }

  @Roles('admin', 'manager')
  @Post('items/:id/units')
  addUnit(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UnitDto,
  ) {
    return this.catalogue.addUnit(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Delete('items/:id/units/:unitId')
  removeUnit(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('unitId', ParseIntPipe) unitId: number,
  ) {
    return this.catalogue.removeUnit(ctx, id, unitId);
  }

  @Roles('admin', 'manager')
  @Put('items/:id/bill-policy')
  savePolicy(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ItemPolicyDto,
  ) {
    return this.catalogue.savePolicy(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Put('items/:id/suppliers')
  orderSuppliers(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SupplierOrderDto,
  ) {
    return this.catalogue.orderSuppliers(ctx, id, dto.supplierIds);
  }

  // ---- notes ----

  @Get('notes')
  notes(@CurrentUser() ctx: TenantContext, @Query() q: NotesQueryDto) {
    return this.catalogue.listNotes(
      ctx,
      q.supplierId,
      q.items?.split(',').map(Number),
    );
  }

  @Roles('admin', 'manager')
  @Post('notes')
  addNote(@CurrentUser() ctx: TenantContext, @Body() dto: NoteDto) {
    return this.catalogue.addNote(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Delete('notes/:id')
  removeNote(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalogue.removeNote(ctx, id);
  }

  // ---- asking for prices ----

  @Get('requests')
  listRequests(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ListByOutletQueryDto,
  ) {
    return this.requests.list(ctx, q);
  }

  @Post('requests')
  createRequest(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: PriceRequestDto,
  ) {
    return this.requests.save(ctx, dto);
  }

  @Get('requests/:id')
  request(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.requests.detail(ctx, id);
  }

  @Put('requests/:id')
  saveRequest(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PriceRequestDto,
  ) {
    return this.requests.save(ctx, dto, id);
  }

  @HttpCode(200)
  @Post('requests/:id/cancel')
  cancelRequest(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.requests.cancel(ctx, id);
  }

  @HttpCode(200)
  @Post('requests/:id/choose')
  choose(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChooseDto,
  ) {
    return this.requests.choose(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('requests/:id/suppliers/:supplierId/send')
  sendRequest(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('supplierId', ParseIntPipe) supplierId: number,
    @Body() dto: SendPaperDto,
  ) {
    return this.requests.send(ctx, id, supplierId, dto);
  }

  @Put('requests/:id/suppliers/:supplierId/answer')
  answer(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('supplierId', ParseIntPipe) supplierId: number,
    @Body() dto: SupplierAnswerDto,
  ) {
    return this.requests.answer(ctx, id, supplierId, dto);
  }

  @Get('requests/:id/suppliers/:supplierId/pdf')
  @Header('Cache-Control', 'no-store')
  async requestPdf(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('supplierId', ParseIntPipe) supplierId: number,
  ) {
    return paper(await this.requests.pdf(ctx, id, supplierId));
  }

  // ---- one purchase ----

  @Get('orders/:id')
  purchase(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.purchases.detail(ctx, id);
  }

  @HttpCode(200)
  @Post('orders/:id/ask-approval')
  askApproval(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OptionalNoteDto,
  ) {
    return this.purchases.ask(ctx, id, dto.note);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('orders/:id/approve')
  approve(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OptionalNoteDto,
  ) {
    return this.purchases.decide(ctx, id, true, dto.note);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('orders/:id/refuse')
  refuse(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OptionalNoteDto,
  ) {
    return this.purchases.decide(ctx, id, false, dto.note);
  }

  @HttpCode(200)
  @Post('orders/:id/send')
  sendOrder(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendPaperDto,
  ) {
    return this.purchases.send(ctx, id, dto);
  }

  @Get('orders/:id/pdf')
  @Header('Cache-Control', 'no-store')
  async orderPdf(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return paper(await this.purchases.pdf(ctx, id));
  }

  @HttpCode(200)
  @Post('orders/:id/close-short')
  closeShort(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.purchases.closeShort(ctx, id, dto.reason);
  }

  @HttpCode(200)
  @Post('orders/:id/receipts/:receiptId/reverse')
  reverse(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('receiptId', ParseIntPipe) receiptId: number,
    @Body() dto: ReverseReceiptDto,
  ) {
    return this.purchases.reverse(ctx, id, receiptId, dto);
  }

  @HttpCode(200)
  @Post('orders/:id/costs')
  addCost(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CostDto,
  ) {
    return this.purchases.addCost(ctx, id, dto);
  }

  @Delete('orders/:id/costs/:costId')
  removeCost(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('costId', ParseIntPipe) costId: number,
  ) {
    return this.purchases.removeCost(ctx, id, costId);
  }

  // ---- agreements and templates ----

  @Get('agreements')
  agreements(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ListByOutletQueryDto,
  ) {
    return this.plans.agreements(ctx, q.supplierId);
  }

  @Roles('admin', 'manager')
  @Post('agreements')
  createAgreement(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: AgreementDto,
  ) {
    return this.plans.createAgreement(ctx, dto);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('agreements/:id/end')
  endAgreement(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.plans.endAgreement(ctx, id);
  }

  @Post('agreements/:id/order')
  orderFromAgreement(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OrderFromDto,
  ) {
    return this.plans.orderFromAgreement(ctx, id, dto);
  }

  @Get('templates')
  templates(@CurrentUser() ctx: TenantContext) {
    return this.plans.templates(ctx);
  }

  @Roles('admin', 'manager')
  @Post('templates')
  createTemplate(@CurrentUser() ctx: TenantContext, @Body() dto: TemplateDto) {
    return this.plans.saveTemplate(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Put('templates/:id')
  saveTemplate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TemplateDto,
  ) {
    return this.plans.saveTemplate(ctx, dto, id);
  }

  @Roles('admin', 'manager')
  @Delete('templates/:id')
  removeTemplate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.plans.removeTemplate(ctx, id);
  }

  @Post('templates/:id/order')
  orderFromTemplate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: OrderFromDto,
  ) {
    return this.plans.orderFromTemplate(ctx, id, dto);
  }

  // ---- suggested quantities ----

  @Get('suggestions')
  suggest(@CurrentUser() ctx: TenantContext, @Query() q: SuggestQueryDto) {
    return this.insights.suggest(ctx, q);
  }

  @Post('suggestions/orders')
  orderSuggested(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: SuggestedOrdersDto,
  ) {
    return this.insights.order(ctx, dto);
  }

  // ---- complaints ----

  @Get('complaints')
  complaints(
    @CurrentUser() ctx: TenantContext,
    @Query() q: ListByOutletQueryDto,
  ) {
    return this.insights.complaints(ctx, q.supplierId);
  }

  @Post('complaints')
  @UseInterceptors(FileInterceptor('photo', createImageUploadOptions()))
  complain(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: ComplaintDto,
    @UploadedFile() photo?: Express.Multer.File,
  ) {
    return this.insights.complain(ctx, dto, photo);
  }

  @HttpCode(200)
  @Post('complaints/:id/solve')
  solve(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.insights.solve(ctx, id, dto.reason);
  }

  @Get('complaints/:id/photo')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async photo(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const f = await this.insights.photo(ctx, id);
    return new StreamableFile(f.bytes, { type: f.type });
  }
}
