import { createHash } from 'crypto';
import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import sharp from 'sharp';
import { DatabaseService } from '../database/database.service';
import { minorUnitDecimals } from '../common/currency-minor-units';
import { escapeHtml, sendEmailOrThrow } from '../common/email';
import { Paper, type PdfCell, type PdfColumn } from '../common/pdf';
import type { ShopperLanguage } from '../common/request-language';
import {
  languageFor,
  layOut,
  localeFor,
  msg,
  say,
  slotText,
  withoutMarks,
  type Say,
} from '../common/shopper-text';
import { storefrontUrl } from '../common/storefront-url';
import { JobsService } from '../jobs/jobs.service';
import { JobsWorkerService } from '../jobs/jobs.worker.service';
import type { SendCompanyPaperJobPayload } from '../jobs/jobs.types';
import { StorageService } from '../storage/storage.service';
import { ArabicContentService } from '../translations/arabic-content.service';
import { shopNameIn } from '../translations/shop-name';
import { CompanyCoreService, type ShopFacts } from './company-core.service';
import { INVOICE_COLUMNS, openOf } from './company-invoices.service';
import { CompanyMoneyService } from './company-money.service';
import { AGE_GROUPS } from './company-rules';
import type { SentQuote, Strokes } from './quote-content';
import { quoteView, type QuoteBill } from './quote-view';
import type { StatementDto } from './company-sales.dto';

const PHOTOS_ON_PAPER = 6;

export interface Parties {
  shop: {
    name: string;
    legalName: string | null;
    trn: string | null;
    address: string | null;
    email: string | null;
    phone: string | null;
  };
  company: {
    name: string;
    legalName: string | null;
    trn: string | null;
    address: string | null;
  };
  person: { name: string } | null;
  bankDetails: string | null;
  language: string | null;
}

const figures = (amount: number, currency: string) => {
  const d = minorUnitDecimals(currency);
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
};
export const priceText = (amount: number, currency: string) =>
  `${currency} ${figures(amount, currency)}`;

