import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { minorUnitFactor } from '../common/currency-minor-units';
import { requestLanguage } from '../common/request-language';
import { say, withoutMarks } from '../common/shopper-text';
import type { CustomerContext } from '../customer-auth/customer-context';
import { DraftOrdersService } from '../draft-orders/draft-orders.service';
import { PublicService } from '../public/public.service';
import { shopNameIn } from '../translations/shop-name';
import { CompanyAlertsService } from './company-alerts.service';
import { CompanyChargesService } from './company-charges.service';
import {
  CompanyCoreService,
  inList,
  QUOTE_TOTAL,
  type ShopFacts,
} from './company-core.service';
import { INVOICE_COLUMNS, openOf } from './company-invoices.service';
import { openDeposits, orderStates } from './company-ledger';
import { CompanyMoneyService } from './company-money.service';
import { CompanyPapersService } from './company-papers.service';
import { cleanStrokes, type SentQuote, type Strokes } from './quote-content';
import { billOut, quoteView } from './quote-view';
import { QuotesService, type QuoteRow } from './quotes.service';
import type {
  PublicAcceptDto,
  PublicDeclineDto,
  PublicPayDto,
  PublicPriceDto,
  PublicQuestionDto,
  StatementDto,
} from './company-sales.dto';

const MAX_QUESTIONS = 20;
const TOKEN = /^[0-9a-f]{32}$/;

