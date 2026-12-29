import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import type { PostabRow } from '../db/types';
import type { TenantContext } from '../common/tenant-context';
import { roundMoney } from '../common/currency-minor-units';
import { PosAccessService } from './pos-access.service';
import { PosPaymentsService } from './pos-payments.service';
import { PosTabsService, toBillLine } from './pos-tabs.service';
import type { SalesQueryDto } from './pos.dto';

const PAGE = 30;
type Tab = PostabRow & RowDataPacket;

// Finished sales, as the till shows them: the list, the receipt, and who bought.
@Injectable()
export class PosSalesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: PosAccessService,
    private readonly tabs: PosTabsService,
    private readonly payments: PosPaymentsService,
  ) {}

  async list(ctx: TenantContext, query: SalesQueryDto) {
    const outletId = await this.access.outlet(ctx, query.outletId);
    const search = query.search?.trim();
    const number =
      search && /^#?\d+$/.test(search) ? search.replace('#', '') : null;
    const where = !search
      ? ''
      : number
        ? ' AND (o.shopOrderNumber = ? OR o.customerPhone LIKE ?)'
        : ' AND (o.customerName LIKE ? OR o.customerPhone LIKE ?)';
    const params = !search
      ? []
      : number
        ? [Number(number), `%${number}%`]
        : [`%${search}%`, `%${search}%`];
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT t.id AS tabId, t.clientKey, t.closedAt, o.id AS orderId, o.shopOrderNumber, o.total, o.currency, o.customerName,
              o.manualPaymentMethod, u.name AS staff,
              (SELECT COALESCE(SUM(r.refundAmount), 0) FROM orderreturn r WHERE r.orderId = o.id) AS refunded
         FROM \`order\` o JOIN postab t ON t.id = o.posTabId
         LEFT JOIN user u ON u.id = t.closedByUserId
        WHERE o.shopId = ? AND o.outletId = ? AND o.awaitingPayment = 0${where}
        ORDER BY o.id DESC LIMIT ? OFFSET ?`,
      [
        ctx.shopId,
        outletId,
        ...params,
        PAGE + 1,
        ((query.page ?? 1) - 1) * PAGE,
      ],
    );
    return {
      sales: rows.slice(0, PAGE).map((r) => ({
        key: r.clientKey as string,
        orderId: r.orderId as number,
        number: r.shopOrderNumber as number,
        total: String(Number(r.total)),
        refunded: String(Number(r.refunded)),
        currency: r.currency as string,
        customerName: r.customerName as string,
        method: r.manualPaymentMethod as string | null,
        staff: r.staff as string | null,
        at: r.closedAt as Date,
      })),
      more: rows.length > PAGE,
    };
  }

  // One finished sale, with everything its receipt prints.
  async one(ctx: TenantContext, key: string) {
    const tab = await this.access.tab(ctx, key);
    const orderId = await this.payments.orderOf(ctx.shopId, tab.id);
    const lines = (await this.tabs.linesOf([tab.id])).get(tab.id)!;
    const [settings, bill, view, heads, items, refunds] = await Promise.all([
      this.access.settings(ctx.shopId),
      this.tabs.bill(tab, lines.map(toBillLine)),
      this.tabs.views([tab as Tab]),
      this.db.query<RowDataPacket[]>(
        `SELECT o.shopOrderNumber, o.createdAt, s.name, s.displayName, s.trn, s.timezone, ot.name AS outletName, ot.phone AS outletPhone, u.name AS staff
           FROM \`order\` o JOIN shop s ON s.id = o.shopId JOIN outlet ot ON ot.id = o.outletId
           LEFT JOIN user u ON u.id = o.createdByUserId
          WHERE o.id = ? AND o.shopId = ? AND o.awaitingPayment = 0`,
        [orderId, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT oi.id, oi.productName, oi.variantLabel, oi.quantity, oi.priceAtPurchase, oi.note,
                COALESCE((SELECT SUM(ri.quantity) FROM orderreturnitem ri WHERE ri.orderItemId = oi.id), 0) AS returned
           FROM orderitem oi JOIN \`order\` o ON o.id = oi.orderId
          WHERE oi.orderId = ? AND o.shopId = ? AND o.awaitingPayment = 0 ORDER BY oi.id`,
        [orderId, ctx.shopId],
      ),
      this.db.query<RowDataPacket[]>(
        `SELECT p.method, p.amount, p.roundingAmount, p.createdAt, u.name AS \`by\` FROM pospayment p LEFT JOIN user u ON u.id = p.userId
          WHERE p.tabId = ? AND p.kind = 'refund' AND p.amount > 0 ORDER BY p.id`,
        [tab.id],
      ),
    ]);
    const head = heads[0];
    return {
      key: tab.clientKey,
      orderId,
      number: head.shopOrderNumber as number,
      at: head.createdAt as Date,
      timezone: head.timezone as string,
      staff: head.staff as string | null,
      customer: view[0].customer,
      shop: {
        name: (head.displayName as string | null) || (head.name as string),
        trn: head.trn as string | null,
        outlet: head.outletName as string,
        phone: head.outletPhone as string | null,
        footer: settings.receiptFooter,
      },
      currency: bill.currency,
      taxInclusive: bill.taxInclusive,
      lines: items.map((i, n) => ({
        id: i.id as number,
        name: i.productName as string,
        variantLabel: i.variantLabel as string | null,
        quantity: i.quantity as number,
        returned: Number(i.returned),
        unitPrice: String(Number(i.priceAtPurchase)),
        note: i.note as string | null,
        // Chosen with the line above it. The order was made from the bill, line for line.
        chosen: items.length === bill.lines.length && !!bill.lines[n].parentId,
      })),
      table: view[0].tables.map((t) => t.name).join(', ') || null,
      guests: view[0].guests,
      subtotal: String(
        roundMoney(
          Number(bill.subtotal) + Number(bill.service?.amount ?? 0),
          bill.currency,
        ),
      ),
      discount: bill.discount
        ? { amount: bill.discount.amount, code: bill.discount.code }
        : null,
      priceList: bill.priceList
        ? { name: bill.priceList.name, saved: bill.priceList.saved }
        : null,
      tax: bill.tax,
      taxes: bill.taxes,
      total: bill.total,
      payments: view[0].payments,
      refunds: refunds.map((r) => ({
        method: r.method as string,
        amount: String(Number(r.amount)),
        rounding:
          r.roundingAmount === null ? null : String(Number(r.roundingAmount)),
        by: r.by as string | null,
        at: r.createdAt as Date,
      })),
      canRefund: this.access.can(ctx, settings).refund,
      // The same rule as a refund from the orders page.
      canCredit:
        view[0].customer !== null && ['admin', 'manager'].includes(ctx.role),
    };
  }

  async findCustomers(ctx: TenantContext, search: string) {
    await this.access.assertOn(ctx.shopId);
    const digits = search.replace(/[^0-9]/g, '');
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT id, name, phone FROM customer
        WHERE shopId = ? AND (name LIKE ? OR phone LIKE ?${digits.length > 3 ? ` OR REGEXP_REPLACE(phone, '[^0-9]', '') LIKE ?` : ''})
        ORDER BY name LIMIT 12`,
      [
        ctx.shopId,
        `%${search}%`,
        `%${search}%`,
        ...(digits.length > 3 ? [`%${digits.replace(/^0+/, '')}%`] : []),
      ],
    );
    return rows.map((r) => ({
      id: r.id as number,
      name: r.name as string,
      phone: r.phone as string,
    }));
  }
}
