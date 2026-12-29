import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { minorUnitFactor } from '../common/currency-minor-units';
import {
  minorOf,
  orderParts,
  type Amounts,
  type OrderPart,
  type TaxGroup,
} from './company-rules';
import { execOn, inList, type Exec } from './company-core.service';

// What is still to be invoiced, which deposits are still open, and which orders are paid,
// read from the rows themselves each time. Amounts are in the smallest unit of the currency.

export interface OrderLineState {
  part: OrderPart;
  name: string;
  detail: string | null;
  unitPrice: number;
  taxType: string | null;
  // Invoiced already, less what a credit note gave back to be invoiced again.
  done: number;
  soFar: Amounts;
  left: number;
}

export interface OrderState {
  id: number;
  number: number;
  status: string;
  companyId: number;
  outletId: number;
  outletName: string;
  personId: number | null;
  quoteId: number | null;
  quoteNumber: string | null;
  poNumber: string | null;
  day: string;
  currency: string;
  taxInclusive: boolean;
  total: number;
  // Gross, not on an invoice yet.
  leftToInvoice: number;
  lines: OrderLineState[];
}

const BILLED = `SELECT l.orderId, SUM(IF(i.kind = 'invoice', l.total, IF(i.billAgain = 1, -l.total, 0))) AS billed
   FROM companyinvoiceline l JOIN companyinvoice i ON i.id = l.invoiceId
  WHERE l.shopId = ? AND i.companyId = ? AND l.kind IN ('item', 'delivery') AND i.kind IN ('invoice', 'credit')
  GROUP BY l.orderId`;

