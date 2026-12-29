import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { CustomerAuthGuard } from '../customer-auth/customer-auth.guard';
import type { CustomerContext } from '../customer-auth/customer-context';
import { CurrentCustomer } from '../customer-auth/decorators/current-customer.decorator';
import { CompanyPublicService } from './company-public.service';
import { paper } from './company-sales.controller';
import {
  PayInvoicesDto,
  PublicAcceptDto,
  PublicDeclineDto,
  PublicPayDto,
  PublicPriceDto,
  PublicQuestionDto,
  SeenDto,
  StatementDto,
} from './company-sales.dto';

const READ = { default: { limit: 60, ttl: 60_000 } };
const WRITE = { default: { limit: 15, ttl: 60_000 } };

// The customer's page of a quote and of an invoice. The 128-bit token in the link is the
// only key; it is looked up inside the shop of the address and is never logged.
@Public()
@Controller('public/:shopSlug')
export class CompanyPublicController {
  constructor(private readonly pages: CompanyPublicService) {}

  @Throttle(READ)
  @Get('quotes/:token')
  quote(@Param('shopSlug') slug: string, @Param('token') token: string) {
    return this.pages.quote(slug, token);
  }

  @Throttle(WRITE)
  @Header('Cache-Control', 'private, no-store')
  @Get('quotes/:token/pdf')
  async quotePdf(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
  ) {
    return paper(await this.pages.quotePdf(slug, token));
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/seen')
  seen(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: SeenDto,
  ) {
    return this.pages.seen(slug, token, dto.version);
  }

  @Throttle(READ)
  @HttpCode(200)
  @Post('quotes/:token/price')
  price(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicPriceDto,
  ) {
    return this.pages.priceWith(slug, token, dto);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/accept')
  accept(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicAcceptDto,
  ) {
    return this.pages.accept(slug, token, dto);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/decline')
  decline(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicDeclineDto,
  ) {
    return this.pages.decline(slug, token, dto);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/question')
  ask(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicQuestionDto,
  ) {
    return this.pages.ask(slug, token, dto);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/pay')
  pay(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
    @Body() dto: PublicPayDto,
  ) {
    return this.pages.payQuote(slug, token, dto);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('quotes/:token/check')
  check(@Param('shopSlug') slug: string, @Param('token') token: string) {
    return this.pages.checkQuote(slug, token);
  }

  @Throttle(READ)
  @Get('company-invoices/:token')
  invoice(@Param('shopSlug') slug: string, @Param('token') token: string) {
    return this.pages.invoice(slug, token);
  }

  @Throttle(WRITE)
  @Header('Cache-Control', 'private, no-store')
  @Get('company-invoices/:token/pdf')
  async invoicePdf(
    @Param('shopSlug') slug: string,
    @Param('token') token: string,
  ) {
    return paper(await this.pages.invoicePdf(slug, token));
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('company-invoices/:token/pay')
  payInvoice(@Param('shopSlug') slug: string, @Param('token') token: string) {
    return this.pages.payInvoice(slug, token);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post('company-invoices/:token/check')
  checkInvoice(@Param('shopSlug') slug: string, @Param('token') token: string) {
    return this.pages.checkInvoice(slug, token);
  }
}

// The company of a signed-in customer, linked to them by the shop's staff.
@Public()
@UseGuards(CustomerAuthGuard)
@Controller('public/:shopSlug/account/companies')
export class CompanyAccountController {
  constructor(private readonly pages: CompanyPublicService) {}

  @Get()
  list(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') slug: string,
  ) {
    return this.pages.companies(slug, ctx);
  }

  @Get(':id')
  get(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') slug: string,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pages.company(slug, ctx, id);
  }

  @Throttle(WRITE)
  @Header('Cache-Control', 'private, no-store')
  @Get(':id/statement')
  async statement(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') slug: string,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: StatementDto,
  ) {
    return paper(await this.pages.statementPdf(slug, ctx, id, q));
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post(':id/pay')
  pay(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') slug: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PayInvoicesDto,
  ) {
    return this.pages.payMine(slug, ctx, id, dto.invoiceIds);
  }

  @Throttle(WRITE)
  @HttpCode(200)
  @Post(':id/check')
  check(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('shopSlug') slug: string,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pages.checkMine(slug, ctx, id);
  }
}
