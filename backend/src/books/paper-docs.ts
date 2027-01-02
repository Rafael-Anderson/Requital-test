import type { RowDataPacket } from 'mysql2/promise';
import { partOfLine } from '../buying/buying-rules';
import {
  MARKETPLACE_ORDER_CHANNELS,
  NOON_ORDER_CHANNEL,
  UDORA_ORDER_CHANNEL,
} from '../channels/marketplace-channels';
import { minorUnitFactor } from '../common/currency-minor-units';
import type { Exec } from '../company-sales/company-core.service';
import { minorOf } from '../company-sales/company-rules';
import type { Journal, Role } from './book-accounts';
import type { BookShop } from './book-core.service';
import {
  addMonths,
  BookProblem,
  lastDayOfMonth,
  merge,
  monthsDone,
  straightLine,
  totalOf,
  type Line,
  type Target,
} from './book-lines';
import { loadOrders, orderLines } from './order-doc';

// What each paper says the books should show, as of a moment. Nothing here writes and
// nothing is worked out from today's prices or tax: only amounts that were saved count.

export interface StockLine {
  ingredientId: number;
  outletId: number | null;
  // Above zero comes in.
  quantity: number;
  // Smallest units of the paper's currency. Left out: at average cost. NULL: not known.
  value?: number | null;
  // For a cost shared over goods: how many pieces it was shared over.
  of?: number;
  against: Role;
}

export interface Doc {
  currency: string;
  journal: Journal;
  text: string;
  lines: Line[];
  stock?: StockLine[];
  // The day on the paper. Without one it is the day it happened.
  day?: string;
  // It can have begun before the books did: what was so by then is in the opening balances
  // and only the rest is posted.
  baseline?: boolean;
}
const isEarly = (shop: BookShop, at: unknown) =>
  shop.start !== null && (at as Date) < shop.start;

export interface Ask {
  exec: Exec;
  shop: BookShop;
  id: number;
  asOf: Date;
}
// NULL: this paper has nothing to do with the books.
type Reader = (ask: Ask) => Promise<Doc | null>;

// What the shop had and owed on its first day.
export interface Opening {
  // The moment the books begin.
  at: string;
  // Smallest units, above zero what the shop has or is owed, for each part.
  bank: number;
  cash: number;
  safe: number;
  card: number;
  taxOwed: number;
  staff: number;
  loans: number;
  capital: number;
  riderCash: number;
  gateway: { detail: string; amount: number }[];
  marketplace: { detail: string; amount: number }[];
  customers: Owner[];
  prepaidSales: Owner[];
  suppliers: { supplierId: number | null; amount: number }[];
  // The part of it that somebody typed.
  extraSuppliers: { supplierId: number | null; amount: number }[];
  unbilled: number;
  giftCards: number;
  storeCredit: number;
  stock: { ingredientId: number; quantity: number; value: number | null }[];
}
interface Owner {
  customerId: number | null;
  companyId: number | null;
  amount: number;
}

// Delivery apps that take the customer's money and pay the shop later.
export const APPS: readonly string[] = [
  ...MARKETPLACE_ORDER_CHANNELS,
  NOON_ORDER_CHANNEL,
  UDORA_ORDER_CHANNEL,
];

const PLACES: Record<string, Role> = {
  bank: 'bank',
  cash: 'safe',
  safe: 'safe',
  card: 'card',
  staff: 'staff',
  owner: 'capital',
};
export const placeOf = (way: string): Role => PLACES[way] ?? 'to_sort';
const journalOf = (way: string): Journal =>
  way === 'bank'
    ? 'bank'
    : way === 'cash' || way === 'safe'
      ? 'cash'
      : way === 'card'
        ? 'cards'
        : 'general';

const COMPANY_WAYS: Record<string, { to: Target; detail: string | null }> = {
  bank: { to: 'bank', detail: null },
  cheque: { to: 'bank', detail: null },
  cash: { to: 'safe', detail: null },
  card: { to: 'gateway', detail: 'card machine' },
};

// ------------------------------------------------------------------ orders

const order: Reader = async ({ exec, shop, id, asOf }) => {
  const facts = (await loadOrders(exec, shop.id, [id])).get(id);
  if (!facts) return null;
  const held =
    facts.deliveredAt && facts.deliveredAt <= asOf
      ? await exec(
          `SELECT ingredientId, SUM(quantity) AS quantity FROM orderstockconsumption
            WHERE shopId = ? AND orderId = ? AND createdAt <= ? GROUP BY ingredientId`,
          [shop.id, id, asOf],
        )
      : [];
  return {
    currency: facts.currency,
    baseline: true,
    journal: 'sales',
    text: `Order #${facts.number}`,
    lines: orderLines(facts, asOf),
    stock: held.map((h) => ({
      ingredientId: h.ingredientId as number,
      outletId: facts.outletId,
      quantity: -Number(h.quantity),
      against: 'cogs',
    })),
  };
};