// The orders of a company with something left to invoice, or the ones that are asked for.
export async function orderStates(
  exec: Exec,
  shopId: number,
  companyId: number,
  orderIds?: number[],
): Promise<OrderState[]> {
  if (orderIds && !orderIds.length) return [];
  const orders = await exec(
    `SELECT o.id, o.shopOrderNumber, o.status, o.outletId, o.currency, o.total, o.deliveryFee, o.discountAmount,
            o.taxAmount, DATE_FORMAT(COALESCE(o.deliveryDate, o.createdAt), '%Y-%m-%d') AS day,
            co.companyId, co.personId, co.quoteId, co.poNumber, q.number AS quoteNumber, t.name AS outletName,
            s.taxInclusive
       FROM companyorder co
       JOIN \`order\` o ON o.id = co.orderId AND o.shopId = co.shopId AND o.awaitingPayment = 0
       JOIN shop s ON s.id = co.shopId
       LEFT JOIN outlet t ON t.id = o.outletId
       LEFT JOIN quote q ON q.id = co.quoteId
       LEFT JOIN (${BILLED}) b ON b.orderId = o.id
      WHERE co.shopId = ? AND co.companyId = ? AND o.status <> 'cancelled'
        ${orderIds ? `AND o.id IN (${inList(orderIds)})` : 'AND o.total - COALESCE(b.billed, 0) > 0'}
      ORDER BY o.id`,
    [shopId, companyId, shopId, companyId, ...(orderIds ?? [])],
  );
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id as number);
  const [items, invoiced] = await Promise.all([
    exec(
      `SELECT i.id, i.orderId, i.productName, i.variantLabel, i.quantity, i.priceAtPurchase, i.taxClassId, i.taxRate, i.taxAmount, c.type AS taxType
         FROM orderitem i LEFT JOIN taxclass c ON c.id = i.taxClassId WHERE i.orderId IN (${inList(ids)}) ORDER BY i.id`,
      ids,
    ),
    exec(
      `SELECT l.orderId, l.kind, COALESCE(p.orderItemId, l.orderItemId) AS orderItemId, i.kind AS paper,
              l.quantity, l.netAmount, l.taxAmount, l.discountAmount
         FROM companyinvoiceline l
         JOIN companyinvoice i ON i.id = l.invoiceId AND (i.kind = 'invoice' OR (i.kind = 'credit' AND i.billAgain = 1))
         LEFT JOIN companyinvoiceline p ON p.id = l.creditOfLineId
        WHERE l.shopId = ? AND l.kind IN ('item', 'delivery') AND l.orderId IN (${inList(ids)})`,
      [shopId, ...ids],
    ),
  ]);
  return orders.map((o) => {
    const currency = o.currency as string;
    const mine = items.filter((i) => i.orderId === o.id);
    const { parts, taxInclusive } = orderParts(
      {
        total: o.total as string,
        deliveryFee: o.deliveryFee as string,
        discountAmount: o.discountAmount as string,
        taxAmount: o.taxAmount as string,
        currency,
      },
      mine.map((i) => ({
        id: i.id as number,
        quantity: i.quantity as number,
        priceAtPurchase: i.priceAtPurchase as string,
        taxClassId: i.taxClassId as number | null,
        taxRate: i.taxRate as string | null,
        taxAmount: i.taxAmount as string | null,
      })),
      Boolean(o.taxInclusive),
    );
    const lines = parts.map((part): OrderLineState => {
      const item = mine.find((i) => i.id === part.itemId);
      let done = 0;
      const soFar = { net: 0, tax: 0, discount: 0 };
      for (const l of invoiced) {
        const same =
          l.orderId === o.id &&
          (part.itemId === null
            ? l.kind === 'delivery'
            : l.orderItemId === part.itemId);
        if (!same) continue;
        const sign = l.paper === 'invoice' ? 1 : -1;
        done += sign * Number(l.quantity ?? 0);
        soFar.net += sign * minorOf(l.netAmount as string, currency);
        soFar.tax += sign * minorOf(l.taxAmount as string, currency);
        soFar.discount += sign * minorOf(l.discountAmount as string, currency);
      }
      return {
        part,
        name: item ? (item.productName as string) : 'Delivery',
        detail: (item?.variantLabel as string | null) ?? null,
        unitPrice: item
          ? Number(item.priceAtPurchase)
          : Number(o.deliveryFee ?? 0),
        taxType: (item?.taxType as string | null) ?? null,
        done,
        soFar,
        left: Math.max(0, part.quantity - done),
      };
    });
    const leftToInvoice = lines.reduce(
      (sum, l) => sum + l.part.net + l.part.tax - l.soFar.net - l.soFar.tax,
      0,
    );
    return {
      id: o.id as number,
      number: o.shopOrderNumber as number,
      status: o.status as string,
      companyId: o.companyId as number,
      outletId: o.outletId as number,
      outletName: (o.outletName as string | null) ?? '',
      personId: o.personId as number | null,
      quoteId: o.quoteId as number | null,
      quoteNumber: o.quoteNumber as string | null,
      poNumber: o.poNumber as string | null,
      day: o.day as string,
      currency,
      taxInclusive,
      total: minorOf(o.total as string, currency),
      leftToInvoice,
      lines,
    };
  });
}

export interface OpenDeposit extends TaxGroup {
  lineId: number;
  invoiceId: number;
  invoiceNumber: string;
  orderId: number;
  taxType: string | null;
}