export const dayText = (day: string | null, language: ShopperLanguage) =>
  day
    ? new Intl.DateTimeFormat(localeFor(language), {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${day}T00:00:00Z`))
    : '';

// The papers a company gets: a quote, an invoice, a credit note, a pro forma and a
// statement. Made fresh from what was saved, in the company's language, printed or by
// email. Whether they satisfy a tax rule is for an accountant to say.
@Injectable()
export class CompanyPapersService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly core: CompanyCoreService,
    private readonly money: CompanyMoneyService,
    private readonly storage: StorageService,
    private readonly jobs: JobsService,
    private readonly worker: JobsWorkerService,
  ) {}

  onModuleInit() {
    this.worker.registerHandler('send_company_paper', (payload, shopId) =>
      this.deliver(shopId, payload as SendCompanyPaperJobPayload),
    );
  }

  private name(shop: ShopFacts, language: ShopperLanguage) {
    return shopNameIn(
      (sql, params) => this.db.query<RowDataPacket[]>(sql, params),
      shop.id,
      shop.name,
      language,
    );
  }

  private head(p: Parties, name: string, t: Say) {
    return {
      from: name,
      fromLines: [
        p.shop.legalName && p.shop.legalName !== p.shop.name
          ? p.shop.legalName
          : '',
        p.shop.address ?? '',
        p.shop.trn ? t('TRN {number}', { number: p.shop.trn }) : '',
        [p.shop.phone, p.shop.email].filter(Boolean).join('  '),
      ],
    };
  }

  private buyer(p: Pick<Parties, 'company' | 'person'>, t: Say) {
    return [
      p.company.legalName ?? p.company.name,
      p.company.legalName && p.company.legalName !== p.company.name
        ? p.company.name
        : '',
      p.person && p.person.name !== p.company.name ? p.person.name : '',
      p.company.address ?? '',
      p.company.trn ? t('TRN {number}', { number: p.company.trn }) : '',
    ];
  }

  // -------------------------------------------------------------- quote

  // A sent version, or what staff are working on.
  async quote(
    shop: ShopFacts,
    sent: SentQuote,
    language: ShopperLanguage,
    o: {
      draft?: boolean;
      // After a yes: the extras that were chosen and what was agreed.
      accepted?: {
        extras: string[];
        bill: QuoteBill;
        name: string;
        on: string;
        version: number;
        drawn: Strokes | null;
      };
    } = {},
  ) {
    const t = say(language);
    const plain: Say = (e, p) => withoutMarks(t(e, p));
    const name = await this.name(shop, language);
    const v = await quoteView(this.db, shop.id, sent, sent.bill, language);
    const { currency } = v;
    const title = plain('Quote {number}', { number: v.number });
    const paper = new Paper(title, name);
    paper.top({
      ...this.head(
        {
          shop: {
            name: shop.name,
            legalName: shop.legalName,
            trn: shop.trn,
            address: shop.address,
            email: shop.email,
            phone: shop.phone,
          },
          ...sent.parties,
          bankDetails: null,
          language,
        },
        name,
        plain,
      ),
      title: plain('Quote'),
      titleLines: [
        v.number,
        plain('Valid until {date}', { date: dayText(v.validUntil, language) }),
        v.poNumber
          ? plain('Your order number: {number}', { number: v.poNumber })
          : '',
      ],
      ...(o.draft
        ? { warning: plain('Draft. This quote was not sent yet.') }
        : {}),
    });
    const place = [
      v.delivery.type === 'pickup'
        ? plain('Pickup')
        : (v.delivery.address ?? ''),
      [v.delivery.area, v.delivery.region].filter(Boolean).join(', '),
      v.delivery.day
        ? `${dayText(v.delivery.day, language)}${v.delivery.slot ? ` ${slotText(v.delivery.slot, language)}` : ''}`
        : '',
    ];
    paper.blocks([
      { label: plain('For'), lines: this.buyer(sent.parties, plain) },
      ...(place.some(Boolean)
        ? [{ label: plain('Where and when'), lines: place }]
        : []),
    ]);
    if (v.title) paper.text(v.title, { size: 13, bold: true });
    if (v.intro) {
      paper.text(v.intro);
      paper.space(8);
    }
    const photos = await this.photos(shop.id, v.photos);
    if (photos.length) this.gallery(paper, photos);

    const chosen = o.accepted?.extras;
    const discounts = v.lines.some((l) => l.discountPercent);
    const columns: PdfColumn[] = [
      { label: plain('Item'), width: 5 },
      { label: plain('Quantity'), width: 1.5, align: 'end' },
      {
        label: plain('Price ({currency})', { currency }),
        width: 2,
        align: 'end',
      },
      ...(discounts
        ? [{ label: plain('Discount'), width: 1.4, align: 'end' as const }]
        : []),
      {
        label: plain('Amount ({currency})', { currency }),
        width: 2,
        align: 'end',
      },
    ];
    const row = (l: (typeof v.lines)[number]): PdfCell[] => [
      {
        text: l.name ?? '',
        ...([l.variantLabel, l.text].some(Boolean)
          ? { sub: [l.variantLabel, l.text].filter(Boolean).join('\n') }
          : {}),
      },
      String(l.quantity),
      figures(l.fullPrice ?? l.price, currency),
      ...(discounts ? [l.discountPercent ? `${l.discountPercent}%` : ''] : []),
      figures(l.amount, currency),
    ];
    let rows: PdfCell[][] = [];
    const flush = () => {
      if (rows.length) paper.table(columns, rows);
      rows = [];
    };
    for (const l of v.lines) {
      if (l.kind === 'item') {
        if (!l.optional || chosen?.includes(l.id)) rows.push(row(l));
        continue;
      }
      flush();
      if (l.kind === 'section') paper.heading(l.text ?? '');
      else {
        paper.text(l.text ?? '');
        paper.space(6);
      }
    }
    flush();
    this.sums(
      paper,
      o.accepted?.bill ?? v.bill,
      v.taxInclusive,
      currency,
      plain,
    );
    const extras = v.lines.filter((l) => l.kind === 'item' && l.optional);
    if (extras.length && !chosen) {
      paper.heading(plain('Extras you can add'));
      paper.table(columns, extras.map(row));
    }
    if (v.terms) {
      paper.heading(plain('Good to know'));
      paper.text(v.terms, { size: 9 });
    }
    if (o.accepted) {
      const a = o.accepted;
      paper.space(10);
      paper.heading(plain('Accepted'));
      paper.text(
        plain('{name} accepted version {version} on {date}.', {
          name: a.name,
          version: a.version,
          date: a.on,
        }),
      );
      if (a.drawn) this.signature(paper, a.drawn);
    }
    return { name: `${v.number}.pdf`, pdf: await paper.finish() };
  }

  private sums(
    paper: Paper,
    b: QuoteBill,
    taxInclusive: boolean,
    currency: string,
    t: Say,
  ) {
    paper.totals([
      { label: t('Subtotal'), value: priceText(b.subtotal, currency) },
      ...(b.discount
        ? [
            {
              label: t('Discount'),
              value: `-${priceText(b.discount, currency)}`,
            },
          ]
        : []),
      ...(b.deliveryFee
        ? [{ label: t('Delivery'), value: priceText(b.deliveryFee, currency) }]
        : []),
      ...(b.tax
        ? [
            {
              label: taxInclusive ? t('Tax (included)') : t('Tax'),
              value: priceText(b.tax, currency),
            },
          ]
        : []),
      { label: t('Total'), value: priceText(b.total, currency), strong: true },
      ...(b.deposit
        ? [{ label: t('Deposit'), value: priceText(b.deposit, currency) }]
        : []),
    ]);
  }

  // A photo that is gone is left out; the paper still goes.
  private async photos(shopId: number, urls: string[]) {
    const out: Buffer[] = [];
    for (const url of urls.slice(0, PHOTOS_ON_PAPER)) {
      try {
        out.push(
          await sharp(await this.storage.readPublicImage(shopId, url), {
            limitInputPixels: 60_000_000,
          })
            .rotate()
            .resize(480, 360, { fit: 'cover' })
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 78 })
            .toBuffer(),
        );
      } catch {
        continue;
      }
    }
    return out;
  }

  private gallery(paper: Paper, photos: Buffer[]) {
    const gap = 10;
    const w = (paper.width - 2 * gap) / 3;
    const h = w * 0.75;
    for (let i = 0; i < photos.length; i += 3) {
      paper.room(h + gap);
      photos.slice(i, i + 3).forEach((p, n) => {
        paper.doc.image(p, 44 + n * (w + gap), paper.y, {
          width: w,
          height: h,
        });
      });
      paper.y += h + gap;
    }
  }

  private signature(paper: Paper, strokes: Strokes) {
    const w = 200;
    const h = 80;
    paper.space(4);
    paper.room(h + 8);
    for (const line of strokes) {
      const at = (p: [number, number]): [number, number] => [
        44 + (p[0] / 1000) * w,
        paper.y + (p[1] / 1000) * h,
      ];
      paper.doc.moveTo(...at(line[0]));
      for (const p of line.slice(1)) paper.doc.lineTo(...at(p));
      paper.doc
        .lineWidth(1.4)
        .lineCap('round')
        .lineJoin('round')
        .stroke('#0A1618');
    }
    paper.y += h + 8;
  }

  // ------------------------------------------------------------ invoices

  // Everything on it was saved with it: the shop, the customer, every amount.
  async invoiceData(shopId: number, id: number) {
    const [i] = await this.core.pool(
      `SELECT ${INVOICE_COLUMNS}, k.number AS ofNumber, DATE_FORMAT(k.issuedOn, '%Y-%m-%d') AS ofDay
         FROM companyinvoice i LEFT JOIN companyinvoice k ON k.id = i.creditOfId WHERE i.id = ? AND i.shopId = ?`,
      [id, shopId],
    );
    if (!i) throw new NotFoundException('Invoice not found');
    const lines = await this.core.pool(
      `SELECT l.*, o.shopOrderNumber, DATE_FORMAT(COALESCE(o.deliveryDate, o.createdAt), '%Y-%m-%d') AS orderDay, t.productId
         FROM companyinvoiceline l LEFT JOIN \`order\` o ON o.id = l.orderId AND o.awaitingPayment = 0 LEFT JOIN orderitem t ON t.id = l.orderItemId
        WHERE l.invoiceId = ? ORDER BY l.position`,
      [id],
    );
    return { i, lines, parties: i.partiesJson as Parties };
  }

  title(kind: string, trn: string | null): string {
    if (kind === 'proforma') return msg('Pro forma');
    if (kind === 'credit')
      return trn ? msg('Tax credit note') : msg('Credit note');
    if (kind === 'deposit')
      return trn ? msg('Tax invoice for a deposit') : msg('Deposit invoice');
    return trn ? msg('Tax invoice') : msg('Invoice');
  }

  async invoice(shopId: number, id: number, language?: ShopperLanguage) {
    const shop = await this.core.shop(shopId);
    const { i, lines, parties } = await this.invoiceData(shopId, id);
    const lang = language ?? languageFor(shop.row, parties.language);
    const t = say(lang);
    const plain: Say = (e, p) => withoutMarks(t(e, p));
    const name =
      lang === 'ar' ? await this.name(shop, lang) : parties.shop.name;
    const currency = i.currency as string;
    const kind = i.kind as string;
    const names = await this.lineNames(shopId, lines, lang);
    const paper = new Paper(i.number as string, name);
    paper.top({
      ...this.head(parties, name, plain),
      title: plain(this.title(kind, parties.shop.trn)),
      titleLines: [
        i.number as string,
        plain('Date: {date}', { date: dayText(i.issuedOn as string, lang) }),
        i.dueOn
          ? plain('Pay by {date}', { date: dayText(i.dueOn as string, lang) })
          : '',
        i.poNumber
          ? plain('Your order number: {number}', {
              number: i.poNumber as string,
            })
          : '',
        i.ofNumber
          ? plain('For invoice {number} of {date}', {
              number: i.ofNumber as string,
              date: dayText(i.ofDay as string, lang),
            })
          : '',
      ],
      ...(kind === 'proforma'
        ? {
            warning: plain(
              'This is not a tax invoice. It shows what an invoice would say, and nothing is owed for it.',
            ),
          }
        : {}),
    });
    paper.blocks([{ label: plain('For'), lines: this.buyer(parties, plain) }]);
    const discounts = lines.some((l) => Number(l.discountAmount) > 0);
    const rows: PdfCell[][] = [];
    let last: number | null = null;
    const several =
      new Set(lines.map((l) => l.orderId as number | null)).size > 1;
    for (const [n, l] of lines.entries()) {
      const order = l.shopOrderNumber as number | null;
      const fresh = several && order !== null && order !== last;
      last = order;
      const sub = [
        l.detail ? names[n].detail : '',
        order !== null && (fresh || (!several && n === 0))
          ? plain('Order #{number}, {date}', {
              number: order,
              date: dayText(l.orderDay as string, lang),
            })
          : '',
      ].filter(Boolean);
      rows.push([
        { text: names[n].name, ...(sub.length ? { sub: sub.join('\n') } : {}) },
        l.quantity === null ? '' : String(l.quantity),
        l.unitPrice === null ? '' : figures(Number(l.unitPrice), currency),
        ...(discounts
          ? [
              Number(l.discountAmount)
                ? figures(Number(l.discountAmount), currency)
                : '',
            ]
          : []),
        figures(Number(l.netAmount), currency),
        l.taxRate === null ? '' : `${Number(l.taxRate)}%`,
        figures(Number(l.taxAmount), currency),
        figures(Number(l.total), currency),
      ]);
    }
    paper.table(
      [
        { label: plain('Item'), width: 4.2 },
        { label: plain('Quantity'), width: 1.4, align: 'end' },
        { label: plain('Price'), width: 1.6, align: 'end' },
        ...(discounts
          ? [{ label: plain('Discount'), width: 1.5, align: 'end' as const }]
          : []),
        { label: plain('Without tax'), width: 1.8, align: 'end' },
        { label: plain('Tax'), width: 1, align: 'end' },
        { label: plain('Tax amount'), width: 1.6, align: 'end' },
        {
          label: plain('Total ({currency})', { currency }),
          width: 1.9,
          align: 'end',
        },
      ],
      rows,
      { size: 8.5 },
    );
    const open = openOf(i);
    paper.totals([
      {
        label: plain('Without tax'),
        value: priceText(Number(i.netAmount), currency),
      },
      { label: plain('Tax'), value: priceText(Number(i.taxAmount), currency) },
      {
        label: plain('Total'),
        value: priceText(Number(i.total), currency),
        strong: true,
      },
      ...(kind === 'invoice' || kind === 'deposit'
        ? [
            ...(Number(i.paidAmount)
              ? [
                  {
                    label: plain('Paid'),
                    value: priceText(Number(i.paidAmount), currency),
                  },
                ]
              : []),
            ...(Number(i.creditedAmount)
              ? [
                  {
                    label: plain('Credited'),
                    value: priceText(Number(i.creditedAmount), currency),
                  },
                ]
              : []),
            {
              label: plain('Still to pay'),
              value: priceText(open, currency),
              strong: true,
            },
          ]
        : []),
    ]);
    if (i.note) {
      paper.text(i.note as string);
      paper.space(6);
    }
    if (parties.bankDetails && open > 0) {
      paper.heading(plain('How to pay'));
      paper.text(parties.bankDetails);
    }
    return {
      name: `${i.number as string}.pdf`,
      number: i.number as string,
      token: i.token as string,
      companyId: i.companyId as number,
      kind,
      open,
      total: Number(i.total),
      currency,
      dueOn: i.dueOn as string | null,
      language: lang,
      shopName: name,
      company: parties.company.name,
      pdf: await paper.finish(),
    };
  }

  async lineNames(
    shopId: number,
    lines: RowDataPacket[],
    language: ShopperLanguage,
  ) {
    const t = say(language);
    const goods = lines.map((l) => ({
      productId: (l.productId as number | null) ?? null,
      productName: l.description as string,
      variantLabel: l.detail as string | null,
    }));
    const named =
      language === 'ar'
        ? await ArabicContentService.on(this.db).orderLineNames(shopId, goods)
        : goods;
    return lines.map((l, i) => ({
      name:
        l.kind === 'delivery'
          ? t('Delivery')
          : l.kind === 'deposit'
            ? l.shopOrderNumber
              ? withoutMarks(
                  t('Deposit for order #{number}', {
                    number: l.shopOrderNumber as number,
                  }),
                )
              : (l.description as string)
            : l.kind === 'deposit_off'
              ? withoutMarks(
                  t('Deposit already invoiced ({number})', {
                    number: (l.description as string).replace(/^Deposit /, ''),
                  }),
                )
              : named[i].productName,
      detail: l.kind === 'item' ? named[i].variantLabel : (l.detail as string),
    }));
  }

  // ----------------------------------------------------------- statement

  async statement(shopId: number, companyId: number, dto: StatementDto) {
    const shop = await this.core.shop(shopId);
    const s = await this.money.statement(shop, companyId, dto);
    const company = await this.core.company(shopId, companyId);
    const lang = languageFor(shop.row, company.language as string | null);
    const t = say(lang);
    const plain: Say = (e, p) => withoutMarks(t(e, p));
    const name = await this.name(shop, lang);
    const settings = await this.core.settings(shopId);
    const paper = new Paper(plain('Statement'), name);
    const parties: Parties = {
      shop: {
        name: shop.name,
        legalName: shop.legalName,
        trn: shop.trn,
        address: shop.address,
        email: shop.email,
        phone: shop.phone,
      },
      company: {
        name: company.name as string,
        legalName: company.legalName as string | null,
        trn: company.trn as string | null,
        address: company.address as string | null,
      },
      person: null,
      bankDetails: settings.bankDetails,
      language: lang,
    };
    paper.top({
      ...this.head(parties, name, plain),
      title: plain('Statement'),
      titleLines: [
        plain('{from} to {to}', {
          from: dayText(s.from, lang),
          to: dayText(s.to, lang),
        }),
        s.currency,
      ],
    });
    paper.blocks([{ label: plain('For'), lines: this.buyer(parties, plain) }]);
    const words: Record<string, string> = {
      invoice: msg('Invoice {number}'),
      deposit: msg('Deposit invoice {number}'),
      credit: msg('Credit note {number}'),
      payment: msg('Payment {number}'),
      back: msg('Money given back {number}'),
    };
    paper.table(
      [
        { label: plain('Date'), width: 2 },
        { label: plain('What'), width: 4 },
        { label: plain('Pay by'), width: 2 },
        {
          label: plain('Amount ({currency})', { currency: s.currency }),
          width: 2,
          align: 'end',
        },
        {
          label: plain('Balance ({currency})', { currency: s.currency }),
          width: 2,
          align: 'end',
        },
      ],
      [
        [
          dayText(s.from, lang),
          { text: plain('Balance before'), bold: true },
          '',
          '',
          figures(s.before, s.currency),
        ],
        ...s.lines.map((l): PdfCell[] => [
          dayText(l.day, lang),
          {
            text: plain(words[l.kind], { number: l.number }),
            ...(l.extra ? { sub: l.extra } : {}),
          },
          dayText(l.dueOn, lang),
          figures(l.amount, s.currency),
          figures(l.balance, s.currency),
        ]),
      ],
    );
    paper.totals([
      {
        label: s.after < 0 ? plain('In your favour') : plain('You owe'),
        value: priceText(Math.abs(s.after), s.currency),
        strong: true,
      },
    ]);
    paper.heading(plain('Open today, by how late it is'));
    const ages = [
      msg('Not due yet'),
      msg('Up to 30 days late'),
      msg('31 to 60 days late'),
      msg('61 to 90 days late'),
      msg('More than 90 days late'),
    ];
    paper.table(
      ages.map((a) => ({ label: plain(a), width: 1, align: 'end' as const })),
      [AGE_GROUPS.map((a) => figures(s.ages[a], s.currency))],
    );
    if (settings.bankDetails && s.after > 0) {
      paper.heading(plain('How to pay'));
      paper.text(settings.bankDetails);
    }
    return {
      name: `statement-${s.from}-${s.to}.pdf`,
      language: lang,
      shopName: name,
      pdf: await paper.finish(),
    };
  }

  // --------------------------------------------------------------- email

  // The same mail to the same address twice within a minute is one press too many.
  async queue(shopId: number, p: SendCompanyPaperJobPayload) {
    const key = createHash('sha256')
      .update(JSON.stringify([p, Math.floor(Date.now() / 60_000)]))
      .digest('hex')
      .slice(0, 40);
    await this.jobs.enqueue(
      shopId,
      'send_company_paper',
      { ...p, message: p.message?.trim() || null },
      `company-paper-${shopId}-${key}`,
    );
  }

  private async deliver(shopId: number, p: SendCompanyPaperJobPayload) {
    if (p.paper === 'quote') return this.mailQuote(shopId, p);
    if (p.paper === 'statement') return this.mailStatement(shopId, p);
    return this.mailInvoice(shopId, p);
  }

  private async mail(
    shop: ShopFacts,
    to: string,
    language: ShopperLanguage,
    shopName: string,
    subject: string,
    paragraphs: string[],
    button: { label: string; url: string } | null,
    file: { name: string; pdf: Buffer } | null,
  ) {
    const t = say(language);
    const p = (s: string, small = false) =>
      `<p style="margin:0 0 16px;font-size:${small ? 13 : 15}px;line-height:1.5;color:${small ? '#555555' : '#111111'};white-space:pre-line;">${escapeHtml(s)}</p>`;
    const contact = shop.email
      ? t('Questions? Write to {email}.', { email: shop.email })
      : '';
    const html =
      `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;">` +
      paragraphs.map((x) => p(x)).join('') +
      (button
        ? `<p style="margin:0 0 24px;"><a href="${button.url}" style="display:inline-block;padding:14px 28px;border-radius:8px;background:#111111;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${escapeHtml(button.label)}</a></p>`
        : '') +
      (contact ? p(contact, true) : '') +
      p(shopName, true) +
      `</div>`;
    await sendEmailOrThrow(
      to,
      withoutMarks(subject),
      [
        ...paragraphs,
        ...(button ? [`${button.label}: ${button.url}`] : []),
        contact,
        shopName,
      ]
        .filter(Boolean)
        .join('\n\n'),
      {
        html: layOut(language, html),
        fromName: shopName,
        shopId: shop.id,
        // The link opens the paper: it must not end up in a log.
        sensitive: true,
        ...(file
          ? { attachments: [{ filename: file.name, content: file.pdf }] }
          : {}),
      },
    );
  }

  private async mailQuote(shopId: number, p: SendCompanyPaperJobPayload) {
    const shop = await this.core.shop(shopId);
    const [q] = await this.core.pool(
      `SELECT q.token, q.version, q.state, v.contentJson FROM quote q JOIN quoteversion v ON v.quoteId = q.id AND v.version = q.version
        WHERE q.id = ? AND q.shopId = ?`,
      [p.id, shopId],
    );
    if (!q) return;
    // A reminder that comes too late is not sent.
    if (p.why === 'reminder' && !['sent', 'seen'].includes(q.state as string))
      return;
    const sent = q.contentJson as SentQuote;
    const { language } = sent;
    const t = say(language);
    const name = await this.name(shop, language);
    const doc = await this.quote(shop, sent, language);
    const until = dayText(sent.validUntil, language);
    await this.mail(
      shop,
      p.email,
      language,
      name,
      p.why === 'reminder'
        ? t('Your quote {number} is open until {date}', {
            number: sent.number,
            date: until,
          })
        : p.why === 'answer'
          ? t('An answer about quote {number}', { number: sent.number })
          : t('Quote {number} from {shop}', {
              number: sent.number,
              shop: name,
            }),
      [
        ...(sent.parties.person
          ? [t('Hi {name},', { name: sent.parties.person.name })]
          : []),
        p.message ??
          (p.why === 'reminder'
            ? t(
                'We sent you a quote. It is open until {date}. You can read it, choose extras and answer on one page.',
                { date: until },
              )
            : t(
                'Here is your quote. You can read it, choose extras, ask a question and accept it on one page. It is open until {date}.',
                { date: until },
              )),
      ],
      {
        label: t('See the quote'),
        url: storefrontUrl(
          shop.row as never,
          `/quote/${q.token as string}`,
          language,
        ),
      },
      p.why === 'answer' ? null : doc,
    );
  }

  private async mailInvoice(shopId: number, p: SendCompanyPaperJobPayload) {
    const shop = await this.core.shop(shopId);
    const doc = await this.invoice(shopId, p.id);
    // Paid in the meantime: a reminder would be wrong.
    if (p.why === 'reminder' && doc.open <= 0) return;
    const { language } = doc;
    const t = say(language);
    const owed = doc.kind === 'invoice' || doc.kind === 'deposit';
    const values = {
      number: doc.number,
      shop: doc.shopName,
      company: doc.company,
      amount: priceText(doc.open, doc.currency),
      date: dayText(doc.dueOn, language),
    };
    // A reminder is the shop's own words, with the same names in brackets.
    const own = (text: string) =>
      text.replace(/\{(number|shop|company|amount|date)\}/g, (_, k: string) =>
        String(values[k as keyof typeof values]),
      );
    const subject =
      p.why === 'reminder'
        ? own(p.subject ?? '')
        : doc.kind === 'credit'
          ? t('Credit note {number} from {shop}', values)
          : doc.kind === 'proforma'
            ? t('Pro forma {number} from {shop}', values)
            : p.why === 'paid'
              ? t('Thank you. Payment received for invoice {number}', values)
              : t('Invoice {number} from {shop}', values);
    const words =
      p.why === 'reminder'
        ? own(p.message ?? '')
        : (p.message ??
          (p.why === 'paid'
            ? t('We received your payment. The invoice is attached.')
            : doc.kind === 'credit'
              ? t('Your credit note is attached.')
              : doc.kind === 'proforma'
                ? t(
                    'The pro forma you asked for is attached. It is not an invoice.',
                  )
                : doc.open > 0
                  ? t(
                      'Your invoice is attached. {amount} is to be paid by {date}.',
                      values,
                    )
                  : t('Your invoice is attached. Nothing is left to pay.')));
    await this.mail(
      shop,
      p.email,
      language,
      doc.shopName,
      subject,
      [words],
      owed
        ? {
            label: t('See the invoice'),
            url: storefrontUrl(
              shop.row as never,
              `/company-invoice/${doc.token}`,
              language,
            ),
          }
        : null,
      doc,
    );
    if (p.why === 'sent')
      await this.db.execute(
        `UPDATE companyinvoice SET sentAt = NOW(3), sentTo = ? WHERE id = ? AND shopId = ?`,
        [p.email, p.id, shopId],
      );
  }

  private async mailStatement(shopId: number, p: SendCompanyPaperJobPayload) {
    const shop = await this.core.shop(shopId);
    const doc = await this.statement(shopId, p.id, {
      from: p.from!,
      to: p.to!,
      currency: p.currency,
    });
    const t = say(doc.language);
    await this.mail(
      shop,
      p.email,
      doc.language,
      doc.shopName,
      t('Statement from {shop}', { shop: doc.shopName }),
      [p.message ?? t('Your statement is attached.')],
      null,
      doc,
    );
  }
}
