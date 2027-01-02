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
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { createImageUploadOptions } from '../common/image-upload.config';
import type { TenantContext } from '../common/tenant-context';
import { BookStartService } from './book-start.service';
import { BookViewService } from './book-view.service';
import { BookWorkerService } from './book-worker.service';
import {
  AccountDto,
  AssetDto,
  ChoiceDto,
  CostOfItemDto,
  EntryDto,
  ExpenseDto,
  LabelDto,
  LabelLinkDto,
  ListDto,
  LoanDto,
  LoanPaymentDto,
  LockDto,
  MoveDto,
  OpeningDto,
  PaidBackDto,
  PaperDto,
  RateDto,
  ReasonDto,
  RepeatingDto,
  ReverseDto,
  SellAssetDto,
  SpreadDto,
  StartDto,
  StartDayDto,
} from './books.dto';
import { CostsService } from './costs.service';
import { LedgerService } from './ledger.service';

// The money of the whole shop, so nobody who only sees one branch comes in here.
@Roles('admin', 'manager')
@Controller('books')
export class BooksController {
  constructor(
    private readonly startOf: BookStartService,
    private readonly view: BookViewService,
    private readonly costs: CostsService,
    private readonly ledger: LedgerService,
    private readonly worker: BookWorkerService,
  ) {}

  // What a person just did should be in the figures when they look again. If it takes longer
  // the job goes on by itself.
  private async after<T>(ctx: TenantContext, done: Promise<T>): Promise<T> {
    const out = await done;
    await this.worker.soon(ctx.shopId);
    return out;
  }

  // ---- the start ----

  @Get('state')
  state(@CurrentUser() ctx: TenantContext) {
    return this.startOf.state(ctx);
  }

  @Roles('admin')
  @Get('start/suggest')
  suggest(@CurrentUser() ctx: TenantContext, @Query() q: StartDayDto) {
    return this.startOf.suggest(ctx, q.startDate);
  }

  @Roles('admin')
  @HttpCode(200)
  @Post('start/preview')
  preview(@CurrentUser() ctx: TenantContext, @Body() dto: OpeningDto) {
    return this.startOf.preview(ctx, dto);
  }

  @Roles('admin')
  @HttpCode(200)
  @Post('start')
  start(@CurrentUser() ctx: TenantContext, @Body() dto: StartDto) {
    return this.after(ctx, this.startOf.start(ctx, dto));
  }

  @Roles('admin')
  @Put('opening')
  opening(@CurrentUser() ctx: TenantContext, @Body() dto: OpeningDto) {
    return this.after(ctx, this.startOf.change(ctx, dto));
  }

  // ---- what the books say ----

  @Get('overview')
  overview(@CurrentUser() ctx: TenantContext) {
    return this.view.overview(ctx);
  }

  @Get('owed-to-you')
  owedToYou(@CurrentUser() ctx: TenantContext) {
    return this.view.owedToYou(ctx);
  }

  @Get('you-owe')
  youOwe(@CurrentUser() ctx: TenantContext) {
    return this.view.youOwe(ctx);
  }

  @Get('results')
  results(@CurrentUser() ctx: TenantContext, @Query() q: ListDto) {
    return this.view.results(ctx, q);
  }

  @Get('look')
  look(@CurrentUser() ctx: TenantContext) {
    return this.view.look(ctx);
  }

  @HttpCode(200)
  @Post('look/:id/again')
  tryAgain(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.after(ctx, this.ledger.tryAgain(ctx, id));
  }

  @HttpCode(200)
  @Post('look/answer')
  choose(@CurrentUser() ctx: TenantContext, @Body() dto: ChoiceDto) {
    return this.after(ctx, this.ledger.choose(ctx, dto));
  }

  @HttpCode(200)
  @Post('look/cost')
  setCost(@CurrentUser() ctx: TenantContext, @Body() dto: CostOfItemDto) {
    return this.after(ctx, this.ledger.setCost(ctx, dto));
  }