// What a customer reaches: the page of a quote and of an invoice, by a link only they
// have, and their company in the shop's own customer area. Nothing here shows cost,
// margin, other companies, or who works on it.
@Injectable()
export class CompanyPublicService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly publicService: PublicService,
    private readonly quotes: QuotesService,
    private readonly drafts: DraftOrdersService,
    private readonly papers: CompanyPapersService,
    private readonly charges: CompanyChargesService,
    private readonly money: CompanyMoneyService,
    private readonly alerts: CompanyAlertsService,
  ) {}

  private async shop(slug: string): Promise<ShopFacts> {
    const { id } = await this.publicService.resolveShopBySlug(slug);
    return this.core.assertOn(id);
  }

  private async shopOut(shop: ShopFacts) {
    return {
      name: await shopNameIn(
        (sql, params) => this.core.pool(sql, params),
        shop.id,
        shop.name,
        requestLanguage(),
      ),
      legalName: shop.legalName,
      trn: shop.trn,
      address: shop.address,
      email: shop.email,
      phone: shop.phone,
    };
  }

  // --------------------------------------------------------------- quote

  async quote(slug: string, token: string) {
    const shop = await this.shop(slug);
    return this.view(shop, await this.quotes.byToken(shop.id, token));
  }

  private async view(shop: ShopFacts, q: QuoteRow) {
    const state = this.quotes.stateOf(q, shop.today);
    const sent = await this.quotes.version(
      q,
      state === 'accepted' ? q.acceptedVersion! : q.version,
    );
    const events = await this.core.pool(
      `SELECT id, kind, version, byName, byUserId, text, signatureJson, choiceJson, createdAt FROM quoteevent
        WHERE quoteId = ? AND kind IN ('question', 'answer', 'accepted') ORDER BY id`,
      [q.id],
    );
    const yes =
      state === 'accepted'
        ? events.filter((e) => e.kind === 'accepted').pop()
        : undefined;
    const choice = yes?.choiceJson as
      { extras: string[]; bill: SentQuote['bill'] } | undefined;
    const bill = choice?.bill ?? sent.bill;
    const view = await quoteView(
      this.db,
      shop.id,
      sent,
      bill,
      requestLanguage(),
    );
    return {
      shop: await this.shopOut(shop),
      state: q.state === 'cancelled' ? 'cancelled' : state,
      version: q.version,
      quote: view,
      talk: events
        .filter((e) => e.kind !== 'accepted')
        .map((e) => ({
          id: e.id as number,
          fromShop: e.kind === 'answer',
          name: e.kind === 'answer' ? null : (e.byName as string | null),
          text: e.text as string,
          at: e.createdAt as Date,
        })),
      accepted: yes
        ? {
            name: yes.byName as string,
            version: yes.version as number,
            at: yes.createdAt as Date,
            extras: choice!.extras,
          }
        : null,
      pay: state === 'accepted' ? await this.payOptions(shop, q, sent) : null,
    };
  }

  // What can still be paid for the order of a quote.
  private async payOptions(shop: ShopFacts, q: QuoteRow, sent: SentQuote) {
    const orderId = await this.quotes.orderOf(shop.id, q.id);
    if (!orderId) return null;
    const [o] = await orderStates(this.core.pool, shop.id, q.companyId, [
      orderId,
    ]);
    if (!o) return null;
    const f = minorUnitFactor(o.currency);
    const [papers, deposits] = await Promise.all([
      this.core.pool(
        `SELECT DISTINCT i.* FROM companyinvoice i JOIN companyinvoiceline l ON l.invoiceId = i.id AND l.orderId = ?
          WHERE i.shopId = ? AND i.kind IN ('invoice', 'deposit') ORDER BY i.id`,
        [orderId, shop.id],
      ),
      openDeposits(this.core.pool, shop.id, { orderIds: [orderId] }),
    ]);
    const open = papers.reduce((n, i) => n + Math.round(openOf(i) * f), 0);
    const all =
      o.leftToInvoice - deposits.reduce((n, d) => n + d.net + d.tax, 0) + open;
    const asked = Math.round(this.quotes.deposit(sent, o.total / f) * f);
    const depositPaper = papers.find(
      (i) => i.kind === 'deposit' && openOf(i) > 0,
    );
    // The deposit is asked for once. After that there is only the rest.
    const deposit = depositPaper
      ? Math.round(openOf(depositPaper) * f)
      : papers.length
        ? 0
        : asked;
    return {
      currency: o.currency,
      orderNumber: o.number,
      open: Math.max(0, all) / f,
      // Together on an invoice with other orders: paid there.
      card:
        all > 0 &&
        !(await this.sharedPaper(shop.id, orderId)) &&
        (await this.charges.cardAvailable(shop, o.currency)),
      deposit: deposit > 0 && deposit < all ? deposit / f : null,
    };
  }

  private async sharedPaper(shopId: number, orderId: number) {
    const [r] = await this.core.pool(
      `SELECT 1 FROM companyinvoiceline a JOIN companyinvoiceline b ON b.invoiceId = a.invoiceId AND b.orderId <> a.orderId
         JOIN companyinvoice i ON i.id = a.invoiceId AND i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0
        WHERE a.orderId = ? AND a.shopId = ? LIMIT 1`,
      [orderId, shopId],
    );
    return Boolean(r);
  }

  // Said by the page itself, so a mail program that opens links does not count.
  async seen(slug: string, token: string, version: number) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    await this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET state = 'seen', seenAt = NOW(3), updatedAt = updatedAt WHERE id = ? AND shopId = ? AND version = ? AND state = 'sent'`,
        [q.id, shop.id, version],
      );
      if ((res as { affectedRows: number }).affectedRows === 1)
        await this.quotes.event(conn, q, 'seen');
    });
    return { ok: true };
  }

  private async open(slug: string, token: string, version: number) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    const state = this.quotes.stateOf(q, shop.today);
    if (state === 'expired')
      throw new ConflictException({
        statusCode: 409,
        code: 'quote_expired',
        message: 'This quote has expired. Ask the shop for a new one.',
      });
    if (q.version !== version || !['sent', 'seen'].includes(state))
      throw new ConflictException({
        statusCode: 409,
        code: 'quote_moved_on',
        message: 'This quote changed. Look at it again.',
      });
    return { shop, q };
  }

  async priceWith(slug: string, token: string, dto: PublicPriceDto) {
    const { q } = await this.open(slug, token, dto.version);
    const sent = await this.quotes.version(q);
    return billOut(
      sent,
      await this.quotes.priceSent(q, sent, [...new Set(dto.extras)]),
    );
  }

  async accept(slug: string, token: string, dto: PublicAcceptDto) {
    const { shop, q } = await this.open(slug, token, dto.version);
    const name = dto.name.trim();
    const typed = dto.typed?.trim() || null;
    const drawn = dto.drawn ? cleanStrokes(dto.drawn) : null;
    if (!name) throw new BadRequestException('Enter your name');
    if (Boolean(typed) === Boolean(dto.drawn) || (dto.drawn && !drawn))
      throw new BadRequestException('Sign by drawing or typing your name');
    const { eventId } = await this.quotes.accept(
      q,
      {
        extras: dto.extras,
        total: dto.total,
        name,
        signature: drawn ? { drawn } : { typed: typed! },
        byUserId: null,
        note: null,
      },
      shop.today,
    );
    const now = await this.quotes.byToken(shop.id, token);
    let problem: string | null = null;
    try {
      await this.quotes.toOrder(
        {
          ...(await this.drafts.systemContext(shop.id, null)),
          systemActorLabel: 'customer (accepted quote)',
        },
        now,
        // A date that is full or a low stock is for the shop to solve, not a reason to
        // tell a customer that their yes did not count.
        {},
      );
    } catch (err) {
      problem =
        err instanceof HttpException
          ? err.message
          : 'The order could not be made.';
    }
    await this.alerts
      .quote(shop, now, 'accepted', eventId, null, problem)
      .catch(() => undefined);
    return this.view(shop, await this.quotes.byToken(shop.id, token));
  }

  async decline(slug: string, token: string, dto: PublicDeclineDto) {
    const { shop, q } = await this.open(slug, token, dto.version);
    const reason = dto.reason?.trim() || null;
    const id = await this.quotes.decline(q, dto.name?.trim() || null, reason);
    await this.alerts
      .quote(shop, q, 'declined', id, reason)
      .catch(() => undefined);
    return this.view(shop, await this.quotes.byToken(shop.id, token));
  }

  async ask(slug: string, token: string, dto: PublicQuestionDto) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    if (q.state === 'cancelled')
      throw new ConflictException('This quote was cancelled');
    const [n] = await this.core.pool(
      `SELECT COUNT(*) AS n FROM quoteevent WHERE quoteId = ? AND kind = 'question'`,
      [q.id],
    );
    if (Number(n.n) >= MAX_QUESTIONS)
      throw new ConflictException('Please call or write to the shop');
    const text = dto.text.trim();
    const name = dto.name.trim();
    if (!text || !name) throw new BadRequestException('Enter your question');
    const id = await this.db.transaction((conn) =>
      this.quotes.event(conn, q, 'question', { byName: name, text }),
    );
    await this.alerts
      .quote(shop, q, 'question', id, text)
      .catch(() => undefined);
    return this.view(shop, q);
  }

  async quotePdf(slug: string, token: string) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    return this.quotePaper(shop, q, requestLanguage());
  }

  // The version that was sent, with the signature once there is one.
  async quotePaper(shop: ShopFacts, q: QuoteRow, language: 'en' | 'ar') {
    const yes =
      q.state === 'accepted'
        ? (
            await this.core.pool(
              `SELECT byName, version, signatureJson, choiceJson, createdAt FROM quoteevent WHERE quoteId = ? AND kind = 'accepted' ORDER BY id DESC LIMIT 1`,
              [q.id],
            )
          )[0]
        : undefined;
    const sent = await this.quotes.version(q, q.acceptedVersion ?? q.version);
    if (!yes) return this.papers.quote(shop, sent, language);
    const { extras, bill } = yes.choiceJson as {
      extras: string[];
      bill: SentQuote['bill'];
    };
    return this.papers.quote(shop, sent, language, {
      accepted: {
        extras,
        bill: billOut(sent, bill),
        name: yes.byName as string,
        version: yes.version as number,
        on: new Intl.DateTimeFormat(
          language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB',
          {
            dateStyle: 'long',
            timeStyle: 'short',
            timeZone: shop.timezone,
          },
        ).format(yes.createdAt as Date),
        drawn: (yes.signatureJson as { drawn?: Strokes } | null)?.drawn ?? null,
      },
    });
  }

  async payQuote(slug: string, token: string, dto: PublicPayDto) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    if (q.state !== 'accepted')
      throw new ConflictException('Accept the quote first');
    const sent = await this.quotes.version(q, q.acceptedVersion!);
    const pay = await this.payOptions(shop, q, sent);
    if (!pay)
      throw new ConflictException(
        'The shop is still preparing your order. Please try again later.',
      );
    const amount = dto.what === 'deposit' ? pay.deposit : pay.open;
    if (!amount) return { alreadyPaid: true as const };
    const t = say(requestLanguage());
    return this.charges.start({
      shop,
      companyId: q.companyId,
      subject: { what: dto.what, quoteId: q.id },
      amount,
      currency: pay.currency,
      label: withoutMarks(
        dto.what === 'deposit'
          ? t('Deposit for quote {number}', { number: q.number })
          : t('Quote {number}', { number: q.number }),
      ),
      customerName: sent.parties.person?.name ?? sent.parties.company.name,
      customerEmail: sent.parties.person?.email ?? null,
      back: `/quote/${q.token!}`,
    });
  }

  async checkQuote(slug: string, token: string) {
    const shop = await this.shop(slug);
    const q = await this.quotes.byToken(shop.id, token);
    const waiting = await this.charges.check(shop.id, q.companyId, {
      what: 'all',
      quoteId: q.id,
    });
    return { ...(await this.view(shop, q)), waiting };
  }

  // ------------------------------------------------------------- invoice

  private async invoiceRow(shopId: number, token: string) {
    const [i] = TOKEN.test(token)
      ? await this.core.pool(
          `SELECT ${INVOICE_COLUMNS} FROM companyinvoice i WHERE i.token = ? AND i.shopId = ?`,
          [token, shopId],
        )
      : [];
    if (!i) throw new NotFoundException('Invoice not found');
    return i;
  }

  async invoice(slug: string, token: string) {
    const shop = await this.shop(slug);
    const row = await this.invoiceRow(shop.id, token);
    const { i, lines, parties } = await this.papers.invoiceData(
      shop.id,
      row.id as number,
    );
    const language = requestLanguage();
    const t = say(language);
    const names = await this.papers.lineNames(shop.id, lines, language);
    const open = openOf(i);
    const currency = i.currency as string;
    return {
      shop: {
        ...parties.shop,
        name: (await this.shopOut(shop)).name,
      },
      company: parties.company,
      person: parties.person?.name ?? null,
      kind: i.kind as string,
      title: t(this.papers.title(i.kind as string, parties.shop.trn)),
      number: i.number as string,
      ofNumber: i.ofNumber as string | null,
      issuedOn: i.issuedOn as string,
      dueOn: i.dueOn as string | null,
      late: open > 0 && i.dueOn !== null && (i.dueOn as string) < shop.today,
      poNumber: i.poNumber as string | null,
      note: i.note as string | null,
      currency,
      lines: lines.map((l, n) => ({
        name: names[n].name,
        detail: names[n].detail,
        quantity: l.quantity as number | null,
        net: Number(l.netAmount),
        taxRate: l.taxRate === null ? null : Number(l.taxRate),
        tax: Number(l.taxAmount),
        total: Number(l.total),
      })),
      net: Number(i.netAmount),
      tax: Number(i.taxAmount),
      total: Number(i.total),
      paid: Number(i.paidAmount),
      credited: Number(i.creditedAmount),
      open,
      bankDetails: open > 0 ? parties.bankDetails : null,
      card: open > 0 && (await this.charges.cardAvailable(shop, currency)),
    };
  }

  async invoicePdf(slug: string, token: string) {
    const shop = await this.shop(slug);
    const i = await this.invoiceRow(shop.id, token);
    return this.papers.invoice(shop.id, i.id as number, requestLanguage());
  }

  async payInvoice(slug: string, token: string) {
    const shop = await this.shop(slug);
    const i = await this.invoiceRow(shop.id, token);
    return this.payInvoices(
      shop,
      i.companyId as number,
      [i.id as number],
      `/company-invoice/${token}`,
    );
  }

  async checkInvoice(slug: string, token: string) {
    const shop = await this.shop(slug);
    const i = await this.invoiceRow(shop.id, token);
    const waiting = await this.charges.check(shop.id, i.companyId as number, {
      what: 'invoices',
      invoiceIds: [i.id as number],
    });
    return { ...(await this.invoice(slug, token)), waiting };
  }

  private async payInvoices(
    shop: ShopFacts,
    companyId: number,
    ids: number[],
    back: string,
  ) {
    const rows = await this.core.pool(
      `SELECT * FROM companyinvoice WHERE shopId = ? AND companyId = ? AND id IN (${inList(ids)}) ORDER BY dueOn, id`,
      [shop.id, companyId, ...ids],
    );
    if (rows.length !== new Set(ids).size)
      throw new NotFoundException('Invoice not found');
    const open = rows.filter((i) => openOf(i) > 0);
    if (!open.length) return { alreadyPaid: true as const };
    const currency = open[0].currency as string;
    if (open.some((i) => i.currency !== currency))
      throw new BadRequestException(
        'These invoices are in different currencies. Pay them one by one.',
      );
    const f = minorUnitFactor(currency);
    const amount = open.reduce((n, i) => n + Math.round(openOf(i) * f), 0) / f;
    const company = await this.core.company(shop.id, companyId);
    const t = say(requestLanguage());
    return this.charges.start({
      shop,
      companyId,
      subject: {
        what: 'invoices',
        invoiceIds: open.map((i) => i.id as number),
      },
      amount,
      currency,
      label: withoutMarks(
        t('Invoice {number}', {
          number: open.map((i) => i.number as string).join(', '),
        }),
      ),
      customerName: company.name as string,
      customerEmail: company.email as string | null,
      back,
    });
  }

  // ------------------------------------------------------- customer area

  private async member(
    shop: ShopFacts,
    ctx: CustomerContext,
    companyId: number,
  ) {
    const [p] =
      ctx.shopId === shop.id
        ? await this.core.pool(
            `SELECT p.id, p.seesMoney, c.name, c.id AS companyId FROM companyperson p JOIN company c ON c.id = p.companyId
              WHERE p.customerId = ? AND p.companyId = ? AND p.shopId = ? AND c.archivedAt IS NULL`,
            [ctx.customerId, companyId, shop.id],
          )
        : [];
    if (!p) throw new NotFoundException('Company not found');
    return {
      personId: p.id as number,
      name: p.name as string,
      seesMoney: Boolean(p.seesMoney),
    };
  }

  // Empty for almost everybody, and for a shop without company sales.
  async companies(slug: string, ctx: CustomerContext) {
    const { id } = await this.publicService.resolveShopBySlug(slug);
    if (ctx.shopId !== id || !(await this.core.isOn(id))) return [];
    const rows = await this.core.pool(
      `SELECT c.id, c.name FROM companyperson p JOIN company c ON c.id = p.companyId
        WHERE p.customerId = ? AND p.shopId = ? AND c.archivedAt IS NULL ORDER BY c.name`,
      [ctx.customerId, id],
    );
    return rows.map((r) => ({ id: r.id as number, name: r.name as string }));
  }

  async company(slug: string, ctx: CustomerContext, companyId: number) {
    const shop = await this.shop(slug);
    const me = await this.member(shop, ctx, companyId);
    const [quotes, orders, invoices] = await Promise.all([
      this.core.pool(
        `SELECT q.number, q.title, q.state, q.token, DATE_FORMAT(q.validUntil, '%Y-%m-%d') AS validUntil, ${QUOTE_TOTAL} AS total, v.currency
           FROM quote q JOIN quoteversion v ON v.quoteId = q.id AND v.version = COALESCE(q.acceptedVersion, q.version)
          WHERE q.shopId = ? AND q.companyId = ? AND q.version > 0 AND q.state <> 'cancelled'${me.seesMoney ? '' : ' AND q.personId = ?'}
          ORDER BY q.id DESC LIMIT 50`,
        [shop.id, companyId, ...(me.seesMoney ? [] : [me.personId])],
      ),
      this.core.pool(
        `SELECT o.shopOrderNumber, o.status, o.total, o.currency, o.trackingToken, DATE_FORMAT(COALESCE(o.deliveryDate, o.createdAt), '%Y-%m-%d') AS day, co.poNumber
           FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
          WHERE co.shopId = ? AND co.companyId = ?${me.seesMoney ? '' : ' AND co.personId = ?'} ORDER BY o.id DESC LIMIT 50`,
        [shop.id, companyId, ...(me.seesMoney ? [] : [me.personId])],
      ),
      me.seesMoney
        ? this.core.pool(
            `SELECT ${INVOICE_COLUMNS} FROM companyinvoice i WHERE i.shopId = ? AND i.companyId = ? ORDER BY i.id DESC LIMIT 100`,
            [shop.id, companyId],
          )
        : ([] as RowDataPacket[]),
    ]);
    const owed = new Map<string, number>();
    if (me.seesMoney)
      for (const r of await this.core.pool(
        `SELECT currency, SUM(total - paidAmount - creditedAmount) AS open FROM companyinvoice
          WHERE shopId = ? AND companyId = ? AND kind IN ('invoice', 'deposit') GROUP BY currency`,
        [shop.id, companyId],
      ))
        if (Number(r.open) > 0) owed.set(r.currency as string, Number(r.open));
    return {
      id: companyId,
      name: me.name,
      seesMoney: me.seesMoney,
      today: shop.today,
      card:
        me.seesMoney && (await this.charges.cardAvailable(shop, shop.currency)),
      currency: shop.currency,
      owed: [...owed].map(([currency, amount]) => ({ currency, amount })),
      quotes: quotes.map((q) => ({
        number: q.number as string,
        title: q.title as string | null,
        state: this.quotes.stateOf(q as QuoteRow, shop.today),
        token: q.token as string,
        validUntil: q.validUntil as string,
        total: Number(q.total),
        currency: q.currency as string,
      })),
      orders: orders.map((o) => ({
        number: o.shopOrderNumber as number,
        status: o.status as string,
        total: Number(o.total),
        currency: o.currency as string,
        day: o.day as string,
        poNumber: o.poNumber as string | null,
        trackingToken: o.trackingToken as string,
      })),
      invoices: invoices.map((i) => ({
        id: i.id as number,
        kind: i.kind as string,
        number: i.number as string,
        token: i.token as string,
        issuedOn: i.issuedOn as string,
        dueOn: i.dueOn as string | null,
        total: Number(i.total),
        open: openOf(i),
        currency: i.currency as string,
      })),
    };
  }

  async statementPdf(
    slug: string,
    ctx: CustomerContext,
    companyId: number,
    dto: StatementDto,
  ) {
    const shop = await this.shop(slug);
    if (!(await this.member(shop, ctx, companyId)).seesMoney)
      throw new NotFoundException('Company not found');
    return this.papers.statement(shop.id, companyId, dto);
  }

  async payMine(
    slug: string,
    ctx: CustomerContext,
    companyId: number,
    ids: number[],
  ) {
    const shop = await this.shop(slug);
    if (!(await this.member(shop, ctx, companyId)).seesMoney)
      throw new NotFoundException('Company not found');
    return this.payInvoices(
      shop,
      companyId,
      ids,
      `/account/companies/${companyId}`,
    );
  }

  async checkMine(slug: string, ctx: CustomerContext, companyId: number) {
    const shop = await this.shop(slug);
    const me = await this.member(shop, ctx, companyId);
    let waiting = false;
    if (me.seesMoney) {
      const open = await this.core.pool(
        `SELECT id FROM companyinvoice WHERE shopId = ? AND companyId = ? AND kind IN ('invoice', 'deposit') AND total - paidAmount - creditedAmount > 0`,
        [shop.id, companyId],
      );
      waiting = await this.charges.check(shop.id, companyId, {
        what: 'invoices',
        invoiceIds: open.map((r) => r.id as number),
      });
    }
    return { ...(await this.company(slug, ctx, companyId)), waiting };
  }
}
