import {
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
  StreamableFile,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { TenantContext } from '../common/tenant-context';
import { CompaniesService } from './companies.service';
import { CompanyInvoicesService } from './company-invoices.service';
import { CompanyMoneyService } from './company-money.service';
import { CompanyOfficeService } from './company-office.service';
import { SalesTeamService } from './sales-team.service';
import { StandingOrdersService } from './standing-orders.service';
import {
  AddressDto,
  ArchiveDto,
  CompanyDto,
  CompanyPaymentDto,
  CompanySettingsDto,
  ConfirmRunDto,
  CreditDto,
  DepositDto,
  InvoiceDto,
  ListCompaniesDto,
  ListInvoicesDto,
  PageDto,
  PauseDto,
  PersonDto,
  ReasonTextDto,
  ReminderStepDto,
  SalespersonDto,
  SalesReportDto,
  SalesTargetDto,
  SearchDto,
  SendMailDto,
  SendStatementDto,
  StandingOrderDto,
  StandingQueryDto,
  StatementDto,
  UseCreditDto,
  WaitingDto,
} from './company-sales.dto';

export const paper = (p: { pdf: Buffer; name: string }) =>
  new StreamableFile(p.pdf, {
    type: 'application/pdf',
    disposition: `inline; filename="${p.name.replace(/[^\w.-]/g, '')}"`,
  });

// Every route answers 404 until the shop has "company_sales" (CompanyCoreService.assertOn).
// Companies and quotes are for whoever takes orders; invoices, payments and what is owed
// are for the people who run the whole shop.
@Roles('admin', 'manager', 'order_manager', 'branch')
@Controller('company-sales')
export class CompanySalesController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly invoices: CompanyInvoicesService,
    private readonly money: CompanyMoneyService,
    private readonly office: CompanyOfficeService,
    private readonly standing: StandingOrdersService,
    private readonly team: SalesTeamService,
  ) {}

  @Get('overview')
  overview(@CurrentUser() ctx: TenantContext) {
    return this.money.overview(ctx);
  }

  @Get('settings')
  settings(@CurrentUser() ctx: TenantContext) {
    return this.companies.getSettings(ctx);
  }

  @Roles('admin')
  @Patch('settings')
  saveSettings(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: CompanySettingsDto,
  ) {
    return this.companies.saveSettings(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Get('reminder-steps')
  steps(@CurrentUser() ctx: TenantContext) {
    return this.companies.steps(ctx);
  }

  @Roles('admin')
  @Post('reminder-steps')
  addStep(@CurrentUser() ctx: TenantContext, @Body() dto: ReminderStepDto) {
    return this.companies.saveStep(ctx, null, dto);
  }

  @Roles('admin')
  @Put('reminder-steps/:id')
  saveStep(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReminderStepDto,
  ) {
    return this.companies.saveStep(ctx, id, dto);
  }

  @Roles('admin')
  @Delete('reminder-steps/:id')
  removeStep(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.companies.removeStep(ctx, id);
  }

  // ---- companies ----

  @Get('companies')
  list(@CurrentUser() ctx: TenantContext, @Query() q: ListCompaniesDto) {
    return this.companies.list(ctx, q);
  }

  @Get('company-names')
  names(@CurrentUser() ctx: TenantContext, @Query() q: SearchDto) {
    return this.companies.names(ctx, q.search);
  }

  @Post('companies')
  create(@CurrentUser() ctx: TenantContext, @Body() dto: CompanyDto) {
    return this.companies.create(ctx, dto);
  }

  @Get('companies/:id')
  get(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.companies.get(ctx, id);
  }

  @Put('companies/:id')
  update(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CompanyDto,
  ) {
    return this.companies.update(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('companies/:id/archive')
  archive(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ArchiveDto,
  ) {
    return this.companies.archive(ctx, id, dto.archived);
  }

  @Post('companies/:id/people')
  addPerson(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PersonDto,
  ) {
    return this.companies.savePerson(ctx, id, null, dto);
  }

  @Put('companies/:id/people/:personId')
  savePerson(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('personId', ParseIntPipe) personId: number,
    @Body() dto: PersonDto,
  ) {
    return this.companies.savePerson(ctx, id, personId, dto);
  }

  @Delete('companies/:id/people/:personId')
  removePerson(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('personId', ParseIntPipe) personId: number,
  ) {
    return this.companies.removePerson(ctx, id, personId);
  }

  @Post('companies/:id/addresses')
  addAddress(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddressDto,
  ) {
    return this.companies.saveAddress(ctx, id, null, dto);
  }

  @Put('companies/:id/addresses/:addressId')
  saveAddress(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('addressId', ParseIntPipe) addressId: number,
    @Body() dto: AddressDto,
  ) {
    return this.companies.saveAddress(ctx, id, addressId, dto);
  }

  @Delete('companies/:id/addresses/:addressId')
  removeAddress(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Param('addressId', ParseIntPipe) addressId: number,
  ) {
    return this.companies.removeAddress(ctx, id, addressId);
  }

  @Get('companies/:id/orders')
  orders(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.money.orders(ctx, id);
  }

  // ---- money of a company ----

  @Roles('admin', 'manager')
  @Get('owed')
  owed(@CurrentUser() ctx: TenantContext) {
    return this.money.owed(ctx);
  }

  @Roles('admin', 'manager')
  @Get('companies/:id/statement')
  statement(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: StatementDto,
  ) {
    return this.money.statementFor(ctx, id, q);
  }

  @Roles('admin', 'manager')
  @Header('Cache-Control', 'private, no-store')
  @Get('companies/:id/statement/pdf')
  async statementPdf(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Query() q: StatementDto,
  ) {
    return paper(await this.office.statementPdf(ctx, id, q));
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('companies/:id/statement/send')
  sendStatement(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendStatementDto,
  ) {
    return this.office.sendStatement(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Get('payments')
  payments(@CurrentUser() ctx: TenantContext, @Query() q: PageDto) {
    return this.money.payments(ctx, q.companyId, q.page);
  }

  @Roles('admin', 'manager')
  @Get('payments/:id')
  payment(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.money.payment(ctx, id);
  }

  @Roles('admin', 'manager')
  @Post('companies/:id/payments')
  pay(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CompanyPaymentDto,
  ) {
    return this.money.pay(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('companies/:id/use-credit')
  useCredit(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UseCreditDto,
  ) {
    return this.money.useCredit(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('payments/:id/take-back')
  takeBack(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonTextDto,
  ) {
    return this.money.takeBack(ctx, id, dto.reason);
  }

  // ---- invoices ----

  @Roles('admin', 'manager')
  @Get('waiting')
  waiting(@CurrentUser() ctx: TenantContext, @Query() q: WaitingDto) {
    return this.invoices.waiting(ctx, q.companyId);
  }

  @Roles('admin', 'manager')
  @Get('invoices')
  listInvoices(@CurrentUser() ctx: TenantContext, @Query() q: ListInvoicesDto) {
    return this.invoices.list(ctx, q);
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('invoices/preview')
  previewInvoice(@CurrentUser() ctx: TenantContext, @Body() dto: InvoiceDto) {
    return this.invoices.preview(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Post('invoices')
  issue(@CurrentUser() ctx: TenantContext, @Body() dto: InvoiceDto) {
    return this.invoices.issue(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Post('deposits')
  deposit(@CurrentUser() ctx: TenantContext, @Body() dto: DepositDto) {
    return this.invoices.deposit(ctx, dto);
  }

  @Roles('admin', 'manager')
  @Get('invoices/:id')
  invoice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.invoices.get(ctx, id);
  }

  @Roles('admin', 'manager')
  @Header('Cache-Control', 'private, no-store')
  @Get('invoices/:id/pdf')
  async invoicePdf(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return paper(await this.office.invoicePdf(ctx, id));
  }

  @Roles('admin', 'manager')
  @HttpCode(200)
  @Post('invoices/:id/send')
  sendInvoice(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SendMailDto,
  ) {
    return this.office.sendInvoice(ctx, id, dto);
  }

  @Roles('admin', 'manager')
  @Post('invoices/:id/credit')
  credit(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreditDto,
  ) {
    return this.invoices.credit(ctx, id, dto);
  }

  // ---- repeating orders ----

  @Get('standing-orders')
  standingOrders(
    @CurrentUser() ctx: TenantContext,
    @Query() q: StandingQueryDto,
  ) {
    return this.standing.list(ctx, q);
  }

  @Post('standing-orders')
  addStanding(
    @CurrentUser() ctx: TenantContext,
    @Body() dto: StandingOrderDto,
  ) {
    return this.standing.save(ctx, null, dto);
  }

  @Get('standing-orders/:id')
  standingOrder(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.standing.get(ctx, id);
  }

  @Put('standing-orders/:id')
  saveStanding(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StandingOrderDto,
  ) {
    return this.standing.save(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('standing-orders/:id/pause')
  pause(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PauseDto,
  ) {
    return this.standing.pause(ctx, id, dto.paused);
  }

  @Get('standing-runs/:id')
  runView(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.standing.runView(ctx, id);
  }

  @HttpCode(200)
  @Post('standing-runs/:id/confirm')
  confirmRun(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ConfirmRunDto,
  ) {
    return this.standing.confirm(ctx, id, dto);
  }

  @HttpCode(200)
  @Post('standing-runs/:id/skip')
  skipRun(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.standing.skip(ctx, id);
  }

  // ---- salespeople ----

  @Get('staff')
  staff(@CurrentUser() ctx: TenantContext) {
    return this.team.staff(ctx);
  }

  @Roles('admin', 'manager')
  @Get('sales-report')
  report(@CurrentUser() ctx: TenantContext, @Query() q: SalesReportDto) {
    return this.team.report(ctx, q.month);
  }

  // What somebody earns is the owner's to set.
  @Roles('admin')
  @Put('salespeople/:userId')
  salesperson(
    @CurrentUser() ctx: TenantContext,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: SalespersonDto,
  ) {
    return this.team.save(ctx, userId, dto);
  }

  @Roles('admin')
  @Put('salespeople/:userId/target')
  target(
    @CurrentUser() ctx: TenantContext,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: SalesTargetDto,
  ) {
    return this.team.target(ctx, userId, dto);
  }
}
