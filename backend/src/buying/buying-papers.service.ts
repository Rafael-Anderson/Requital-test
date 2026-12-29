import { createHash } from 'crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { TenantContext } from '../common/tenant-context';
import { sendEmailOrThrow } from '../common/email';
import { Paper } from '../common/pdf';
import { minorUnitDecimals } from '../common/currency-minor-units';
import { JobsService } from '../jobs/jobs.service';
import { JobsWorkerService } from '../jobs/jobs.worker.service';
import type { SendBuyingPaperJobPayload } from '../jobs/jobs.types';

export function money(amount: unknown, currency: string): string {
  const n = Number(amount);
  const d = minorUnitDecimals(currency);
  return `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

// A price may have four decimals; an amount never.
export function rate(price: unknown, currency: string): string {
  const d = minorUnitDecimals(currency);
  return Number(price).toLocaleString('en-US', {
    minimumFractionDigits: d,
    maximumFractionDigits: Math.max(4, d),
  });
}

export function longDay(day: string | null): string {
  if (!day) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

// The two papers a supplier gets: a request for prices and an order. Made fresh from the
// saved rows each time, printed or sent by email.
@Injectable()
export class BuyingPapersService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly jobs: JobsService,
    private readonly worker: JobsWorkerService,
  ) {}

  onModuleInit() {
    this.worker.registerHandler('send_buying_paper', (payload, shopId) =>
      this.deliver(shopId, payload as SendBuyingPaperJobPayload),
    );
  }

  async shopHead(shopId: number, outletId: number) {
    const [r] = await this.db.query<RowDataPacket[]>(
      `SELECT COALESCE(s.displayName, s.name) AS name, s.legalName, s.trn, s.address, s.email, s.timezone,
              o.name AS outletName, o.area, o.phone
       FROM shop s JOIN outlet o ON o.shopId = s.id AND o.id = ? WHERE s.id = ?`,
      [outletId, shopId],
    );
    if (!r) throw new NotFoundException('Not found');
    return {
      name: r.name as string,
      lines: [
        r.legalName && r.legalName !== r.name ? (r.legalName as string) : '',
        (r.address as string | null) ?? '',
        r.trn ? `TRN ${r.trn as string}` : '',
        (r.email as string | null) ?? '',
      ],
      deliverTo: [r.outletName, r.area, r.phone].filter(Boolean) as string[],
      timezone: (r.timezone as string | null) ?? 'Asia/Dubai',
    };
  }

  private async supplierLines(shopId: number, supplierId: number) {
    const [r] = await this.db.query<RowDataPacket[]>(
      `SELECT s.name, d.address, d.taxNumber,
              (SELECT c.name FROM suppliercontact c WHERE c.supplierId = s.id ORDER BY c.isPrimary DESC, c.id LIMIT 1) AS person
       FROM supplier s LEFT JOIN supplierdetail d ON d.supplierId = s.id
       WHERE s.id = ? AND s.shopId = ?`,
      [supplierId, shopId],
    );
    if (!r) throw new NotFoundException('Supplier not found');
    return {
      name: r.name as string,
      lines: [
        r.name as string,
        (r.person as string | null) ?? '',
        (r.address as string | null) ?? '',
        r.taxNumber ? `TRN ${r.taxNumber as string}` : '',
      ],
    };
  }

  async order(shopId: number, poId: number) {
    const [po] = await this.db.query<RowDataPacket[]>(
      `SELECT *, DATE_FORMAT(expectedAt, '%Y-%m-%d') AS expectedDay, DATE_FORMAT(createdAt, '%Y-%m-%d') AS madeDay
       FROM purchaseorder WHERE id = ? AND shopId = ?`,
      [poId, shopId],
    );
    if (!po) throw new NotFoundException('Order not found');
    const [shop, supplier, lines] = await Promise.all([
      this.shopHead(shopId, po.outletId as number),
      this.supplierLines(shopId, po.supplierId as number),
      this.db.query<RowDataPacket[]>(
        `SELECT l.*, i.unit AS stockUnit FROM purchaseorderline l LEFT JOIN ingredient i ON i.id = l.ingredientId
         WHERE l.poId = ? AND l.shopId = ? ORDER BY l.id`,
        [poId, shopId],
      ),
    ]);
    const currency = po.currency as string;
    const paper = new Paper(`Order ${po.poNumber as string}`, shop.name);
    paper.top({
      from: shop.name,
      fromLines: shop.lines,
      title: 'Purchase order',
      titleLines: [
        po.poNumber as string,
        longDay(po.madeDay as string),
        po.expectedDay ? `Deliver by ${longDay(po.expectedDay as string)}` : '',
      ],
      ...(po.status === 'draft'
        ? { warning: 'Draft. This order has not been placed.' }
        : po.status === 'cancelled'
          ? { warning: 'This order was cancelled.' }
          : {}),
    });
    paper.blocks([
      { label: 'Supplier', lines: supplier.lines },
      { label: 'Deliver to', lines: shop.deliverTo },
    ]);
    const discounted = lines.some((l) => Number(l.discountPercent ?? 0) > 0);
    paper.table(
      [
        { label: 'Item', width: 5 },
        { label: 'Your code', width: 2 },
        { label: 'Quantity', width: 2, align: 'end' },
        { label: `Price (${currency})`, width: 2, align: 'end' },
        ...(discounted
          ? [{ label: 'Discount', width: 1.4, align: 'end' as const }]
          : []),
        { label: `Amount (${currency})`, width: 2.2, align: 'end' },
      ],
      lines.map((l) => [
        {
          text: l.description as string,
          ...(Number(l.unitFactor ?? 1) > 1
            ? {
                sub: `${l.unitFactor as number} ${(l.stockUnit as string) ?? 'pieces'} in one ${l.unitName as string}`,
              }
            : {}),
        },
        (l.supplierSku as string | null) ?? '',
        `${(l.unitQuantity ?? l.quantityOrdered) as number} ${((l.unitName ?? l.stockUnit) as string | null) ?? ''}`.trim(),
        rate(l.unitPrice ?? l.unitCost, currency),
        ...(discounted
          ? [
              Number(l.discountPercent ?? 0)
                ? `${Number(l.discountPercent)}%`
                : '',
            ]
          : []),
        money(l.lineTotal, currency).slice(4),
      ]),
    );
    paper.totals([
      { label: 'Without tax', value: money(po.subtotal, currency) },
      ...(po.taxTotal === null
        ? []
        : [{ label: 'Tax', value: money(po.taxTotal, currency) }]),
      {
        label: po.taxTotal === null ? 'Total, tax not stated' : 'Total',
        value: money(po.total, currency),
        strong: true,
      },
    ]);
    return {
      name: `${po.poNumber as string}.pdf`,
      number: po.poNumber as string,
      supplierId: po.supplierId as number,
      shopName: shop.name,
      pdf: await paper.finish(),
    };
  }

  // Asks for prices, so it shows none. Who else was asked is not on it either.
  async request(shopId: number, requestId: number, supplierId: number) {
    const [r] = await this.db.query<RowDataPacket[]>(
      `SELECT r.*, DATE_FORMAT(r.answerBy, '%Y-%m-%d') AS answerDay, DATE_FORMAT(r.createdAt, '%Y-%m-%d') AS madeDay
       FROM pricerequest r JOIN pricerequestsupplier a ON a.requestId = r.id AND a.supplierId = ?
       WHERE r.id = ? AND r.shopId = ?`,
      [supplierId, requestId, shopId],
    );
    if (!r) throw new NotFoundException('Request not found');
    const [shop, supplier, lines] = await Promise.all([
      this.shopHead(shopId, r.outletId as number),
      this.supplierLines(shopId, supplierId),
      this.db.query<RowDataPacket[]>(
        `SELECT l.*, i.unit AS stockUnit FROM pricerequestline l LEFT JOIN ingredient i ON i.id = l.ingredientId
         WHERE l.requestId = ? AND l.shopId = ? ORDER BY l.id`,
        [requestId, shopId],
      ),
    ]);
    const paper = new Paper(`Price request ${r.number as string}`, shop.name);
    paper.top({
      from: shop.name,
      fromLines: shop.lines,
      title: 'Price request',
      titleLines: [
        r.number as string,
        longDay(r.madeDay as string),
        r.answerDay ? `Please answer by ${longDay(r.answerDay as string)}` : '',
      ],
      warning: 'This is a question about prices, not an order.',
    });
    paper.blocks([
      { label: 'Supplier', lines: supplier.lines },
      { label: 'Would be delivered to', lines: shop.deliverTo },
    ]);
    paper.table(
      [
        { label: 'Item', width: 5 },
        { label: 'Quantity', width: 2, align: 'end' },
        { label: 'Your price for one', width: 2.4, align: 'end' },
        { label: 'Delivery days', width: 1.8, align: 'end' },
      ],
      lines.map((l) => [
        {
          text: l.description as string,
          ...(Number(l.unitFactor) > 1
            ? {
                sub: `${l.unitFactor as number} ${(l.stockUnit as string) ?? 'pieces'} in one ${l.unitName as string}`,
              }
            : {}),
        },
        `${l.quantity as number} ${((l.unitName ?? l.stockUnit) as string | null) ?? ''}`.trim(),
        '',
        '',
      ]),
    );
    if (r.note) paper.text(r.note as string);
    return {
      name: `${r.number as string}.pdf`,
      number: r.number as string,
      supplierId,
      shopName: shop.name,
      pdf: await paper.finish(),
    };
  }

  // The same paper to the same address twice within a minute is one press too many.
  async queue(
    ctx: TenantContext,
    p: Omit<SendBuyingPaperJobPayload, 'message'> & { message?: string },
  ) {
    if (!p.email) throw new BadRequestException('An email address is needed');
    const key = createHash('sha256')
      .update(
        [
          p.paper,
          p.id,
          p.supplierId,
          p.email,
          p.message ?? '',
          Math.floor(Date.now() / 60_000),
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 40);
    await this.jobs.enqueue(
      ctx.shopId,
      'send_buying_paper',
      { ...p, message: p.message?.trim() || null },
      `buying-paper-${ctx.shopId}-${key}`,
    );
  }

  async deliver(shopId: number, p: SendBuyingPaperJobPayload) {
    const doc =
      p.paper === 'order'
        ? await this.order(shopId, p.id)
        : await this.request(shopId, p.id, p.supplierId);
    const [shop] = await this.db.query<RowDataPacket[]>(
      `SELECT email FROM shop WHERE id = ?`,
      [shopId],
    );
    const reply = (shop?.email as string | null) ?? null;
    const text = [
      p.message ??
        (p.paper === 'order'
          ? `Hello,\n\nplease find our order ${doc.number} attached.`
          : `Hello,\n\nplease send us your prices for the items on the attached list (${doc.number}).`),
      reply
        ? `Please answer to ${reply}. This address does not read replies.`
        : '',
      doc.shopName,
    ]
      .filter(Boolean)
      .join('\n\n');
    await sendEmailOrThrow(
      p.email,
      p.paper === 'order'
        ? `Order ${doc.number} from ${doc.shopName}`
        : `Price request ${doc.number} from ${doc.shopName}`,
      text,
      {
        fromName: doc.shopName,
        shopId,
        attachments: [{ filename: doc.name, content: doc.pdf }],
      },
    );
  }
}
