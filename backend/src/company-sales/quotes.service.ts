import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { isDuplicateKeyError } from '../database/mysql-errors';
import { AuditLogService } from '../audit-log/audit-log.service';
import { roundMoney } from '../common/currency-minor-units';
import { createLogger } from '../common/logging/logger';
import { isOutletPinned, resolveOutletFilter } from '../common/outlet-scope';
import { storefrontUrl } from '../common/storefront-url';
import { languageFor } from '../common/shopper-text';
import type { ShopperLanguage } from '../common/request-language';
import type { TenantContext } from '../common/tenant-context';
import {
  DraftPricingService,
  sameMoney,
  type Bill,
} from '../draft-orders/draft-pricing.service';
import { DraftOrdersService } from '../draft-orders/draft-orders.service';
import { listPrice } from '../pos/pos-bill';
import { PosPriceListsService } from '../pos/pos-price-lists.service';
import { ProductsService } from '../products/products.service';
import { RegionsService } from '../regions/regions.service';
import { StorageService } from '../storage/storage.service';
import { assertDays } from '../buying/buying-catalogue.service';
import { addDays } from './company-rules';
import {
  CompanyCoreService,
  inList,
  QUOTE_TOTAL,
  type ShopFacts,
} from './company-core.service';
import { CompanyLimitsService } from './company-limits.service';
import {
  depositAmount,
  draftFields,
  itemsOf,
  TEMPLATE_CONTENT,
  unitPrice,
  type QuoteContent,
  type QuoteLine,
  type SentQuote,
} from './quote-content';
import { QUOTE_STARTER_KEYS, QUOTE_STARTERS } from './quote-starters';
import type {
  ListQuotesDto,
  NewQuoteDto,
  QuoteDeliveryDto,
  QuoteDto,
  QuoteTemplateDto,
  StaffAcceptDto,
} from './company-sales.dto';

const logger = createLogger('Quotes');
const PAGE = 30;
const LIVE = ['sent', 'seen'];

export interface QuoteRow extends RowDataPacket {
  id: number;
  shopId: number;
  companyId: number;
  personId: number | null;
  draftOrderId: number;
  number: string;
  title: string | null;
  state: string;
  version: number;
  isChanged: number;
  token: string | null;
  validUntil: string;
  salespersonUserId: number | null;
  contentJson: QuoteContent;
  orderProblem: string | null;
  acceptedVersion: number | null;
  outletId: number;
  updatedAt: Date;
}

// The columns a quote is read with: the day as it stands in the row, and its branch.
const COLUMNS = `q.*, DATE_FORMAT(q.validUntil, '%Y-%m-%d') AS validUntil, d.outletId`;

export interface Acceptance {
  extras: string[];
  // What they saw. Another figure means the page is old.
  total: number;
  name: string;
  signature: { typed: string } | { drawn: [number, number][][] } | null;
  byUserId: number | null;
  note: string | null;
}

// Quotes: built by staff, sent as a frozen version, decided by the customer (or by staff
// for them), and turned into one normal order by the path every custom order takes.
// The photos somebody added: the gallery and those of typed items. A product brings its own.
const photosIn = (c: QuoteContent) => [
  ...c.photos,
  ...c.lines.flatMap((l) => (l.photo && !l.productId ? [l.photo] : [])),
];