// A company pays invoices and not orders. Its money waits under "Paid by customers, not
// delivered yet" until the goods on the invoice are delivered. Credit notes are here too.
const company: Reader = async ({ exec, shop, id, asOf }) => {
  const [who] = await exec(
    `SELECT id, name FROM company WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!who) return null;
  const day = shopDayOf(shop, asOf);
  const [invoices, lines, parts] = await Promise.all([
    exec(
      `SELECT id, kind, currency, billAgain, creditOfId, DATE_FORMAT(issuedOn, '%Y-%m-%d') AS day FROM companyinvoice
        WHERE shopId = ? AND companyId = ? AND kind IN ('invoice', 'deposit', 'credit')`,
      [shop.id, id],
    ),
    exec(
      `SELECT l.*, i.currency, p.kind AS ofKind, COALESCE(l.orderId, p.orderId) AS forOrder FROM companyinvoiceline l
         JOIN companyinvoice i ON i.id = l.invoiceId
         LEFT JOIN companyinvoiceline p ON p.id = l.creditOfLineId
        WHERE l.shopId = ? AND i.companyId = ? AND i.kind IN ('invoice', 'deposit', 'credit')`,
      [shop.id, id],
    ),
    exec(
      `SELECT x.invoiceId, SUM(x.amount) AS amount FROM companypaymentpart x
         JOIN companypayment p ON p.id = x.paymentId AND p.voidedAt IS NULL AND p.paidOn <= ?
        WHERE x.shopId = ? AND p.companyId = ? GROUP BY x.invoiceId`,
      [day, shop.id, id],
    ),
  ]);
  const currency =
    (invoices[0]?.currency as string | undefined) ?? shop.currency;
  if (invoices.some((i) => i.currency !== currency))
    throw new BookProblem(
      `${who.name as string} has invoices in more than one currency. Enter these by hand.`,
    );
  const ids = [
    ...new Set(
      lines.flatMap((l) => (l.forOrder ? [l.forOrder as number] : [])),
    ),
  ];
  const orders = await loadOrders(exec, shop.id, ids);
  const isOut = (orderId: unknown) => {
    const o = orders.get(orderId as number);
    return Boolean(o?.deliveredAt && !o.cancelled && o.deliveredAt <= asOf);
  };
  const m = (v: unknown) => minorOf(v as string, currency);
  const out: Line[] = [];
  const tags = { companyId: id };
  const credited = new Map<number, number>();
  for (const i of invoices) {
    if (i.kind !== 'credit' || i.billAgain || (i.day as string) > day) continue;
    for (const l of lines.filter((x) => x.invoiceId === i.id)) {
      if (!isOut(l.forOrder)) continue;
      if (l.kind === 'deposit' || l.kind === 'deposit_off') continue;
      const tax = {
        taxKind: taxWord(l.taxType, l.taxRate),
        taxRate: l.taxRate === null ? null : Number(l.taxRate),
        outletId: (l.outletId as number | null) ?? null,
      };
      out.push({ to: 'returns', amount: m(l.netAmount), ...tags, ...tax });
      out.push({ to: 'tax_out', amount: m(l.taxAmount), ...tags, ...tax });
      out.push({ to: 'receivable', amount: -m(l.total), ...tags });
      const of = i.creditOfId as number;
      credited.set(of, (credited.get(of) ?? 0) + m(l.total));
    }
  }
  let settled = 0;
  for (const p of parts) {
    const done = lines
      .filter((l) => l.invoiceId === p.invoiceId && isOut(l.forOrder))
      .reduce((n, l) => n + m(l.total), 0);
    settled += Math.max(
      0,
      Math.min(m(p.amount), done - (credited.get(p.invoiceId as number) ?? 0)),
    );
  }
  if (settled) {
    out.push({ to: 'prepaid_sales', amount: settled, ...tags });
    out.push({ to: 'receivable', amount: -settled, ...tags });
  }
  return {
    currency,
    baseline: true,
    journal: 'sales',
    text: `Invoices of ${who.name as string}`,
    lines: merge(out),
  };
};

const taxWord = (type: unknown, rate: unknown) =>
  type === 'zero' || type === 'exempt'
    ? type
    : type === 'out_of_scope'
      ? 'none'
      : rate === null
        ? 'unknown'
        : Number(rate) > 0
          ? 'standard'
          : 'none';

const shopDayOf = (shop: BookShop, at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: shop.timezone }).format(at);

const companypayment: Reader = async ({ exec, shop, id }) => {
  const [p] = await exec(
    `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS day, c.name, g.gateway FROM companypayment p
       JOIN company c ON c.id = p.companyId LEFT JOIN companycharge g ON g.id = p.chargeId
      WHERE p.id = ? AND p.shopId = ?`,
    [id, shop.id],
  );
  if (!p) return null;
  const currency = p.currency as string;
  const amount =
    minorOf(p.amount as string, currency) * (p.direction === 'out' ? -1 : 1);
  const way =
    p.method === 'card_online'
      ? { to: 'gateway' as const, detail: (p.gateway as string | null) ?? null }
      : (COMPANY_WAYS[p.method as string] ?? {
          to: await choice(exec, shop.id, 'companypayment', id),
          detail: null,
        });
  return {
    currency,
    day: p.day as string,
    journal: way.to === 'bank' ? 'bank' : way.to === 'safe' ? 'cash' : 'cards',
    text: `${p.number as string} from ${p.name as string}`,
    lines: p.voidedAt
      ? []
      : [
          {
            ...way,
            amount,
            outletId: (p.outletId as number | null) ?? null,
          },
          {
            to: 'prepaid_sales',
            amount: -amount,
            companyId: p.companyId as number,
          },
        ],
  };
};

async function choice(
  exec: Exec,
  shopId: number,
  source: string,
  id: number,
  otherwise: Target = 'to_sort',
): Promise<Target> {
  const [c] = await exec(
    `SELECT accountId FROM bookchoice WHERE shopId = ? AND source = ? AND sourceId = ?`,
    [shopId, source, id],
  );
  return c ? `acc:${c.accountId as number}` : otherwise;
}

// ---------------------------------------------------- credit and gift cards

// Credit a shop gives by itself, or for points. Credit that belongs to an order or a return
// is part of that order.
const storecredit: Reader = async ({ exec, shop, id }) => {
  const [e] = await exec(
    `SELECT * FROM storecreditentry WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!e || e.orderId || e.returnId) return null;
  if (!['grant', 'deduct'].includes(e.entryType as string)) return null;
  const currency = e.currency as string;
  const amount = minorOf(e.amount as string, currency);
  const points = String(e.idempotencyKey ?? '').startsWith('loyalty:');
  return {
    currency,
    journal: 'general',
    text: points ? 'Loyalty points used' : 'Store credit given by hand',
    lines: [
      { to: 'discounts', amount, taxKind: 'none', taxRate: 0 },
      { to: 'store_credit', amount: -amount },
    ],
  };
};

