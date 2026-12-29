import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { createImageUploadOptions } from '../common/image-upload.config';
import type { TenantContext } from '../common/tenant-context';
import { CompanyOfficeService } from './company-office.service';
import { paper } from './company-sales.controller';
import { QuotesService } from './quotes.service';
import {
  AllowDto,
  ListQuotesDto,
  NewQuoteDto,
  QuoteDeliveryDto,
  QuoteDto,
  QuotePreviewDto,
  QuoteTemplateDto,
  SendQuoteDto,
  StaffAcceptDto,
  TextDto,
} from './company-sales.dto';

@Roles('admin', 'manager', 'order_manager', 'branch')
@Controller('company-sales')
export class QuotesController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly office: CompanyOfficeService,
  ) {}

  @Get('quotes')
  list(@CurrentUser() ctx: TenantContext, @Query() q: ListQuotesDto) {
    return this.quotes.list(ctx, q);
  }

  @Post('quotes')
  create(@CurrentUser() ctx: TenantContext, @Body() dto: NewQuoteDto) {
    return this.quotes.create(ctx, dto);
  }

  @HttpCode(200)
  @Post('quotes/preview')
  preview(@CurrentUser() ctx: TenantContext, @Body() dto: QuotePreviewDto) {
    return this.quotes.preview(
      ctx,
      { ...dto, content: dto.content },
      dto.extras,
    );
  }

  // A photo for the quote itself. The customer sees it, so it is a public file.
  @Post('quotes/photos')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  photo(
    @CurrentUser() ctx: TenantContext,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.office.photo(ctx, file);
  }

  @Get('quotes/:id')
  get(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.quotes.get(ctx, id);
  }

  @Put('quotes/:id')
  save(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: QuoteDto,
  ) {
    return this.quotes.save(ctx, id, dto);
  }

  @Header('Cache-Control', 'private, no-store')
  @Get('quotes/:id/pdf')
  async pdf(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return paper(await this.office.quotePdf(ctx, id));
  }

  @HttpCode(200)
  @Post('quotes/:id/send')
  send(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendQuoteDto,
  ) {
    return this.office.sendQuote(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('quotes/:id/cancel')
  cancel(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.quotes.cancel(ctx, id);
  }

  @HttpCode(200)
  @Post('quotes/:id/answer')
  answer(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: TextDto,
  ) {
    return this.office.answer(ctx, id, dto.text);
  }

  @HttpCode(200)
  @Post('quotes/:id/accept')
  accept(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StaffAcceptDto,
  ) {
    return this.quotes.acceptFor(ctx, id, dto);
  }

  @Put('quotes/:id/delivery')
  delivery(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: QuoteDeliveryDto,
  ) {
    return this.quotes.setDelivery(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('quotes/:id/order')
  order(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AllowDto,
  ) {
    return this.quotes.makeOrder(ctx, id, dto);
  }

  @Get('quote-templates')
  templates(@CurrentUser() ctx: TenantContext) {
    return this.quotes.templates(ctx);
  }

  @Post('quote-templates')
  saveTemplate(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: QuoteTemplateDto,
  ) {
    return this.quotes.saveTemplate(ctx, dto);
  }

  @Roles('admin', 'manager', 'order_manager')
  @Delete('quote-templates/:id')
  removeTemplate(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.quotes.removeTemplate(ctx, id);
  }
}