@Injectable()
export class QuotesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly limits: CompanyLimitsService,
    private readonly drafts: DraftOrdersService,
    private readonly pricing: DraftPricingService,
    private readonly products: ProductsService,
    private readonly priceLists: PosPriceListsService,
    private readonly regions: RegionsService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
  ) {}

  // --------------------------------------------------------------- reading

  async row(ctx: TenantContext, id: number): Promise<QuoteRow> {
    const outletId = resolveOutletFilter(ctx);
    const [q] = await this.core.pool(
      `SELECT ${COLUMNS} FROM quote q JOIN draftorder d ON d.id = q.draftOrderId
        WHERE q.id = ? AND q.shopId = ?${outletId === undefined ? '' : ' AND d.outletId = ?'}`,
      [id, ctx.shopId, ...(outletId === undefined ? [] : [outletId])],
    );
    if (!q) throw new NotFoundException('Quote not found');
    return q as QuoteRow;
  }

  async byToken(shopId: number, token: string): Promise<QuoteRow> {
    const [q] = /^[0-9a-f]{32}$/.test(token)
      ? await this.core.pool(
          `SELECT ${COLUMNS} FROM quote q JOIN draftorder d ON d.id = q.draftOrderId
            WHERE q.token = ? AND q.shopId = ? AND q.version > 0`,
          [token, shopId],
        )
      : [];
    if (!q) throw new NotFoundException('Quote not found');
    return q as QuoteRow;
  }

  async version(q: QuoteRow, version = q.version): Promise<SentQuote> {
    const [r] = await this.core.pool(
      `SELECT contentJson FROM quoteversion WHERE quoteId = ? AND version = ?`,
      [q.id, version],
    );
    if (!r) throw new NotFoundException('Quote not found');
    return r.contentJson as SentQuote;
  }

  // An open quote after its last day is over, whether or not the nightly job has been.
  stateOf(q: Pick<QuoteRow, 'state' | 'validUntil'>, today: string): string {
    return LIVE.includes(q.state) && q.validUntil < today ? 'expired' : q.state;
  }

  async list(ctx: TenantContext, query: ListQuotesDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const outletId = resolveOutletFilter(ctx, query.outletId);
    const where = ['q.shopId = ?'];
    const params: unknown[] = [ctx.shopId];
    const add = (sql: string, ...values: unknown[]) => {
      where.push(sql);
      params.push(...values);
    };
    if (outletId !== undefined) add('d.outletId = ?', outletId);
    if (query.companyId) add('q.companyId = ?', query.companyId);
    if (query.search?.trim()) {
      const like = `%${query.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      add(
        '(q.number LIKE ? OR q.title LIKE ? OR c.name LIKE ? OR p.name LIKE ?)',
        like,
        like,
        like,
        like,
      );
    }
    const counted = await this.core.pool(
      `SELECT ${this.stateSql()} AS state, COUNT(*) AS n
         FROM quote q JOIN draftorder d ON d.id = q.draftOrderId JOIN company c ON c.id = q.companyId
         LEFT JOIN companyperson p ON p.id = q.personId
        WHERE ${where.join(' AND ')} GROUP BY 1`,
      [shop.today, ...params],
    );
    const counts = Object.fromEntries(
      counted.map((r) => [r.state as string, Number(r.n)]),
    );
    if (query.state === 'open')
      add(`${this.stateSql()} IN ('draft', 'sent', 'seen')`, shop.today);
    else if (query.state)
      add(`${this.stateSql()} = ?`, shop.today, query.state);
    const page = query.page ?? 1;
    const rows = await this.core.pool(
      `SELECT ${COLUMNS}, c.name AS companyName, p.name AS personName, d.currency,
              ${QUOTE_TOTAL} AS sentTotal, o.id AS orderId, o.shopOrderNumber
         FROM quote q JOIN draftorder d ON d.id = q.draftOrderId JOIN company c ON c.id = q.companyId
         LEFT JOIN companyperson p ON p.id = q.personId
         LEFT JOIN quoteversion v ON v.quoteId = q.id AND v.version = q.version
         LEFT JOIN companyorder co ON co.quoteId = q.id
         LEFT JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
        WHERE ${where.join(' AND ')} ORDER BY q.id DESC LIMIT ? OFFSET ?`,
      [...params, PAGE, (page - 1) * PAGE],
    );
    const total =
      query.state === 'open'
        ? ['draft', 'sent', 'seen'].reduce((n, s) => n + (counts[s] ?? 0), 0)
        : query.state
          ? (counts[query.state] ?? 0)
          : Object.values(counts).reduce((a, b) => a + b, 0);
    return {
      page,
      pageSize: PAGE,
      total,
      counts,
      data: rows.map((r) => ({
        id: r.id as number,
        number: r.number as string,
        title: r.title as string | null,
        state: this.stateOf(r as QuoteRow, shop.today),
        version: r.version as number,
        isChanged: Boolean(r.isChanged) && Number(r.version) > 0,
        validUntil: r.validUntil as string,
        company: { id: r.companyId as number, name: r.companyName as string },
        personName: r.personName as string | null,
        total: r.sentTotal === null ? null : Number(r.sentTotal),
        currency: r.currency as string,
        orderProblem: r.orderProblem as string | null,
        order: r.orderId
          ? { id: r.orderId as number, number: r.shopOrderNumber as number }
          : null,
        updatedAt: r.updatedAt as Date,
      })),
    };
  }

  private stateSql() {
    return `IF(q.state IN ('sent', 'seen') AND q.validUntil < ?, 'expired', q.state)`;
  }

  async get(ctx: TenantContext, id: number) {
    const shop = await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    const [company, person, events, versions, orders, invoices] =
      await Promise.all([
        this.core.company(ctx.shopId, q.companyId),
        this.core.person(ctx.shopId, q.companyId, q.personId),
        this.core.pool(
          `SELECT e.*, u.name AS userName FROM quoteevent e LEFT JOIN user u ON u.id = e.byUserId
            WHERE e.quoteId = ? ORDER BY e.id`,
          [q.id],
        ),
        this.core.pool(
          `SELECT version, total, currency, sentTo, createdAt FROM quoteversion WHERE quoteId = ? ORDER BY version DESC`,
          [q.id],
        ),
        this.core.pool(
          `SELECT o.id, o.shopOrderNumber, o.status, o.paymentStatus, o.total, o.currency
             FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
            WHERE co.quoteId = ? AND co.shopId = ?`,
          [q.id, ctx.shopId],
        ),
        this.core.pool(
          `SELECT id, kind, number, total, paidAmount, creditedAmount, currency FROM companyinvoice
            WHERE quoteId = ? AND shopId = ? AND kind IN ('deposit', 'proforma') ORDER BY id`,
          [q.id, ctx.shopId],
        ),
      ]);
    const decided = events.filter((e) => e.kind === 'accepted').pop();
    const choice = decided?.choiceJson as
      { extras: string[]; total: number } | undefined;
    const seesMoney = ctx.role === 'admin' || ctx.role === 'manager';
    const priced = await this.price(
      ctx,
      shop,
      q.contentJson,
      q.companyId,
      q.outletId,
      choice?.extras ?? [],
      // What was agreed is not priced again.
      q.state === 'accepted' || q.state === 'cancelled',
    );
    return {
      id: q.id,
      number: q.number,
      title: q.title,
      state: this.stateOf(q, shop.today),
      version: q.version,
      isChanged: Boolean(q.isChanged) && q.version > 0,
      validUntil: q.validUntil,
      outletId: q.outletId,
      salespersonUserId: q.salespersonUserId,
      company: {
        id: company.id as number,
        kind: company.kind as string,
        name: company.name as string,
        email: company.email as string | null,
        phone: company.phone as string | null,
        priceListId: company.priceListId as number | null,
      },
      person: person && {
        id: person.id as number,
        name: person.name as string,
        email: person.email as string | null,
        phone: person.phone as string | null,
      },
      content: priced.content,
      bill: priced.bill,
      billError: priced.error,
      margin: priced.margin,
      extras: choice?.extras ?? null,
      agreedTotal: choice?.total ?? null,
      orderProblem: q.orderProblem,
      link: q.token
        ? storefrontUrl(shop.row as never, `/quote/${q.token}`)
        : null,
      cardAvailable: await this.drafts.cardAvailable(ctx.shopId),
      order: orders[0]
        ? {
            id: orders[0].id as number,
            number: orders[0].shopOrderNumber as number,
            status: orders[0].status as string,
            paymentStatus: orders[0].paymentStatus as string,
            total: Number(orders[0].total),
          }
        : null,
      papers: seesMoney
        ? invoices.map((i) => ({
            id: i.id as number,
            kind: i.kind as string,
            number: i.number as string,
            total: Number(i.total),
            open: roundMoney(
              Number(i.total) - Number(i.paidAmount) - Number(i.creditedAmount),
              i.currency as string,
            ),
          }))
        : [],
      versions: versions.map((v) => ({
        version: v.version as number,
        total: Number(v.total),
        currency: v.currency as string,
        sentTo: v.sentTo as string | null,
        createdAt: v.createdAt as Date,
      })),
      events: events.map((e) => ({
        id: e.id as number,
        kind: e.kind as string,
        version: e.version as number | null,
        by: (e.userName as string | null) ?? (e.byName as string | null),
        byStaff: e.byUserId !== null,
        text: e.text as string | null,
        signature: e.signatureJson as object | null,
        createdAt: e.createdAt as Date,
      })),
      updatedAt: q.updatedAt,
    };
  }

  // ------------------------------------------------------------- pricing

  // Fills in names, photos and the prices that follow the price list, then prices the
  // quote as the order it would become. A line that cannot be sold is said in words.
  async price(
    ctx: TenantContext,
    shop: ShopFacts,
    content: QuoteContent,
    companyId: number,
    outletId: number,
    extras: string[],
    frozen = false,
  ): Promise<{
    content: QuoteContent;
    bill: Bill | null;
    error: string | null;
    margin: {
      cost: number;
      margin: number;
      percent: number | null;
      unknown: string[];
    } | null;
  }> {
    let filled = content;
    const costs = new Map<string, number | null>();
    let error: string | null = null;
    try {
      filled = await this.fill(shop, content, companyId, costs, frozen);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      error = e.message;
    }
    let bill: Bill | null = null;
    const chosen = itemsOf(filled, extras);
    if (!error) {
      try {
        const fields = draftFields(
          'Quote',
          filled,
          extras,
          shop.currency,
          { name: '', phone: '', email: null },
          outletId,
        );
        bill = await this.pricing.price(
          shop.id,
          {
            ...fields,
            outletId,
            items: await this.pricing.normaliseItems(
              shop.id,
              fields.items ?? [],
            ),
          },
          `staff:${ctx.userId}`,
        );
        if (bill.deliveryError) error = bill.deliveryError;
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        error = e.message;
      }
    }
    return {
      content: filled,
      bill,
      error,
      margin:
        bill && (await this.seesMargin(ctx))
          ? this.marginOf(chosen, bill, costs, shop.currency)
          : null,
    };
  }

  private async seesMargin(ctx: TenantContext) {
    if (ctx.role === 'admin' || ctx.role === 'manager') return true;
    return (
      ctx.role === 'branch' &&
      (await this.core.settings(ctx.shopId)).branchSeesMargin
    );
  }

  // Without tax and delivery. A cost nobody entered is named, never counted as zero.
  private marginOf(
    lines: QuoteLine[],
    bill: Bill,
    costs: Map<string, number | null>,
    currency: string,
  ) {
    const unknown = lines
      .filter((l) => (costs.get(l.id) ?? null) === null)
      .map((l) => l.name ?? 'Item');
    const cost = roundMoney(
      lines.reduce((sum, l) => sum + (costs.get(l.id) ?? 0) * l.quantity, 0),
      currency,
    );
    const goods = Number(bill.subtotal) - Number(bill.discount.amount);
    const net = bill.taxInclusive
      ? goods -
        bill.lines.reduce((tax, l) => {
          const part =
            Number(bill.subtotal) > 0
              ? (Number(l.lineTotal) / Number(bill.subtotal)) * goods
              : 0;
          const rate = l.taxRate ?? 0;
          return tax + (part * rate) / (100 + rate);
        }, 0)
      : goods;
    const margin = roundMoney(net - cost, currency);
    return {
      cost,
      margin,
      percent: net > 0 ? Math.round((margin / net) * 1000) / 10 : null,
      unknown,
    };
  }

  private async fill(
    shop: ShopFacts,
    content: QuoteContent,
    companyId: number,
    costs: Map<string, number | null>,
    frozen: boolean,
  ): Promise<QuoteContent> {
    const goods = content.lines.filter((l) => l.kind === 'item' && l.productId);
    if (!goods.length) return content;
    const resolved = await this.products.resolveOrderItems(
      shop.id,
      goods.map((l) => ({
        productId: l.productId!,
        variantId: l.variantId ?? undefined,
        quantity: l.quantity,
      })),
    );
    const company = await this.core.company(shop.id, companyId);
    const list = company.priceListId
      ? await this.priceLists.pricesFor(
          shop.id,
          company.priceListId as number,
          goods.map((l) => l.productId!),
        )
      : null;
    const by = new Map(goods.map((l, i) => [l.id, resolved[i]]));
    return {
      ...content,
      lines: content.lines.map((l) => {
        const r = by.get(l.id);
        if (!r) return l;
        costs.set(l.id, r.unitCost === null ? null : Number(r.unitCost));
        if (frozen) return l;
        const today = Number(r.price);
        const full = today + Number(r.autoDiscountAmount ?? 0);
        const price = !l.autoPrice
          ? l.price
          : list
            ? listPrice(
                list,
                { productId: l.productId!, variantId: l.variantId },
                full,
                today,
                shop.currency,
              )
            : today;
        return {
          ...l,
          name: r.product.name as string,
          variantLabel: r.variantLabel ?? null,
          photo: (r.product.thumbnail as string) || null,
          price: roundMoney(price, shop.currency),
        };
      }),
    };
  }

  // The builder's live figures for a form that is not saved yet.
  async preview(
    ctx: TenantContext,
    dto: { companyId: number; outletId: number; content: QuoteContent },
    extras: string[] = [],
  ) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.assertOutlet(ctx, dto.outletId);
    await this.core.company(ctx.shopId, dto.companyId);
    const { content, bill, error, margin } = await this.price(
      ctx,
      shop,
      dto.content,
      dto.companyId,
      dto.outletId,
      extras,
    );
    return { content, bill, billError: error, margin };
  }

  // ------------------------------------------------------------- writing

  async assertOutlet(ctx: TenantContext, outletId: number) {
    const [r] = await this.core.pool(
      `SELECT id FROM outlet WHERE id = ? AND shopId = ?`,
      [outletId, ctx.shopId],
    );
    if (!r || (isOutletPinned(ctx) && ctx.outletId !== outletId))
      throw new NotFoundException('Branch not found');
  }

  buyer(company: RowDataPacket, person: RowDataPacket | null) {
    const phone = (person?.phone ?? company.phone) as string | null;
    if (!phone)
      throw new BadRequestException(
        `Add a phone number for ${(person?.name ?? company.name) as string} first`,
      );
    return {
      name: (person?.name ?? company.name) as string,
      phone,
      email: ((person?.email ?? company.email) as string | null) ?? null,
    };
  }

  // Only photos of this shop, and only new ones are looked up.
  async assertPhotos(shopId: number, now: string[], before: string[]) {
    for (const url of now)
      if (
        !before.includes(url) &&
        (await this.storage.publicImageSize(shopId, url).catch(() => null)) ===
          null
      )
        throw new BadRequestException('That photo was not found');
  }

  assertContent(c: QuoteContent, currency: string) {
    const ids = c.lines.map((l) => l.id);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Two lines have the same id');
    for (const l of c.lines) {
      if (l.kind !== 'item') {
        if (!l.text?.trim())
          throw new BadRequestException('A heading or a note needs some text');
      } else if (!l.productId && !l.name?.trim())
        throw new BadRequestException('Every line needs a product or a name');
    }
    assertDays(c.deliveryDate);
    if (c.deposit && c.deposit.type === 'percent' && c.deposit.value > 100)
      throw new BadRequestException('A deposit is at most 100 percent');
    if (c.discount?.type === 'percent' && c.discount.value > 100)
      throw new BadRequestException('A discount is at most 100 percent');
    if (Boolean(c.receiverName) !== Boolean(c.receiverPhone))
      throw new BadRequestException(
        'Enter the name and the phone number of the receiver, or neither',
      );
    return {
      ...c,
      v: 1 as const,
      lines: c.lines.map((l) => ({
        ...l,
        price: roundMoney(l.price, currency),
        autoPrice: Boolean(l.productId) && l.autoPrice,
      })),
    };
  }

  async create(ctx: TenantContext, dto: NewQuoteDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    await this.assertOutlet(ctx, dto.outletId);
    const company = await this.core.company(ctx.shopId, dto.companyId);
    if (company.archivedAt)
      throw new ConflictException('This company is archived');
    const person = await this.core.person(
      ctx.shopId,
      dto.companyId,
      dto.personId,
    );
    const settings = await this.core.settings(ctx.shopId);
    let content: QuoteContent = {
      ...TEMPLATE_CONTENT,
      terms: settings.quoteTerms,
    };
    let title: string | null = dto.title?.trim() || null;
    if (dto.templateId) {
      const [t] = await this.core.pool(
        `SELECT name, contentJson FROM quotetemplate WHERE id = ? AND shopId = ?`,
        [dto.templateId, ctx.shopId],
      );
      if (!t) throw new NotFoundException('Template not found');
      const saved = t.contentJson as QuoteContent;
      content = { ...content, ...saved, terms: saved.terms ?? content.terms };
      title ??= t.name as string;
    }
    if (dto.starter) {
      const s = QUOTE_STARTERS[dto.starter];
      content = {
        ...content,
        ...s.content,
        // The shop's own terms stay first.
        terms:
          [content.terms, s.content.terms].filter(Boolean).join('\n') || null,
      };
      title ??= s.name;
    }
    if (dto.copyOf) {
      const from = await this.row(ctx, dto.copyOf);
      content = {
        ...from.contentJson,
        deliveryDate: null,
        deliveryTimeSlot: null,
      };
      title ??= from.title;
    }
    const buyer = this.buyer(company, person);
    // The price of a product that is gone stops nothing here: the page says it.
    const priced = await this.price(
      ctx,
      shop,
      content,
      dto.companyId,
      dto.outletId,
      [],
    );
    const { id: draftId } = await this.drafts.insert(
      ctx,
      {
        outletId: dto.outletId,
        customerName: buyer.name,
        customerPhone: buyer.phone,
        customerEmail: buyer.email ?? undefined,
        orderType: 'pickup',
      },
      true,
    );
    const id = await this.db.transaction(async (conn) => {
      const number = await this.core.nextNumber(conn, ctx.shopId, 'quote');
      const [res] = await conn.query(
        `INSERT INTO quote (shopId, companyId, personId, draftOrderId, number, title, validUntil,
                            salespersonUserId, contentJson, createdByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          dto.companyId,
          person?.id ?? null,
          draftId,
          number,
          title,
          addDays(shop.today, settings.quoteDays),
          (company.salespersonUserId as number | null) ?? ctx.userId,
          JSON.stringify(priced.content),
          ctx.userId,
        ],
      );
      return (res as { insertId: number }).insertId;
    });
    await this.audit.logCtx(ctx, {
      action: 'quote.created',
      entityType: 'quote',
      entityId: id,
      after: { companyId: dto.companyId },
    });
    return this.get(ctx, id);
  }

  // Two people on one quote: the second one is told, nothing is overwritten.
  async save(ctx: TenantContext, id: number, dto: QuoteDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    if (q.state === 'accepted' || q.state === 'cancelled')
      throw new ConflictException(
        q.state === 'accepted'
          ? 'This quote was accepted. Make a copy to change it.'
          : 'This quote was cancelled. Make a copy to use it again.',
      );
    assertDays(dto.validUntil);
    await this.assertOutlet(ctx, dto.outletId);
    await this.core.person(ctx.shopId, q.companyId, dto.personId);
    await this.core.assertStaff(ctx.shopId, dto.salespersonUserId);
    await this.assertPhotos(
      ctx.shopId,
      photosIn(dto.content),
      photosIn(q.contentJson),
    );
    const content = this.assertContent(dto.content, shop.currency);
    const { content: filled } = await this.price(
      ctx,
      shop,
      content,
      q.companyId,
      dto.outletId,
      [],
    );
    await this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET title = ?, personId = ?, validUntil = ?, salespersonUserId = ?, contentJson = ?,
                isChanged = 1, updatedAt = GREATEST(NOW(3), updatedAt + INTERVAL 1000 MICROSECOND)
          WHERE id = ? AND shopId = ? AND updatedAt = ? AND state NOT IN ('accepted', 'cancelled')`,
        [
          dto.title?.trim() || null,
          dto.personId === undefined ? q.personId : dto.personId,
          dto.validUntil,
          dto.salespersonUserId === undefined
            ? q.salespersonUserId
            : dto.salespersonUserId,
          JSON.stringify(filled),
          id,
          ctx.shopId,
          new Date(dto.updatedAt),
        ],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1)
        throw new ConflictException({
          statusCode: 409,
          code: 'quote_changed',
          message:
            'Somebody else changed this quote. Open it again to see what is new.',
        });
      await conn.query(
        `UPDATE draftorder SET outletId = ? WHERE id = ? AND shopId = ?`,
        [dto.outletId, q.draftOrderId, ctx.shopId],
      );
    });
    return this.get(ctx, id);
  }

  // Freezes what the customer will see and opens the link. The same link shows the newest
  // version. A mail is sent by the caller when asked for.
  async send(ctx: TenantContext, id: number, sentTo: string | null) {
    const shop = await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    if (q.state === 'accepted' || q.state === 'cancelled')
      throw new ConflictException('This quote cannot be sent any more');
    if (q.validUntil < shop.today)
      throw new BadRequestException(
        'The last day of this quote is over. Choose a later day.',
      );
    const company = await this.core.company(ctx.shopId, q.companyId);
    const person = await this.core.person(ctx.shopId, q.companyId, q.personId);
    this.buyer(company, person);
    // Nothing new since the last time: the same version goes out once more.
    if (!q.isChanged && LIVE.includes(q.state)) {
      if (sentTo)
        await this.db.transaction(async (conn) => {
          await conn.query(
            `UPDATE quoteversion SET sentTo = COALESCE(sentTo, ?) WHERE quoteId = ? AND version = ?`,
            [sentTo, q.id, q.version],
          );
          await this.event(conn, q, 'sent', {
            byUserId: ctx.userId,
            text: sentTo,
          });
        });
      return { version: q.version, language: this.language(shop, company) };
    }
    const priced = await this.price(
      ctx,
      shop,
      q.contentJson,
      q.companyId,
      q.outletId,
      [],
    );
    const { content, bill } = priced;
    if (!content.lines.some((l) => l.kind === 'item'))
      throw new BadRequestException('Add at least one item first');
    if (!bill || bill.total === null || priced.error)
      throw new BadRequestException(
        priced.error ?? 'This quote could not be priced',
      );
    if (content.orderType === 'delivery')
      await this.regions.resolveForShop(
        ctx.shopId,
        { regionId: content.regionId ?? undefined },
        { required: true },
      );
    const language = this.language(shop, company);
    const version = q.version + 1;
    const sent: SentQuote = {
      v: 1,
      number: q.number,
      title: q.title,
      validUntil: q.validUntil,
      content,
      bill: { ...bill, stockWarnings: [] },
      parties: {
        company: {
          name: company.name as string,
          legalName: company.legalName as string | null,
          trn: company.trn as string | null,
          address: company.address as string | null,
        },
        person: person && {
          name: person.name as string,
          email: person.email as string | null,
          phone: person.phone as string | null,
        },
      },
      language,
    };
    await this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET state = 'sent', version = ?, isChanged = 0, token = COALESCE(token, ?),
                contentJson = ?, sentAt = NOW(3), seenAt = NULL, decidedAt = NULL
          WHERE id = ? AND shopId = ? AND version = ? AND updatedAt = ? AND state NOT IN ('accepted', 'cancelled')`,
        [
          version,
          randomBytes(16).toString('hex'),
          JSON.stringify(content),
          id,
          ctx.shopId,
          q.version,
          q.updatedAt,
        ],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1)
        throw new ConflictException(
          'This quote changed a moment ago. Open it again before you send it.',
        );
      await conn.query(
        `INSERT INTO quoteversion (shopId, quoteId, version, contentJson, total, currency, sentTo, sentByUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ctx.shopId,
          id,
          version,
          JSON.stringify(sent),
          bill.total,
          bill.currency,
          sentTo,
          ctx.userId,
        ],
      );
      await this.event(conn, { ...q, version }, 'sent', {
        byUserId: ctx.userId,
        text: sentTo,
      });
    });
    await this.audit.logCtx(ctx, {
      action: 'quote.sent',
      entityType: 'quote',
      entityId: id,
      after: { version, total: bill.total, currency: bill.currency },
    });
    return { version, language };
  }

  language(shop: ShopFacts, company: RowDataPacket): ShopperLanguage {
    return languageFor(shop.row, company.language as string | null);
  }

  async event(
    conn: PoolConnection,
    q: Pick<QuoteRow, 'id' | 'shopId' | 'version'>,
    kind: string,
    e: {
      byName?: string | null;
      byUserId?: number | null;
      text?: string | null;
      signature?: unknown;
      choice?: unknown;
    } = {},
  ) {
    const [res] = await conn.query(
      `INSERT INTO quoteevent (shopId, quoteId, version, kind, byName, byUserId, text, signatureJson, choiceJson)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        q.shopId,
        q.id,
        q.version,
        kind,
        e.byName ?? null,
        e.byUserId || null,
        e.text ?? null,
        e.signature ? JSON.stringify(e.signature) : null,
        e.choice ? JSON.stringify(e.choice) : null,
      ],
    );
    return (res as { insertId: number }).insertId;
  }

  async cancel(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    await this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET state = 'cancelled', decidedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND state <> 'cancelled'
            AND NOT EXISTS (SELECT 1 FROM companyorder co WHERE co.quoteId = quote.id)`,
        [id, ctx.shopId],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1)
        throw new ConflictException(
          q.state === 'cancelled'
            ? 'This quote is already cancelled'
            : 'This quote is an order now. Cancel the order instead.',
        );
      await this.event(conn, q, 'cancelled', { byUserId: ctx.userId });
    });
    await this.audit.logCtx(ctx, {
      action: 'quote.cancelled',
      entityType: 'quote',
      entityId: id,
    });
    return this.get(ctx, id);
  }

  async answer(ctx: TenantContext, id: number, text: string) {
    await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    if (!q.token) throw new ConflictException('This quote was not sent yet');
    await this.db.transaction((conn) =>
      this.event(conn, q, 'answer', {
        byUserId: ctx.userId,
        text: text.trim(),
      }),
    );
    return this.get(ctx, id);
  }

  // ------------------------------------------------------------ deciding

  // The price of a sent version with the extras somebody chose, by the prices that were
  // sent. No extras: the frozen bill itself.
  async priceSent(q: QuoteRow, sent: SentQuote, extras: string[]) {
    const possible = new Set(
      sent.content.lines.filter((l) => l.optional).map((l) => l.id),
    );
    if (extras.some((e) => !possible.has(e)))
      throw new BadRequestException('That extra is not on this quote');
    if (!extras.length) return sent.bill;
    const { currency } = sent.bill;
    const fields = draftFields(
      `Quote ${sent.number}`,
      sent.content,
      extras,
      currency,
      { name: '', phone: '', email: null },
      q.outletId,
      Number(sent.bill.deliveryFee ?? 0),
    );
    return this.pricing.price(
      q.shopId,
      {
        ...fields,
        outletId: q.outletId,
        items: await this.pricing.normaliseItems(q.shopId, fields.items ?? []),
      },
      `quote:${q.id}`,
    );
  }

  // Yes, once: a second press, an older version or a day too late all miss.
  async accept(q: QuoteRow, a: Acceptance, today: string) {
    const sent = await this.version(q);
    const extras = [...new Set(a.extras)];
    const bill = await this.priceSent(q, sent, extras);
    if (!sameMoney(bill.total ?? 0, a.total, bill.currency))
      throw new ConflictException({
        statusCode: 409,
        code: 'quote_price_changed',
        message:
          'The total changed. Look at the quote again before you accept.',
      });
    const eventId = await this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET state = 'accepted', acceptedVersion = version, decidedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND version = ? AND state IN ('sent', 'seen') AND validUntil >= ?`,
        [q.id, q.shopId, q.version, today],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1)
        throw new ConflictException({
          statusCode: 409,
          code: 'quote_moved_on',
          message: 'This quote changed. Look at it again.',
        });
      return this.event(conn, q, 'accepted', {
        byName: a.name,
        byUserId: a.byUserId,
        text: a.note,
        signature: a.signature,
        // Kept whole, so the page and the paper never work it out again.
        choice: { extras, total: Number(bill.total), bill },
      });
    });
    return { total: Number(bill.total), currency: bill.currency, eventId };
  }

  async decline(q: QuoteRow, name: string | null, reason: string | null) {
    return this.db.transaction(async (conn) => {
      const [res] = await conn.query(
        `UPDATE quote SET state = 'declined', decidedAt = NOW(3)
          WHERE id = ? AND shopId = ? AND version = ? AND state IN ('sent', 'seen')`,
        [q.id, q.shopId, q.version],
      );
      if ((res as { affectedRows: number }).affectedRows !== 1)
        throw new ConflictException({
          statusCode: 409,
          code: 'quote_moved_on',
          message: 'This quote changed. Look at it again.',
        });
      return this.event(conn, q, 'declined', { byName: name, text: reason });
    });
  }

  // A yes on the phone or on paper. The quote is sent (frozen) first, so there is always a
  // version that was agreed to.
  async acceptFor(ctx: TenantContext, id: number, dto: StaffAcceptDto) {
    const shop = await this.core.assertOn(ctx.shopId);
    let q = await this.row(ctx, id);
    if (q.isChanged || !LIVE.includes(this.stateOf(q, shop.today))) {
      await this.send(ctx, id, null);
      q = await this.row(ctx, id);
    }
    const bill = await this.priceSent(q, await this.version(q), dto.extras);
    await this.accept(
      q,
      {
        extras: dto.extras,
        total: Number(bill.total),
        name: dto.name.trim(),
        signature: null,
        byUserId: ctx.userId,
        note: dto.note?.trim() || null,
      },
      shop.today,
    );
    await this.audit.logCtx(ctx, {
      action: 'quote.accepted_for_customer',
      entityType: 'quote',
      entityId: id,
      after: { total: bill.total, currency: bill.currency },
    });
    return this.makeOrder(ctx, id, dto);
  }

  // Where and when, still open after a yes until the order is made.
  async setDelivery(ctx: TenantContext, id: number, dto: QuoteDeliveryDto) {
    await this.core.assertOn(ctx.shopId);
    const q = await this.row(ctx, id);
    if (q.state !== 'accepted')
      throw new ConflictException('Change this in the quote itself');
    assertDays(dto.deliveryDate);
    const { regionId } = await this.regions.resolveForShop(
      ctx.shopId,
      { regionId: dto.regionId ?? undefined },
      { required: q.contentJson.orderType === 'delivery' },
    );
    const content: QuoteContent = {
      ...q.contentJson,
      address: dto.address?.trim() || null,
      regionId,
      area: dto.area?.trim() || null,
      deliveryDate: dto.deliveryDate ?? null,
      deliveryTimeSlot: dto.deliveryTimeSlot?.trim() || null,
      receiverName: dto.receiverName?.trim() || null,
      receiverPhone: dto.receiverPhone?.trim() || null,
    };
    const res = await this.db.execute(
      `UPDATE quote SET contentJson = ? WHERE id = ? AND shopId = ? AND state = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM companyorder co WHERE co.quoteId = quote.id)`,
      [JSON.stringify(content), id, ctx.shopId],
    );
    if (res.affectedRows !== 1)
      throw new ConflictException(
        'The order is already made. Change it there.',
      );
    return this.get(ctx, id);
  }

  async makeOrder(
    ctx: TenantContext,
    id: number,
    allow: { allowOverLimit?: boolean; allowOverCredit?: boolean } = {},
  ) {
    await this.core.assertOn(ctx.shopId);
    await this.toOrder(ctx, await this.row(ctx, id), allow);
    return this.get(ctx, id);
  }

  // The accepted version becomes one order: its prices, the extras that were chosen, and
  // where and when as staff have it now. The unique quote on companyorder keeps it at one.
  async toOrder(
    ctx: TenantContext,
    q: QuoteRow,
    allow: { allowOverLimit?: boolean; allowOverCredit?: boolean },
  ): Promise<number> {
    if (q.state !== 'accepted' || !q.acceptedVersion)
      throw new ConflictException('This quote was not accepted yet');
    const made = await this.orderOf(q.shopId, q.id);
    if (made) return made;
    try {
      const sent = await this.version(q, q.acceptedVersion);
      const [e] = await this.core.pool(
        `SELECT choiceJson FROM quoteevent WHERE quoteId = ? AND kind = 'accepted' ORDER BY id DESC LIMIT 1`,
        [q.id],
      );
      const choice = e.choiceJson as { extras: string[]; total: number };
      const company = await this.core.company(q.shopId, q.companyId);
      const person = await this.core.person(q.shopId, q.companyId, q.personId);
      await this.limits.check(
        ctx,
        company,
        choice.total,
        sent.bill.currency,
        allow.allowOverCredit,
      );
      const now = q.contentJson;
      const content: QuoteContent = {
        ...sent.content,
        address: now.address,
        regionId: now.regionId,
        area: now.area,
        deliveryDate: now.deliveryDate,
        deliveryTimeSlot: now.deliveryTimeSlot,
        receiverName: now.receiverName,
        receiverPhone: now.receiverPhone,
      };
      await this.drafts.rewrite(
        ctx,
        q.draftOrderId,
        draftFields(
          `Quote ${q.number}`,
          content,
          choice.extras,
          sent.bill.currency,
          this.buyer(company, person),
          q.outletId,
          Number(sent.bill.deliveryFee ?? 0),
        ),
        true,
      );
      const order = await this.drafts.convertForCompany(ctx, q.draftOrderId, {
        expectedTotal: String(choice.total),
        allowOverLimit: allow.allowOverLimit,
        after: async (conn, orderId) => {
          await conn.query(
            `INSERT INTO companyorder (shopId, orderId, companyId, personId, quoteId, salespersonUserId, poNumber)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              q.shopId,
              orderId,
              q.companyId,
              q.personId,
              q.id,
              q.salespersonUserId,
              content.poNumber,
            ],
          );
          await conn.query(
            `UPDATE quote SET orderProblem = NULL WHERE id = ? AND shopId = ?`,
            [q.id, q.shopId],
          );
        },
      });
      return order.id;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        const other = await this.orderOf(q.shopId, q.id);
        if (other) return other;
      }
      const problem =
        err instanceof HttpException
          ? err.message
          : 'The order could not be made. Try again.';
      await this.db
        .execute(
          `UPDATE quote SET orderProblem = ? WHERE id = ? AND shopId = ?`,
          [problem.slice(0, 500), q.id, q.shopId],
        )
        .catch(() => undefined);
      if (!(err instanceof HttpException))
        logger.error('an accepted quote could not become an order', {
          shopId: q.shopId,
          quoteId: q.id,
          error: err instanceof Error ? err.message : String(err),
        });
      throw err;
    }
  }

  async orderOf(shopId: number, quoteId: number): Promise<number | null> {
    const [r] = await this.core.pool(
      `SELECT orderId FROM companyorder WHERE quoteId = ? AND shopId = ?`,
      [quoteId, shopId],
    );
    return (r?.orderId as number | undefined) ?? null;
  }

  deposit(sent: SentQuote, total: number) {
    return depositAmount(sent.content.deposit, total, sent.bill.currency);
  }

  // ----------------------------------------------------------- templates

  async templates(ctx: TenantContext) {
    await this.core.assertOn(ctx.shopId);
    const rows = await this.core.pool(
      `SELECT id, name, contentJson, updatedAt FROM quotetemplate WHERE shopId = ? ORDER BY name`,
      [ctx.shopId],
    );
    const saved = rows.map((r) => {
      const c = r.contentJson as QuoteContent;
      return {
        id: r.id as number,
        name: r.name as string,
        lines: c.lines.filter((l) => l.kind === 'item').length,
        photo: c.photos[0] ?? c.lines.find((l) => l.photo)?.photo ?? null,
        intro: c.intro,
        updatedAt: r.updatedAt as Date,
      };
    });
    return {
      saved,
      starters: QUOTE_STARTER_KEYS.map((key) => ({
        key,
        name: QUOTE_STARTERS[key].name,
        about: QUOTE_STARTERS[key].about,
      })),
    };
  }

  // Everything but who it is for and when.
  async saveTemplate(ctx: TenantContext, dto: QuoteTemplateDto) {
    await this.core.assertOn(ctx.shopId);
    if (isOutletPinned(ctx))
      throw new ForbiddenException(
        'Only somebody who works for the whole shop can save a template',
      );
    const q = await this.row(ctx, dto.quoteId);
    const content: QuoteContent = {
      ...q.contentJson,
      address: null,
      regionId: null,
      area: null,
      deliveryDate: null,
      deliveryTimeSlot: null,
      receiverName: null,
      receiverPhone: null,
      note: null,
      poNumber: null,
    };
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the template a name');
    await this.db.execute(
      `INSERT INTO quotetemplate (shopId, name, contentJson, createdByUserId) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE contentJson = VALUES(contentJson)`,
      [ctx.shopId, name, JSON.stringify(content), ctx.userId],
    );
    return this.templates(ctx);
  }

  async removeTemplate(ctx: TenantContext, id: number) {
    await this.core.assertOn(ctx.shopId);
    const res = await this.db.execute(
      `DELETE FROM quotetemplate WHERE id = ? AND shopId = ?`,
      [id, ctx.shopId],
    );
    if (!res.affectedRows) throw new NotFoundException('Template not found');
    return this.templates(ctx);
  }

  // Run by the nightly job: the open quotes whose last day is over.
  async expire(shopIds: { id: number; today: string }[]) {
    for (const s of shopIds)
      await this.db.execute(
        `UPDATE quote SET state = 'expired' WHERE shopId = ? AND state IN ('sent', 'seen') AND validUntil < ?`,
        [s.id, s.today],
      );
  }
}

export { inList, unitPrice };