// A gift card that staff made without a sale. One that was sold is part of its order.
const giftcard: Reader = async ({ exec, shop, id }) => {
  const [g] = await exec(`SELECT * FROM giftcard WHERE id = ? AND shopId = ?`, [
    id,
    shop.id,
  ]);
  if (!g) return null;
  const currency = g.currency as string;
  const all = minorOf(g.initialValue as string, currency);
  const left = minorOf(g.remainingBalance as string, currency);
  const off = g.status === 'disabled';
  const free = { taxKind: 'none', taxRate: 0 };
  const doc: Doc = {
    currency,
    journal: 'general',
    text: 'Gift card made by hand',
    lines: [],
  };
  const inOpening =
    shop.startDate !== null &&
    shopDayOf(shop, g.createdAt as Date) < shop.startDate;
  if (g.purchaseOrderId || inOpening) {
    // Its value came into the books another way. Switched off, nothing is owed for it.
    doc.text = 'Gift card switched off';
    if (off)
      doc.lines = [
        { to: 'gift_cards', amount: left },
        { to: 'other_income', amount: -left, ...free },
      ];
    return doc;
  }
  // Switched off: only what was used already stays.
  const amount = off ? all - left : all;
  // Sold at the counter or given away? Only a person knows, so it is asked.
  const to = await choice(exec, shop.id, 'giftcard', id, 'to_sort');
  doc.lines = [
    { to, amount, ...(to === 'discounts' && free) },
    { to: 'gift_cards', amount: -amount },
  ];
  return doc;
};

// --------------------------------------------------------------------- till

// Cash that was typed for the tills at the start, less what the tills had counted: it is in
// the first till that is opened without a count of its own.
async function neverCounted(exec: Exec, shop: BookShop, shiftId: number) {
  const o = openingOf(shop);
  if (!o?.cash) return 0;
  const at = new Date(o.at);
  const [first] = await exec(
    `SELECT MIN(p.id) AS id FROM posshift p WHERE p.shopId = ? AND p.openedAt >= ?
        AND NOT EXISTS (SELECT 1 FROM posshift q WHERE q.tillId = p.tillId AND q.id < p.id AND q.closedAt IS NOT NULL)`,
    [shop.id, at],
  );
  if (first?.id !== shiftId) return 0;
  const [counted] = await exec(
    `SELECT COALESCE(SUM(c.counted), 0) AS n FROM posshiftcount c WHERE c.method = 'cash'
        AND c.shiftId IN (SELECT MAX(id) FROM posshift WHERE shopId = ? AND closedAt < ? GROUP BY tillId)`,
    [shop.id, at],
  );
  return Math.max(0, o.cash - minorOf(counted.n as string, shop.currency));
}

const shift: Reader = async ({ exec, shop, id, asOf }) => {
  const [s] = await exec(
    `SELECT s.*, t.name AS till FROM posshift s JOIN postill t ON t.id = s.tillId WHERE s.id = ? AND s.shopId = ?`,
    [id, shop.id],
  );
  if (!s) return null;
  const currency = s.currency as string;
  const m = (v: unknown) => minorOf(v as string, currency);
  const tags = { outletId: s.outletId as number };
  const lines: Line[] = [];
  // Cash that was put in or taken out between two openings came from the shop's own cash.
  const [last] = await exec(
    `SELECT c.counted FROM posshift p JOIN posshiftcount c ON c.shiftId = p.id AND c.method = 'cash'
      WHERE p.shopId = ? AND p.tillId = ? AND p.id < ? AND p.closedAt IS NOT NULL ORDER BY p.id DESC LIMIT 1`,
    [shop.id, s.tillId, id],
  );
  const moved =
    m(s.openingCash) -
    (last ? m(last.counted) : await neverCounted(exec, shop, id));
  if (moved)
    lines.push(
      { to: 'cash', amount: moved, ...tags },
      { to: 'safe', amount: -moved, ...tags },
    );
  if (s.closedAt && (s.closedAt as Date) <= asOf) {
    const counts = await exec(
      `SELECT method, expected, counted FROM posshiftcount WHERE shiftId = ? AND counted IS NOT NULL`,
      [id],
    );
    for (const c of counts) {
      const apart = m(c.counted) - m(c.expected);
      const to: Target | null =
        c.method === 'cash'
          ? 'cash'
          : c.method === 'card_terminal'
            ? 'gateway'
            : null;
      // A bank transfer or "other" is counted by looking, not by money in a drawer.
      if (!apart || !to) continue;
      lines.push(
        {
          to,
          amount: apart,
          ...tags,
          ...(to === 'gateway' && { detail: 'card machine' }),
        },
        { to: 'cash_diff', amount: -apart, ...tags },
      );
    }
  }
  return {
    currency,
    baseline: isEarly(shop, s.openedAt),
    journal: 'cash',
    text: `Till ${s.till as string}`,
    lines,
  };
};

