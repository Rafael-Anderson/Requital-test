import { BadRequestException, Injectable } from '@nestjs/common';
import type { TenantContext } from '../common/tenant-context';
import { StorageService } from '../storage/storage.service';
import { CompanyCoreService } from './company-core.service';
import { CompanyInvoicesService } from './company-invoices.service';
import { CompanyPapersService } from './company-papers.service';
import { CompanyPublicService } from './company-public.service';
import type { SentQuote } from './quote-content';
import { QuotesService } from './quotes.service';
import type {
  SendMailDto,
  SendQuoteDto,
  SendStatementDto,
  StatementDto,
} from './company-sales.dto';

// Staff printing and sending the papers of company sales.
@Injectable()
export class CompanyOfficeService {
  constructor(
    private readonly core: CompanyCoreService,
    private readonly quotes: QuotesService,
    private readonly invoices: CompanyInvoicesService,
    private readonly papers: CompanyPapersService,
    private readonly pages: CompanyPublicService,
    private readonly storage: StorageService,
  ) {}

  async photo(ctx: TenantContext, file?: Express.Multer.File) {
    await this.core.assertOn(ctx.shopId);
    if (!file) throw new BadRequestException('Choose a photo');
    return this.storage.uploadImage(ctx.shopId, 'quotes', file);
  }

  // What was sent, or what staff are working on with a line that says so.
  async quotePdf(ctx: TenantContext, id: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    const q = await this.quotes.row(ctx, id);
    const company = await this.core.company(ctx.shopId, q.companyId);
    const language = this.quotes.language(shop, company);
    if (q.version > 0 && (!q.isChanged || q.state === 'accepted'))
      return this.pages.quotePaper(shop, q, language);
    const p = await this.quotes.price(
      ctx,
      shop,
      q.contentJson,
      q.companyId,
      q.outletId,
      [],
    );
    if (!p.bill || p.bill.total === null)
      throw new BadRequestException(p.error ?? 'This could not be priced');
    const person = await this.core.person(ctx.shopId, q.companyId, q.personId);
    const sent: SentQuote = {
      v: 1,
      number: q.number,
      title: q.title,
      validUntil: q.validUntil,
      content: p.content,
      bill: p.bill,
      parties: {
        company: {
          name: company.name as string,
          legalName: company.legalName as string | null,
          trn: company.trn as string | null,
          address: company.address as string | null,
        },
        person: person && {
          name: person.name as string,
          email: null,
          phone: null,
        },
      },
      language,
    };
    return this.papers.quote(shop, sent, language, { draft: true });
  }

  async sendQuote(ctx: TenantContext, id: number, dto: SendQuoteDto) {
    const email = dto.email?.trim().toLowerCase() || null;
    await this.quotes.send(ctx, id, email);
    if (email)
      await this.papers.queue(ctx.shopId, {
        paper: 'quote',
        id,
        email,
        message: dto.message ?? null,
        why: 'sent',
      });
    return this.quotes.get(ctx, id);
  }

  // The answer is on the customer's page, and goes to them by email when we have one.
  async answer(ctx: TenantContext, id: number, text: string) {
    const quote = await this.quotes.answer(ctx, id, text);
    const email = quote.person?.email ?? quote.company.email;
    if (email)
      await this.papers.queue(ctx.shopId, {
        paper: 'quote',
        id,
        email,
        message: text,
        why: 'answer',
      });
    return quote;
  }

  async invoicePdf(ctx: TenantContext, id: number) {
    await this.core.assertMoney(ctx);
    return this.papers.invoice(ctx.shopId, id);
  }

  async sendInvoice(ctx: TenantContext, id: number, dto: SendMailDto) {
    await this.core.assertMoney(ctx);
    await this.invoices.row(ctx.shopId, id);
    await this.papers.queue(ctx.shopId, {
      paper: 'invoice',
      id,
      email: dto.email.trim().toLowerCase(),
      message: dto.message ?? null,
      why: 'sent',
    });
    return { queued: true as const };
  }

  async statementPdf(ctx: TenantContext, companyId: number, dto: StatementDto) {
    await this.core.assertMoney(ctx);
    return this.papers.statement(ctx.shopId, companyId, dto);
  }

  async sendStatement(
    ctx: TenantContext,
    companyId: number,
    dto: SendStatementDto,
  ) {
    // Wrong days are said now, not in a job.
    await this.statementPdf(ctx, companyId, dto);
    await this.papers.queue(ctx.shopId, {
      paper: 'statement',
      id: companyId,
      email: dto.email.trim().toLowerCase(),
      message: dto.message ?? null,
      why: 'sent',
      from: dto.from,
      to: dto.to,
      currency: dto.currency,
    });
    return { queued: true as const };
  }
}