// Deposits that are not taken off an invoice yet, for each line of each deposit invoice.
export async function openDeposits(
  exec: Exec,
  shopId: number,
  by: { orderIds: number[] } | { invoiceId: number },
): Promise<OpenDeposit[]> {
  if ('orderIds' in by && !by.orderIds.length) return [];
  const values = 'orderIds' in by ? by.orderIds : [by.invoiceId];
  const rows = await exec(
    `SELECT d.id, d.invoiceId, d.orderId, d.taxClassId, d.taxRate, d.taxType, i.number, i.currency, d.netAmount, d.taxAmount,
            (SELECT COALESCE(SUM(c.netAmount), 0) FROM companyinvoiceline c WHERE c.creditOfLineId = d.id AND c.kind = 'deposit') AS creditedNet,
            (SELECT COALESCE(SUM(c.taxAmount), 0) FROM companyinvoiceline c WHERE c.creditOfLineId = d.id AND c.kind = 'deposit') AS creditedTax,
            (SELECT COALESCE(SUM(f.netAmount), 0) FROM companyinvoiceline f WHERE f.creditOfLineId = d.id AND f.kind = 'deposit_off') AS offNet,
            (SELECT COALESCE(SUM(f.taxAmount), 0) FROM companyinvoiceline f WHERE f.creditOfLineId = d.id AND f.kind = 'deposit_off') AS offTax,
            (SELECT COALESCE(SUM(b.netAmount), 0) FROM companyinvoiceline f JOIN companyinvoiceline b ON b.creditOfLineId = f.id
              WHERE f.creditOfLineId = d.id AND f.kind = 'deposit_off') AS backNet,
            (SELECT COALESCE(SUM(b.taxAmount), 0) FROM companyinvoiceline f JOIN companyinvoiceline b ON b.creditOfLineId = f.id
              WHERE f.creditOfLineId = d.id AND f.kind = 'deposit_off') AS backTax
       FROM companyinvoiceline d JOIN companyinvoice i ON i.id = d.invoiceId AND i.kind = 'deposit'
      WHERE d.shopId = ? AND d.kind = 'deposit' AND ${'orderIds' in by ? `d.orderId IN (${inList(values)})` : 'd.invoiceId = ?'}
      ORDER BY d.id`,
    [shopId, ...values],
  );
  return rows
    .map((r) => {
      const m = (v: unknown) => minorOf(v as string, r.currency as string);
      // Taken off is stored below zero, and so is taking that back.
      return {
        lineId: r.id as number,
        invoiceId: r.invoiceId as number,
        invoiceNumber: r.number as string,
        orderId: r.orderId as number,
        taxClassId: r.taxClassId as number | null,
        taxType: r.taxType as string | null,
        taxRate: r.taxRate === null ? null : Number(r.taxRate),
        net: m(r.netAmount) - m(r.creditedNet) + m(r.offNet) - m(r.backNet),
        tax: m(r.taxAmount) - m(r.creditedTax) + m(r.offTax) - m(r.backTax),
      };
    })
    .filter((d) => d.net + d.tax > 0);
}

// An order of a company is paid when all of it is on invoices and nothing is open on them.
// Undone when a payment turns out to be a mistake.
export async function refreshOrders(
  conn: PoolConnection,
  shopId: number,
  invoiceIds: number[],
) {
  if (!invoiceIds.length) return;
  const exec = execOn(conn);
  const touched = await exec(
    `SELECT DISTINCT l.orderId FROM companyinvoiceline l WHERE l.shopId = ? AND l.orderId IS NOT NULL AND l.invoiceId IN (${inList(invoiceIds)})`,
    [shopId, ...invoiceIds],
  );
  const ids = touched.map((r) => r.orderId as number).sort((a, b) => a - b);
  if (!ids.length) return;
  const rows = await exec(
    `SELECT o.id, o.paymentStatus, co.paidAt, o.total,
            (SELECT COALESCE(SUM(IF(i.kind = 'invoice', l.total, IF(i.billAgain = 1, -l.total, 0))), 0)
               FROM companyinvoiceline l JOIN companyinvoice i ON i.id = l.invoiceId AND i.kind IN ('invoice', 'credit')
              WHERE l.orderId = o.id AND l.kind IN ('item', 'delivery')) AS billed,
            (SELECT COUNT(*) FROM companyinvoice i
              WHERE i.kind IN ('invoice', 'deposit') AND i.total - i.paidAmount - i.creditedAmount > 0
                AND EXISTS (SELECT 1 FROM companyinvoiceline l WHERE l.invoiceId = i.id AND l.orderId = o.id)) AS openPapers
       FROM \`order\` o JOIN companyorder co ON co.orderId = o.id
      WHERE o.shopId = ? AND o.awaitingPayment = 0 AND o.id IN (${inList(ids)})`,
    [shopId, ...ids],
  );
  for (const r of rows) {
    const done =
      Number(r.total) - Number(r.billed) <= 0 && Number(r.openPapers) === 0;
    if (done && r.paymentStatus === 'unpaid') {
      await conn.query(
        `UPDATE \`order\` SET paymentStatus = 'paid' WHERE id = ? AND shopId = ? AND awaitingPayment = 0 AND paymentStatus = 'unpaid'`,
        [r.id, shopId],
      );
      await conn.query(
        `UPDATE companyorder SET paidAt = NOW(3) WHERE orderId = ? AND shopId = ? AND paidAt IS NULL`,
        [r.id, shopId],
      );
    } else if (!done && r.paidAt !== null) {
      await conn.query(
        `UPDATE \`order\` SET paymentStatus = 'unpaid' WHERE id = ? AND shopId = ? AND awaitingPayment = 0 AND paymentStatus = 'paid'`,
        [r.id, shopId],
      );
      await conn.query(
        `UPDATE companyorder SET paidAt = NULL WHERE orderId = ? AND shopId = ?`,
        [r.id, shopId],
      );
    }
  }
}