  @HttpCode(200)
  @Post('look/stock/:ingredientId')
  fixStock(
    @CurrentUser() ctx: TenantContext,
    @Param('ingredientId', ParseIntPipe) id: number,
  ) {
    return this.after(ctx, this.ledger.fixStock(ctx, id));
  }

  // ---- expenses ----

  @Get('expenses')
  expenses(@CurrentUser() ctx: TenantContext, @Query() q: ListDto) {
    return this.costs.expenses(ctx, q);
  }

  @Post('expenses')
  addExpense(@CurrentUser() ctx: TenantContext, @Body() dto: ExpenseDto) {
    return this.after(ctx, this.costs.addExpense(ctx, dto));
  }

  @Get('expenses/:id')
  expense(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.costs.expense(ctx, id);
  }

  @HttpCode(200)
  @Post('expenses/:id/confirm')
  confirmExpense(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ExpenseDto,
  ) {
    return this.after(ctx, this.costs.confirmExpense(ctx, id, dto));
  }

  @HttpCode(200)
  @Post('expenses/:id/paid-back')
  paidBack(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PaidBackDto,
  ) {
    return this.after(ctx, this.costs.paidBack(ctx, id, dto));
  }

  @HttpCode(200)
  @Post('expenses/:id/take-back')
  voidExpense(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.after(
      ctx,
      this.costs.voidRow(ctx, 'expense', 'expense', id, dto.reason),
    );
  }

  @HttpCode(200)
  @Post('expenses/:id/file')
  @UseInterceptors(FileInterceptor('file', createImageUploadOptions()))
  saveFile(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Choose a file');
    return this.costs.saveFile(ctx, id, file);
  }

  // Behind the staff sign-in, never cached, never opened as a page of its own.
  @Get('expenses/:id/file')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async file(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const f = await this.costs.file(ctx, id);
    return new StreamableFile(f.bytes, { type: f.type });
  }

  @Get('repeating')
  repeating(@CurrentUser() ctx: TenantContext) {
    return this.costs.repeating(ctx);
  }

  @Post('repeating')
  addRepeating(@CurrentUser() ctx: TenantContext, @Body() dto: RepeatingDto) {
    return this.costs.addRepeating(ctx, dto);
  }

  @HttpCode(200)
  @Post('repeating/:id/stop')
  stopRepeating(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.costs.stopRepeating(ctx, id);
  }

  // ---- over months, things you own, loans ----

  @Get('spread')
  spreads(@CurrentUser() ctx: TenantContext) {
    return this.costs.spreads(ctx);
  }

  @Post('spread')
  addSpread(@CurrentUser() ctx: TenantContext, @Body() dto: SpreadDto) {
    return this.after(ctx, this.costs.addSpread(ctx, dto));
  }

  @HttpCode(200)
  @Post('spread/:id/take-back')
  voidSpread(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.after(
      ctx,
      this.costs.voidRow(ctx, 'spreadcost', 'spread', id, null),
    );
  }

  @Get('assets')
  assets(@CurrentUser() ctx: TenantContext) {
    return this.costs.assets(ctx);
  }

  @Post('assets')
  addAsset(@CurrentUser() ctx: TenantContext, @Body() dto: AssetDto) {
    return this.after(ctx, this.costs.addAsset(ctx, dto));
  }

  @HttpCode(200)
  @Post('assets/:id/sell')
  sellAsset(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SellAssetDto,
  ) {
    return this.after(ctx, this.costs.sellAsset(ctx, id, dto));
  }

  @HttpCode(200)
  @Post('assets/:id/take-back')
  voidAsset(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.after(ctx, this.costs.voidRow(ctx, 'asset', 'asset', id, null));
  }

  @Get('loans')
  loans(@CurrentUser() ctx: TenantContext) {
    return this.costs.loans(ctx);
  }

  @Post('loans')
  addLoan(@CurrentUser() ctx: TenantContext, @Body() dto: LoanDto) {
    return this.after(ctx, this.costs.addLoan(ctx, dto));
  }