const cashmove: Reader = async ({ exec, shop, id }) => {
  const [c] = await exec(
    `SELECT c.*, s.currency, s.outletId FROM poscashmove c JOIN posshift s ON s.id = c.shiftId WHERE c.id = ? AND c.shopId = ?`,
    [id, shop.id],
  );
  if (!c) return null;
  const currency = c.currency as string;
  const amount =
    minorOf(c.amount as string, currency) * (c.direction === 'in' ? 1 : -1);
  const tags = { outletId: c.outletId as number };
  // Until a person says what it was for it counts as money still in the shop.
  const other = await choice(exec, shop.id, 'cashmove', id, 'safe');
  return {
    currency,
    journal: 'cash',
    text: `Cash ${c.direction === 'in' ? 'into' : 'out of'} the till: ${c.reason as string}`,
    lines: [
      { to: 'cash', amount, ...tags },
      { to: other, amount: -amount, ...tags },
    ],
  };
};

const handover: Reader = async ({ exec, shop, id }) => {
  const [h] = await exec(
    `SELECT h.*, d.name FROM drivercashhandover h JOIN driver d ON d.id = h.driverId WHERE h.id = ? AND h.shopId = ?`,
    [id, shop.id],
  );
  if (!h) return null;
  const currency = h.currency as string;
  const got = minorOf(h.received as string, currency);
  const expected = minorOf(h.expected as string, currency);
  const tags = { outletId: (h.outletId as number | null) ?? null };
  return {
    currency,
    journal: 'cash',
    text: `Cash from ${h.name as string}`,
    lines: merge([
      { to: 'safe', amount: got, ...tags },
      { to: 'cash_diff', amount: expected - got, ...tags },
      { to: 'rider_cash', amount: -expected, ...tags },
    ]),
  };
};

// ------------------------------------------------------------------- buying

const receipt: Reader = async ({ exec, shop, id }) => {
  const rows = await exec(
    `SELECT l.ingredientId, l.quantity, l.lineTotal, l.currency, r.outletId, po.supplierId, po.poNumber
       FROM purchaseorderreceiptline l JOIN purchaseorderreceipt r ON r.id = l.receiptId
       JOIN purchaseorder po ON po.id = r.poId
      WHERE l.receiptId = ? AND l.shopId = ? ORDER BY l.id`,
    [id, shop.id],
  );
  if (!rows.length) return null;
  const currency = rows[0].currency as string;
  const back = (rows[0].quantity as number) < 0;
  return {
    currency,
    journal: 'purchases',
    text: `${rows[0].poNumber as string} ${back ? 'taken back' : 'received'}`,
    lines: [],
    stock: rows.map((r) => ({
      ingredientId: r.ingredientId as number,
      outletId: r.outletId as number,
      quantity: r.quantity as number,
      value: signed(minorOf(r.lineTotal as string, currency), back),
      against: 'unbilled',
    })),
  };
};
const signed = (v: number, back: boolean) => (back ? -Math.abs(v) : v);

// Freight and customs, on the goods they were shared over, once those are here.
const pocost: Reader = async ({ exec, shop, id }) => {
  const rows = await exec(
    `SELECT c.currency, c.voidedAt, c.kind, c.createdAt, c.poId, s.amount, l.ingredientId, l.quantityReceived, po.outletId, po.poNumber
       FROM purchaseordercost c JOIN purchaseordercostshare s ON s.costId = c.id
       JOIN purchaseorderline l ON l.id = s.poLineId JOIN purchaseorder po ON po.id = c.poId
      WHERE c.id = ? AND c.shopId = ? ORDER BY l.ingredientId`,
    [id, shop.id],
  );
  if (!rows.length) return null;
  const currency = rows[0].currency as string;
  const lines: Line[] = [];
  const stock: StockLine[] = [];
  if (!rows[0].voidedAt)
    for (const r of rows) {
      const amount = minorOf(r.amount as string, currency);
      if (!amount || !(r.quantityReceived as number)) continue;
      stock.push({
        ingredientId: r.ingredientId as number,
        outletId: r.outletId as number,
        quantity: 0,
        value: amount,
        of: r.quantityReceived as number,
        against: 'unbilled',
      });
    }
  const [early] = await exec(
    `SELECT 1 FROM purchaseorderreceipt WHERE shopId = ? AND poId = ? AND receivedAt < ? LIMIT 1`,
    [shop.id, rows[0].poId, shop.start ?? new Date(0)],
  );
  return {
    currency,
    baseline: Boolean(early) && isEarly(shop, rows[0].createdAt),
    journal: 'purchases',
    text: `${rows[0].poNumber as string} ${rows[0].kind === 'customs' ? 'customs' : rows[0].kind === 'freight' ? 'freight' : 'extra cost'}`,
    lines,
    stock,
  };
};