// Money a company paid that is not on an invoice, for each currency.
export async function unusedCredit(
  exec: Exec,
  shopId: number,
  companyIds: number[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!companyIds.length) return out;
  const rows = await exec(
    `SELECT p.companyId, p.currency,
            SUM(IF(p.direction = 'in', p.amount, -p.amount) - COALESCE(u.used, 0)) AS unused
       FROM companypayment p
       LEFT JOIN (SELECT x.paymentId, SUM(x.amount) AS used FROM companypaymentpart x WHERE x.shopId = ? GROUP BY x.paymentId) u ON u.paymentId = p.id
      WHERE p.shopId = ? AND p.voidedAt IS NULL AND p.companyId IN (${inList(companyIds)})
      GROUP BY p.companyId, p.currency`,
    [shopId, shopId, ...companyIds],
  );
  for (const r of rows)
    out.set(
      `${r.companyId as number}:${r.currency as string}`,
      minorOf(r.unused as string, r.currency as string),
    );
  return out;
}

export interface Exposure {
  currency: string;
  // Invoiced and not paid.
  invoiced: number;
  // Orders that are not on an invoice yet, less deposits.
  notInvoiced: number;
  unused: number;
  total: number;
}

// Everything a company would owe if all its open orders were invoiced today.
export async function exposureOf(
  exec: Exec,
  shopId: number,
  companyId: number,
  currency: string,
): Promise<Exposure> {
  const [[papers], [orders], [deposits], credit] = await Promise.all([
    exec(
      `SELECT COALESCE(SUM(total - paidAmount - creditedAmount), 0) AS open FROM companyinvoice
        WHERE shopId = ? AND companyId = ? AND currency = ? AND kind IN ('invoice', 'deposit')`,
      [shopId, companyId, currency],
    ),
    exec(
      `SELECT COALESCE(SUM(o.total - COALESCE(b.billed, 0)), 0) AS open
         FROM companyorder co JOIN \`order\` o ON o.id = co.orderId AND o.awaitingPayment = 0
         LEFT JOIN (${BILLED}) b ON b.orderId = o.id
        WHERE co.shopId = ? AND co.companyId = ? AND o.currency = ? AND o.status <> 'cancelled'`,
      [shopId, companyId, shopId, companyId, currency],
    ),
    // Deposit papers, less what was credited and taken off again.
    exec(
      `SELECT COALESCE(SUM(CASE WHEN l.kind = 'deposit' AND i.kind = 'deposit' THEN l.total
                                WHEN l.kind = 'deposit' THEN -l.total
                                WHEN i.kind = 'invoice' THEN l.total ELSE -l.total END), 0) AS open
         FROM companyinvoiceline l JOIN companyinvoice i ON i.id = l.invoiceId AND i.kind IN ('deposit', 'invoice', 'credit')
        WHERE i.shopId = ? AND i.companyId = ? AND i.currency = ? AND l.kind IN ('deposit', 'deposit_off')`,
      [shopId, companyId, currency],
    ),
    unusedCredit(exec, shopId, [companyId]),
  ]);
  const m = (r: RowDataPacket) => minorOf(r.open as string, currency);
  const unused = credit.get(`${companyId}:${currency}`) ?? 0;
  const invoiced = m(papers);
  const notInvoiced = Math.max(0, m(orders) - m(deposits));
  const factor = minorUnitFactor(currency);
  return {
    currency,
    invoiced: invoiced / factor,
    notInvoiced: notInvoiced / factor,
    unused: unused / factor,
    total: (invoiced + notInvoiced - unused) / factor,
  };
}