  @Post('loans/:id/payments')
  payLoan(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LoanPaymentDto,
  ) {
    return this.after(ctx, this.costs.payLoan(ctx, id, dto));
  }

  @HttpCode(200)
  @Post('loans/:id/take-back')
  voidLoan(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.after(ctx, this.costs.voidLoan(ctx, id));
  }

  @HttpCode(200)
  @Post('loan-payments/:id/take-back')
  voidLoanPayment(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.after(
      ctx,
      this.costs.voidRow(ctx, 'loanpayment', 'loanpayment', id, null),
    );
  }

  // ---- money that moved ----

  @Get('moves')
  moves(@CurrentUser() ctx: TenantContext, @Query() q: ListDto) {
    return this.ledger.moves(ctx, q);
  }

  @Post('moves')
  addMove(@CurrentUser() ctx: TenantContext, @Body() dto: MoveDto) {
    return this.after(ctx, this.ledger.addMove(ctx, dto));
  }

  @HttpCode(200)
  @Post('moves/:id/take-back')
  voidMove(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.after(
      ctx,
      this.costs.voidRow(ctx, 'moneymove', 'moneymove', id, dto.reason),
    );
  }

  // ---- labels ----

  @Get('labels')
  labels(@CurrentUser() ctx: TenantContext) {
    return this.ledger.labels(ctx);
  }

  @Post('labels')
  addLabel(@CurrentUser() ctx: TenantContext, @Body() dto: LabelDto) {
    return this.ledger.saveLabel(ctx, dto);
  }

  @HttpCode(200)
  @Post('labels/link')
  linkLabel(@CurrentUser() ctx: TenantContext, @Body() dto: LabelLinkDto) {
    return this.after(ctx, this.ledger.linkLabel(ctx, dto));
  }

  @Get('labels/link')
  labelOf(@CurrentUser() ctx: TenantContext, @Query() q: PaperDto) {
    return this.ledger.labelOf(ctx, q);
  }

  @Put('labels/:id')
  saveLabel(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: LabelDto,
  ) {
    return this.ledger.saveLabel(ctx, dto, id);
  }

  @Delete('labels/:id')
  archiveLabel(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ledger.archiveLabel(ctx, id);
  }

  // ---- for the accountant ----

  @Get('accounts')
  accounts(@CurrentUser() ctx: TenantContext, @Query() q: ListDto) {
    return this.view.accounts(ctx, q);
  }

  @Roles('admin')
  @Post('accounts')
  addAccount(@CurrentUser() ctx: TenantContext, @Body() dto: AccountDto) {
    return this.ledger.saveAccount(ctx, dto);
  }

  @Roles('admin')
  @Put('accounts/:id')
  saveAccount(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountDto,
  ) {
    return this.ledger.saveAccount(ctx, dto, id);
  }

  @Get('entries')
  entries(@CurrentUser() ctx: TenantContext, @Query() q: ListDto) {
    return this.view.entries(ctx, q);
  }

  @Get('entries/:id')
  entry(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.view.entry(ctx, id);
  }

  @Roles('admin')
  @Post('entries')
  addEntry(@CurrentUser() ctx: TenantContext, @Body() dto: EntryDto) {
    return this.ledger.addEntry(ctx, dto);
  }

  @Roles('admin')
  @Post('entries/:id/reverse')
  reverse(
    @CurrentUser() ctx: TenantContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReverseDto,
  ) {
    return this.ledger.reverse(ctx, id, dto);
  }

  @Get('rates')
  rates(@CurrentUser() ctx: TenantContext) {
    return this.ledger.rates(ctx);
  }

  @Roles('admin')
  @Post('rates')
  saveRate(@CurrentUser() ctx: TenantContext, @Body() dto: RateDto) {
    return this.after(ctx, this.ledger.saveRate(ctx, dto));
  }

  @Roles('admin')
  @HttpCode(200)
  @Post('lock')
  lock(@CurrentUser() ctx: TenantContext, @Body() dto: LockDto) {
    return this.after(ctx, this.ledger.lock(ctx, dto));
  }
}