const supplierbill: Reader = async ({ exec, shop, id }) => {
  const [b] = await exec(
    `SELECT b.*, DATE_FORMAT(b.billDate, '%Y-%m-%d') AS day, s.name FROM supplierbill b JOIN supplier s ON s.id = b.supplierId
      WHERE b.id = ? AND b.shopId = ?`,
    [id, shop.id],
  );
  if (!b) return null;
  const currency = b.currency as string;
  const doc: Doc = {
    currency,
    day: b.day as string,
    journal: 'purchases',
    text: `${b.kind === 'credit' ? 'Credit note' : 'Bill'} ${(b.supplierNumber as string | null) ?? (b.number as string)} of ${b.name as string}`,
    lines: [],
  };
  if (b.status !== 'confirmed') return doc;
  const [rows, costs, label] = await Promise.all([
    exec(
      `SELECT l.*, p.lineTotal AS orderTotal, p.quantityOrdered, p.outletId AS lineOutletId FROM supplierbillline l
         LEFT JOIN (SELECT x.id, x.lineTotal, x.quantityOrdered, y.outletId FROM purchaseorderline x JOIN purchaseorder y ON y.id = x.poId) p ON p.id = l.poLineId
        WHERE l.billId = ? AND l.shopId = ? ORDER BY l.id`,
      [id, shop.id],
    ),
    // Freight and customs on the orders of this bill that wait for a bill.
    exec(
      `SELECT DISTINCT c.kind FROM purchaseordercost c
        WHERE c.shopId = ? AND c.voidedAt IS NULL AND c.currency = ?
          AND c.poId IN (SELECT DISTINCT l.poId FROM supplierbillline l WHERE l.billId = ? AND l.poId IS NOT NULL)`,
      [shop.id, currency, id],
    ),
    exec(
      `SELECT labelId FROM booklabellink WHERE shopId = ? AND source = 'supplierbill' AND sourceId = ?`,
      [shop.id, id],
    ),
  ]);
  const shared = new Set(costs.map((c) => c.kind as string));
  const factor = minorUnitFactor(currency);
  const m = (v: unknown) => minorOf(v as string, currency);
  const out: Line[] = [];
  for (const r of rows) {
    const net = m(r.lineTotal);
    const tax = m(r.taxAmount);
    const tags = {
      outletId:
        (r.lineOutletId as number | null) ??
        (b.outletId as number | null) ??
        null,
      supplierId: b.supplierId as number,
      labelId: (label[0]?.labelId as number | undefined) ?? null,
      taxKind: r.taxKind as string,
      taxRate: Number(r.taxRate),
    };
    if (r.poLineId) {
      // What was put down for these goods when they came.
      const known = Math.round(
        partOfLine(
          Number(r.orderTotal),
          r.quantityOrdered as number,
          0,
          Number(r.stockQuantity),
          currency,
        ) * factor,
      );
      // The tax goes by the bill: it is kept with what the bill says.
      out.push({ to: 'unbilled', amount: known, ...tags });
      out.push({ to: 'price_diff', amount: net - known, ...tags });
    } else if (r.ingredientId)
      out.push({ to: 'unbilled', amount: net, ...tags });
    else if (
      shared.has(r.category as string) ||
      (r.category === 'freight' && shared.has('other'))
    )
      out.push({ to: 'unbilled', amount: net, ...tags });
    else
      out.push({
        to: `cat:${(r.category as string | null) ?? 'other'}`,
        amount: net,
        ...tags,
      });
    if (tax) out.push({ to: 'tax_in', amount: tax, ...tags });
    if (tax && r.taxKind === 'reverse')
      out.push({ to: 'tax_out', amount: -tax, ...tags });
  }
  const owed = totalOf(out);
  // A few fils between the paper's own total and its lines stay visible.
  const total = m(b.total);
  if (owed !== total)
    out.push({
      to: 'price_diff',
      amount: total - owed,
      supplierId: b.supplierId as number,
      outletId: (b.outletId as number | null) ?? null,
    });
  out.push({
    to: 'payable',
    amount: -total,
    supplierId: b.supplierId as number,
  });
  const sign = b.kind === 'credit' ? -1 : 1;
  doc.lines = merge(out.map((l) => ({ ...l, amount: l.amount * sign })));
  return doc;
};

const supplierpayment: Reader = async ({ exec, shop, id }) => {
  const [p] = await exec(
    `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS day, s.name FROM supplierpayment p JOIN supplier s ON s.id = p.supplierId
      WHERE p.id = ? AND p.shopId = ?`,
    [id, shop.id],
  );
  if (!p) return null;
  const currency = p.currency as string;
  const sign = p.direction === 'in' ? -1 : 1;
  const amount = minorOf(p.amount as string, currency) * sign;
  const way = p.method as string;
  const supplierId = p.supplierId as number;
  const doc: Doc = {
    currency,
    day: p.day as string,
    journal: journalOf(way),
    text: `${p.number as string} to ${p.name as string}`,
    lines: [],
  };
  // A credit note used on a bill moves no money and leaves what is owed the same.
  if (p.voidedAt || way === 'credit') return doc;
  // A bill in another currency is taken off at the rate it was booked in with. What the
  // money cost more or less by now is an exchange difference.
  const parts =
    currency === shop.currency
      ? []
      : await exec(
          `SELECT x.amount, d.rate FROM supplierpaymentpart x
             JOIN bookdoc d ON d.shopId = x.shopId AND d.source = 'supplierbill' AND d.sourceId = x.billId
            WHERE x.paymentId = ? AND x.shopId = ?`,
          [id, shop.id],
        );
  let rest = amount;
  for (const x of parts) {
    const part = minorOf(x.amount as string, currency) * sign;
    rest -= part;
    doc.lines.push({
      to: 'payable',
      amount: part,
      supplierId,
      rate: Number(x.rate),
    });
  }
  doc.lines.push(
    { to: 'payable', amount: rest, supplierId },
    {
      to: placeOf(way),
      amount: -amount,
      outletId: (p.outletId as number | null) ?? null,
    },
  );
  doc.lines = merge(doc.lines);
  return doc;
};

// ------------------------------------------------------ stock without a paper

const movement: Reader = async ({ exec, shop, id }) => {
  const [r] = await exec(
    `SELECT m.*, i.name FROM stockmovement m JOIN ingredient i ON i.id = m.ingredientId WHERE m.id = ? AND m.shopId = ?`,
    [id, shop.id],
  );
  if (!r || !r.delta) return null;
  const delta = r.delta as number;
  const wasBought =
    r.type === 'RECEIVED' ||
    (r.type === 'ADJUSTMENT' && r.reason === 'received');
  const against: Role = wasBought
    ? 'unbilled'
    : r.reason === 'damaged' && delta < 0
      ? 'waste'
      : 'stock_diff';
  return {
    currency: shop.currency,
    journal: 'general',
    text: `${against === 'waste' ? 'Waste' : wasBought ? 'Stock added' : 'Stock corrected'}: ${r.name as string}`,
    lines: [],
    stock: [
      {
        ingredientId: r.ingredientId as number,
        outletId: r.outletId as number,
        quantity: delta,
        against,
      },
    ],
  };
};

// Somebody looked at a difference between the shelf and the books and put it right. What
// orders took and did not deliver yet is still the shop's own.
export const SHELF = `SELECT i.id AS ingredientId, i.name,
    COALESCE((SELECT SUM(x.stockQuantity) FROM outletingredientstock x WHERE x.ingredientId = i.id), 0)
    + COALESCE((SELECT SUM(c.quantity) FROM orderstockconsumption c JOIN \`order\` o ON o.id = c.orderId
        WHERE c.shopId = i.shopId AND c.ingredientId = i.id AND o.awaitingPayment = 0 AND o.status NOT IN ('delivered', 'cancelled')), 0) AS shelf,
    COALESCE(v.quantity, 0) AS books
  FROM ingredient i LEFT JOIN stockvalue v ON v.shopId = i.shopId AND v.ingredientId = i.id
 WHERE i.shopId = ?`;

const stockfix: Reader = async ({ exec, shop, id }) => {
  const [r] = await exec(`${SHELF} AND i.id = ?`, [shop.id, id]);
  if (!r) return null;
  const [had] = await exec(
    `SELECT COALESCE(SUM(quantity), 0) AS n FROM bookstock WHERE shopId = ? AND source = 'stockfix' AND sourceId = ?`,
    [shop.id, id],
  );
  return {
    currency: shop.currency,
    journal: 'general',
    text: `Books put right: ${r.name as string}`,
    lines: [],
    stock: [
      {
        ingredientId: id,
        outletId: null,
        quantity: Number(had.n) + Number(r.shelf) - Number(r.books),
        against: 'stock_diff',
      },
    ],
  };
};

// ---------------------------------------------------------- costs and things

const taxTags = (r: RowDataPacket) => ({
  taxKind: r.taxKind as string,
  taxRate: Number(r.taxRate),
});

const expense: Reader = async ({ exec, shop, id }) => {
  const [e] = await exec(
    `SELECT *, DATE_FORMAT(spentOn, '%Y-%m-%d') AS day FROM expense WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!e) return null;
  const currency = e.currency as string;
  const m = (v: unknown) => minorOf(v as string, currency);
  const tags = {
    outletId: (e.outletId as number | null) ?? null,
    labelId: (e.labelId as number | null) ?? null,
  };
  const doc: Doc = {
    currency,
    day: e.day as string,
    journal: journalOf(e.paidWith as string),
    text: `${e.number as string} ${e.description as string}`,
    lines: [],
  };
  if (e.voidedAt || e.status !== 'saved') return doc;
  doc.lines = merge([
    {
      to: `cat:${e.category as string}`,
      amount: m(e.netAmount),
      ...tags,
      ...taxTags(e),
    },
    { to: 'tax_in', amount: m(e.taxAmount), ...tags, ...taxTags(e) },
    ...(e.taxKind === 'reverse'
      ? [
          {
            to: 'tax_out' as const,
            amount: -m(e.taxAmount),
            ...tags,
            ...taxTags(e),
          },
        ]
      : []),
    {
      to: placeOf(e.paidWith as string),
      amount: -m(e.total),
      outletId: tags.outletId,
    },
  ]);
  return doc;
};

// Staff who paid for the shop got their money back.
const paidback: Reader = async ({ exec, shop, id }) => {
  const [e] = await exec(
    `SELECT *, DATE_FORMAT(paidBackOn, '%Y-%m-%d') AS day FROM expense WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!e) return null;
  const amount = minorOf(e.total as string, e.currency as string);
  return {
    currency: e.currency as string,
    day: (e.day as string | null) ?? undefined,
    journal: journalOf((e.paidBackWith as string | null) ?? 'bank'),
    text: `${e.number as string} paid back`,
    lines:
      e.voidedAt || !e.day || e.paidWith !== 'staff'
        ? []
        : [
            { to: 'staff', amount },
            { to: placeOf(e.paidBackWith as string), amount: -amount },
          ],
  };
};

// Paid once, used over months: the money waits under "Paid ahead" and moves on every month.
const spread: Reader = async ({ exec, shop, id, asOf }) => {
  const [s] = await exec(
    `SELECT *, DATE_FORMAT(paidOn, '%Y-%m-%d') AS day FROM spreadcost WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!s) return null;
  const currency = s.currency as string;
  const m = (v: unknown) => minorOf(v as string, currency);
  const tags = {
    outletId: (s.outletId as number | null) ?? null,
    labelId: (s.labelId as number | null) ?? null,
  };
  const day = shopDayOf(shop, asOf);
  const net = m(s.netAmount);
  const used = straightLine(
    net,
    s.months as number,
    monthsDone(s.firstMonth as string, s.months as number, day),
  );
  const paid = (s.day as string) <= day;
  const before = shop.startDate !== null && (s.day as string) < shop.startDate;
  // Paid before the books: only what was not used up yet is still something the shop has.
  const usedBefore = before
    ? straightLine(
        net,
        s.months as number,
        monthsDone(
          s.firstMonth as string,
          s.months as number,
          lastDayOfMonth(addMonths(shop.startDate!.slice(0, 7), -1)),
        ),
      )
    : 0;
  const out = { outletId: tags.outletId };
  return {
    currency,
    journal: 'general',
    text: s.description as string,
    lines: s.voidedAt
      ? []
      : merge([
          ...(before
            ? [
                { to: 'prepaid' as const, amount: net - usedBefore, ...out },
                { to: 'opening' as const, amount: usedBefore - net },
              ]
            : paid
              ? [
                  { to: 'prepaid' as const, amount: net, ...out },
                  {
                    to: 'tax_in' as const,
                    amount: m(s.taxAmount),
                    ...tags,
                    ...taxTags(s),
                  },
                  ...(s.taxKind === 'reverse'
                    ? [
                        {
                          to: 'tax_out' as const,
                          amount: -m(s.taxAmount),
                          ...tags,
                          ...taxTags(s),
                        },
                      ]
                    : []),
                  {
                    to: placeOf(s.paidWith as string),
                    amount: -m(s.total),
                    ...out,
                  },
                ]
              : []),
          { to: 'prepaid', amount: -(used - usedBefore), ...out },
          {
            to: `cat:${s.category as string}`,
            amount: used - usedBefore,
            ...tags,
          },
        ]),
  };
};

// Something the shop owns: what it cost, the value it loses each month in equal parts, and
// what it brought when it was sold.
const asset: Reader = async ({ exec, shop, id, asOf }) => {
  const [a] = await exec(
    `SELECT *, DATE_FORMAT(boughtOn, '%Y-%m-%d') AS bought, DATE_FORMAT(soldOn, '%Y-%m-%d') AS sold FROM asset WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!a) return null;
  const currency = a.currency as string;
  const m = (v: unknown) => minorOf(v as string, currency);
  const day = shopDayOf(shop, asOf);
  const out = { outletId: (a.outletId as number | null) ?? null };
  const doc: Doc = {
    currency,
    journal: 'general',
    text: a.name as string,
    lines: [],
  };
  if (a.voidedAt || (a.bought as string) > day) return doc;
  const cost = m(a.cost);
  const before =
    shop.startDate !== null && (a.bought as string) < shop.startDate;
  const sold = a.sold !== null && (a.sold as string) <= day;
  const lost = assetLost(
    {
      cost,
      leftover: m(a.leftover),
      months: a.months as number,
      bought: a.bought as string,
      sold: sold ? (a.sold as string) : null,
      lostBefore: m(a.lostBefore),
      from: before ? shop.startDate! : null,
    },
    day,
  );
  const lines: Line[] = [
    { to: 'fixed', amount: cost, ...out },
    { to: 'fixed_loss', amount: -lost, ...out },
    { to: 'lost_value', amount: lost - m(a.lostBefore), ...out },
  ];
  if (before)
    // Bought before the books: its worth at the start stands against the opening balances.
    lines.push({
      to: 'opening',
      amount: -(cost - m(a.lostBefore)),
    });
  else {
    lines.push({
      to: 'tax_in',
      amount: m(a.taxAmount),
      ...out,
      ...taxTags(a),
    });
    if (a.taxKind === 'reverse')
      lines.push({
        to: 'tax_out',
        amount: -m(a.taxAmount),
        ...out,
        ...taxTags(a),
      });
    lines.push({
      to: placeOf(a.paidWith as string),
      amount: -(cost + (a.taxKind === 'reverse' ? 0 : m(a.taxAmount))),
      ...out,
    });
  }
  if (sold) {
    const got = m(a.soldFor);
    const tax = m(a.soldTaxAmount);
    lines.push(
      {
        to: placeOf((a.soldInto as string | null) ?? 'bank'),
        amount: got,
        ...out,
      },
      {
        to: 'tax_out',
        amount: -tax,
        ...out,
        taxKind: tax ? 'standard' : 'none',
        taxRate: null,
      },
      { to: 'fixed', amount: -cost, ...out },
      { to: 'fixed_loss', amount: lost, ...out },
      {
        to: 'other_income',
        amount: -(got - tax - (cost - lost)),
        ...out,
        taxKind: 'none',
        taxRate: 0,
      },
    );
  }
  doc.lines = merge(lines);
  return doc;
};

// Months count from the one it was bought in. After the books started only whole months from
// then on are added to what was lost before.
export function assetLost(
  a: {
    cost: number;
    leftover: number;
    months: number;
    bought: string;
    sold: string | null;
    lostBefore: number;
    from: string | null;
  },
  day: string,
): number {
  const until = a.sold ?? day;
  const first = a.bought.slice(0, 7);
  const all = a.cost - a.leftover;
  const upTo = (d: string) =>
    straightLine(all, a.months, monthsDone(first, a.months, d));
  if (!a.from) return upTo(until);
  const atStart = upTo(lastDayOfMonth(addMonths(a.from.slice(0, 7), -1)));
  return Math.min(all, a.lostBefore + Math.max(0, upTo(until) - atStart));
}

const loan: Reader = async ({ exec, shop, id }) => {
  const [l] = await exec(
    `SELECT *, DATE_FORMAT(takenOn, '%Y-%m-%d') AS day FROM loan WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!l) return null;
  const amount = minorOf(l.amount as string, l.currency as string);
  return {
    currency: l.currency as string,
    day: l.day as string,
    journal: journalOf(l.paidInto as string),
    text: `Loan from ${l.lender as string}`,
    lines: l.voidedAt
      ? []
      : [
          { to: placeOf(l.paidInto as string), amount },
          { to: 'loan', amount: -amount },
        ],
  };
};

const loanpayment: Reader = async ({ exec, shop, id }) => {
  const [p] = await exec(
    `SELECT p.*, DATE_FORMAT(p.paidOn, '%Y-%m-%d') AS day, l.lender, l.voidedAt AS loanVoidedAt FROM loanpayment p
       JOIN loan l ON l.id = p.loanId WHERE p.id = ? AND p.shopId = ?`,
    [id, shop.id],
  );
  if (!p) return null;
  const currency = p.currency as string;
  const principal = minorOf(p.principal as string, currency);
  const interest = minorOf(p.interest as string, currency);
  return {
    currency,
    day: p.day as string,
    journal: journalOf(p.paidWith as string),
    text: `Loan of ${p.lender as string} paid back`,
    lines:
      p.voidedAt || p.loanVoidedAt
        ? []
        : merge([
            { to: 'loan', amount: principal },
            { to: 'interest', amount: interest },
            {
              to: placeOf(p.paidWith as string),
              amount: -(principal + interest),
            },
          ]),
  };
};

// Money from one place to another, a payout of a card company or an app, and what the owner
// put in or took out.
const moneymove: Reader = async ({ exec, shop, id }) => {
  const [v] = await exec(
    `SELECT *, DATE_FORMAT(movedOn, '%Y-%m-%d') AS day FROM moneymove WHERE id = ? AND shopId = ?`,
    [id, shop.id],
  );
  if (!v) return null;
  const currency = v.currency as string;
  const m = (x: unknown) => minorOf(x as string, currency);
  const amount = m(v.amount);
  const from = v.fromPlace as string | null;
  const to = v.toPlace as string | null;
  const tags = { outletId: (v.outletId as number | null) ?? null };
  const doc: Doc = {
    currency,
    day: v.day as string,
    journal: journalOf(to ?? from ?? 'bank'),
    text:
      (v.note as string | null) ??
      (v.kind === 'payout'
        ? `Payout of ${from ?? 'a card company'}`
        : v.kind === 'owner_in'
          ? 'Money put in by the owner'
          : v.kind === 'owner_out'
            ? 'Money taken out by the owner'
            : v.kind === 'tax'
              ? 'VAT paid'
              : 'Money moved'),
    lines: [],
  };
  if (v.voidedAt) return doc;
  const lines: Line[] = [];
  if (v.kind === 'payout') {
    const app = APPS.includes(from ?? '');
    const fee = m(v.fee);
    const feeTax = m(v.feeTax);
    const tax = {
      taxKind: feeTax ? 'standard' : 'none',
      taxRate: feeTax && fee ? Math.round((feeTax / fee) * 1000) / 10 : 0,
    };
    lines.push(
      { to: placeOf(to ?? 'bank'), amount, ...tags },
      { to: app ? 'commission' : 'gateway_fee', amount: fee, ...tags, ...tax },
      { to: 'tax_in', amount: feeTax, ...tags, ...tax },
      {
        to: app ? 'marketplace' : 'gateway',
        amount: -(amount + fee + feeTax),
        detail: from,
        ...tags,
      },
    );
  } else {
    if (to) lines.push({ to: placeOf(to), amount, ...tags });
    if (from) lines.push({ to: placeOf(from), amount: -amount, ...tags });
    if (v.kind === 'owner_in') lines.push({ to: 'capital', amount: -amount });
    if (v.kind === 'owner_out') lines.push({ to: 'drawings', amount });
    // Money the tax office gave back comes in, so it is the other way round.
    if (v.kind === 'tax')
      lines.push({ to: 'tax_due', amount: to ? -amount : amount });
  }
  doc.lines = merge(lines);
  return doc;
};

const opening: Reader = ({ shop }) => {
  const o = openingOf(shop);
  if (!o || !shop.startDate) return Promise.resolve(null);
  const lines: Line[] = [
    { to: 'bank', amount: o.bank },
    { to: 'cash', amount: o.cash },
    { to: 'safe', amount: o.safe },
    { to: 'card', amount: -o.card },
    { to: 'tax_due', amount: -o.taxOwed },
    { to: 'staff', amount: -o.staff },
    { to: 'loan', amount: -o.loans },
    { to: 'capital', amount: -o.capital },
    { to: 'rider_cash', amount: o.riderCash },
    { to: 'unbilled', amount: -o.unbilled },
    { to: 'gift_cards', amount: -o.giftCards },
    { to: 'store_credit', amount: -o.storeCredit },
    ...o.gateway.map((g) => ({ to: 'gateway' as const, ...g })),
    ...o.marketplace.map((g) => ({ to: 'marketplace' as const, ...g })),
    ...o.customers.map((c) => ({ to: 'receivable' as const, ...c })),
    ...o.prepaidSales.map((c) => ({
      to: 'prepaid_sales' as const,
      ...c,
      amount: -c.amount,
    })),
    ...o.suppliers.map((x) => ({
      to: 'payable' as const,
      supplierId: x.supplierId,
      amount: -x.amount,
    })),
  ];
  // What is left is what the shop earned before.
  lines.push({ to: 'opening', amount: -totalOf(lines) });
  return Promise.resolve({
    currency: shop.currency,
    day: shop.startDate,
    journal: 'general',
    text: 'How the books started',
    lines: merge(lines),
    stock: o.stock.map((s) => ({
      ingredientId: s.ingredientId,
      outletId: null,
      quantity: s.quantity,
      value: s.value,
      against: 'opening' as const,
    })),
  });
};

// What was typed and found when the books started.
export function openingOf(shop: BookShop): Opening | null {
  const raw = shop.row.openingJson as unknown;
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Opening | null;
}

export const DOCS = {
  order,
  company,
  companypayment,
  storecredit,
  giftcard,
  shift,
  cashmove,
  handover,
  receipt,
  pocost,
  supplierbill,
  supplierpayment,
  movement,
  stockfix,
  expense,
  paidback,
  spread,
  asset,
  loan,
  loanpayment,
  moneymove,
  opening,
} satisfies Record<string, Reader>;
export type Source = keyof typeof DOCS;
export const isSource = (s: string): s is Source => s in DOCS;
