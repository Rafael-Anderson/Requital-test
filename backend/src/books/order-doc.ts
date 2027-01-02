import type { RowDataPacket } from 'mysql2/promise';
import {
  isMarketplaceChannel,
  NOON_ORDER_CHANNEL,
  SHOPIFY_ORDER_CHANNEL,
  UDORA_ORDER_CHANNEL,
} from '../channels/marketplace-channels';
import { minorOf, orderParts } from '../company-sales/company-rules';
import { inList, type Exec } from '../company-sales/company-core.service';
import { merge, shareOut, totalOf, type Line, type Target } from './book-lines';

// What one order adds to the books, read from the amounts that were saved on it. The
// result is what the books should say now; the difference to what they say is posted.

export interface MoneyIn {
  to: Target;
  detail: string | null;
  // The bill it paid, in smallest units.
  amount: number;
  // Cash that was rounded, or a rider who took more or less than the bill.
  extra: number;
  at: Date;
}

export interface ReturnFact {
  id: number;
  at: Date;
  // Everything given back, and its tax when a credit note says so.
  amount: number;
  tax: number | null;
  toGiftCard: number;
  toStoreCredit: number;
  // What left as money. NULL: it is still to be paid back.
  money: { to: Target; detail: string | null; amount: number; extra: number }[];
}

export interface OrderFacts {
  id: number;
  number: number;
  outletId: number;
  customerId: number | null;
  companyId: number | null;
  labelId: number | null;
  currency: string;
  createdAt: Date;
  cancelled: boolean;
  deliveredAt: Date | null;
  // The sale, split over tax rates. Net is after the discount.
  parts: {
    role: 'sales' | 'delivery' | 'service';
    net: number;
    discount: number;
    tax: number;
    taxKind: string;
    taxRate: number | null;
    giftCard: boolean;
  }[];
  // Gift cards this order sold, by value.
  cardsSold: number;
  giftCardUsed: number;
  storeCreditUsed: { amount: number; at: Date }[];
  moneyIn: MoneyIn[];
  returns: ReturnFact[];
  moneyBack: { to: Target; detail: string | null; amount: number; at: Date }[];
  // Money that came in a way the shop's records do not name.
  unsorted: boolean;
}

export function orderLines(f: OrderFacts, asOf: Date): Line[] {
  const until = (at: Date) => at.getTime() <= asOf.getTime();
  const out: Line[] = [];
  const tags = { outletId: f.outletId, labelId: f.labelId };
  const add = (to: Target, amount: number, more: Partial<Line> = {}) =>
    out.push({ to, amount, ...tags, ...more });

  const paid = f.moneyIn.filter((m) => until(m.at));
  for (const m of paid) {
    add(m.to, m.amount + m.extra, { detail: m.detail });
    if (m.extra) add('cash_diff', -m.extra);
  }
  for (const s of f.storeCreditUsed)
    if (until(s.at)) add('store_credit', s.amount);
  if (f.giftCardUsed && !f.cancelled && until(f.createdAt))
    add('gift_cards', f.giftCardUsed);

  const delivered =
    !f.cancelled && f.deliveredAt !== null && until(f.deliveredAt);
  const cardsAreOut =
    f.cardsSold > 0 && !f.cancelled && (delivered || paid.length > 0);
  if (cardsAreOut) add('gift_cards', -f.cardsSold);

  if (delivered) {
    let cardNet = 0;
    for (const p of f.parts) {
      const tax = { taxKind: p.taxKind, taxRate: p.taxRate };
      if (p.giftCard) {
        // Not a sale: the shop owes the customer goods for it.
        cardNet += p.net;
      } else {
        add(p.role, -(p.net + p.discount), tax);
        if (p.discount) add('discounts', p.discount, tax);
      }
      if (p.tax) add('tax_out', -p.tax, tax);
    }
    // A card sold for less than it is worth.
    if (cardsAreOut && cardNet !== f.cardsSold)
      add('discounts', f.cardsSold - cardNet, {
        taxKind: 'none',
        taxRate: 0,
      });
    else if (!cardsAreOut && cardNet) add('gift_cards', -cardNet);
  }

  for (const r of f.returns) {
    if (!until(r.at)) continue;
    if (delivered) {
      const groups = f.parts.filter((p) => !p.giftCard);
      const orderTax = groups.reduce((n, p) => n + p.tax, 0);
      const gross = groups.reduce((n, p) => n + p.net + p.tax, 0);
      const tax =
        r.tax ?? (gross > 0 ? Math.round((orderTax * r.amount) / gross) : 0);
      const taxes = shareOut(
        tax,
        groups.map((p) => p.tax),
      );
      // A group gives back the net that belongs to its tax; what is left follows the sale.
      const nets = shareOut(
        r.amount - tax,
        groups.map((p) => p.net),
      );
      groups.forEach((p, i) => {
        const t = { taxKind: p.taxKind, taxRate: p.taxRate };
        if (nets[i]) add('returns', nets[i], t);
        if (taxes[i]) add('tax_out', taxes[i], t);
      });
      if (!groups.length)
        add('returns', r.amount, { taxKind: 'unknown', taxRate: null });
    }
    if (r.toGiftCard) add('gift_cards', -r.toGiftCard);
    if (r.toStoreCredit) add('store_credit', -r.toStoreCredit);
    for (const m of r.money) {
      add(m.to, -(m.amount + m.extra), { detail: m.detail });
      if (m.extra) add('cash_diff', m.extra);
    }
  }
  for (const m of f.moneyBack)
    if (until(m.at)) add(m.to, -m.amount, { detail: m.detail });

  // What is left is between the shop and the customer: owed to the shop once delivered,
  // owed to the customer as long as it is not.
  const open = totalOf(out);
  if (open)
    add(open < 0 && delivered ? 'receivable' : 'prepaid_sales', -open, {
      customerId: f.companyId ? null : f.customerId,
      companyId: f.companyId,
    });
  return merge(out);
}

const KIND: Record<string, string> = {
  standard: 'standard',
  zero: 'zero',
  exempt: 'exempt',
  out_of_scope: 'none',
};

function taxKindOf(rate: unknown, classType: unknown): string {
  if (typeof classType === 'string' && classType !== 'standard')
    return KIND[classType] ?? 'none';
  if (rate === null || rate === undefined) return 'unknown';
  return Number(rate) > 0 ? 'standard' : 'none';
}

const by = <T extends object>(rows: T[]) => {
  const out = new Map<number, T[]>();
  for (const r of rows) {
    const id = Number((r as { orderId?: unknown }).orderId);
    const have = out.get(id);
    if (have) have.push(r);
    else out.set(id, [r]);
  }
  return (id: number) => out.get(id) ?? [];
};

const TILL: Record<string, { to: Target; detail: string | null }> = {
  cash: { to: 'cash', detail: null },
  card_terminal: { to: 'gateway', detail: 'card machine' },
  bank_transfer: { to: 'bank', detail: null },
  other: { to: 'to_sort', detail: null },
};
const BY_HAND: typeof TILL = { ...TILL, cash: { to: 'safe', detail: null } };

// Reads a batch of orders in a handful of queries.
export async function loadOrders(
  exec: Exec,
  shopId: number,
  ids: number[],
): Promise<Map<number, OrderFacts>> {
  const out = new Map<number, OrderFacts>();
  if (!ids.length) return out;
  const list = inList(ids);
  const orders = await exec(
    `SELECT o.*, s.taxInclusive AS shopInclusive, co.companyId, l.labelId
       FROM \`order\` o JOIN shop s ON s.id = o.shopId
       LEFT JOIN companyorder co ON co.orderId = o.id AND co.shopId = o.shopId
       LEFT JOIN booklabellink l ON l.shopId = o.shopId AND l.source = 'order' AND l.sourceId = o.id
      WHERE o.shopId = ? AND o.awaitingPayment = 0 AND o.id IN (${list})`,
    [shopId, ...ids],
  );
  if (!orders.length) return out;
  const tabs = orders.flatMap((o) =>
    o.posTabId ? [o.posTabId as number] : [],
  );
  const [
    items,
    events,
    history,
    paidOnline,
    stops,
    credit,
    used,
    sold,
    returns,
    returnCredit,
    notes,
    back,
    till,
    choices,
  ] = await Promise.all([
    exec(
      `SELECT i.*, p.isGiftCard, p.systemRole, c.type AS classType FROM orderitem i
         JOIN product p ON p.id = i.productId LEFT JOIN taxclass c ON c.id = i.taxClassId
        WHERE i.orderId IN (${list}) ORDER BY i.id`,
      ids,
    ),
    exec(
      `SELECT sourceId AS orderId, event, happenedAt FROM bookevent
        WHERE shopId = ? AND source = 'order' AND sourceId IN (${list}) AND event IN ('delivered', 'paid')`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT entityId AS orderId, MIN(createdAt) AS at FROM auditlog
        WHERE shopId = ? AND entityType = 'order' AND entityId IN (${list})
          AND action = 'order.status_changed' AND after->>'$.status' = 'delivered' GROUP BY entityId`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT * FROM paymenttransaction WHERE orderId IN (${list}) AND status = 'paid' ORDER BY id`,
      ids,
    ),
    exec(
      `SELECT orderId, cashCollectedAmount FROM deliveryrunstop
        WHERE shopId = ? AND orderId IN (${list}) AND cashHeld IS NOT NULL AND cashCollectedAmount IS NOT NULL`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT orderId, amount, createdAt FROM storecreditentry WHERE shopId = ? AND orderId IN (${list})`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT orderId, SUM(amountUsed) AS amount FROM giftcardredemption WHERE orderId IN (${list}) GROUP BY orderId`,
      ids,
    ),
    exec(
      `SELECT purchaseOrderId AS orderId, SUM(initialValue) AS amount FROM giftcard
        WHERE shopId = ? AND purchaseOrderId IN (${list}) GROUP BY purchaseOrderId`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT * FROM orderreturn WHERE orderId IN (${list}) ORDER BY id`,
      ids,
    ),
    exec(
      `SELECT r.orderId, r.id, e.amount FROM orderreturn r JOIN storecreditentry e ON e.returnId = r.id AND e.shopId = ?
        WHERE r.orderId IN (${list}) AND e.entryType = 'return_refund'`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT orderId, returnId, taxAmount, total FROM creditnote WHERE shopId = ? AND orderId IN (${list}) AND returnId IS NOT NULL`,
      [shopId, ...ids],
    ),
    exec(
      `SELECT * FROM ordermoneyback WHERE shopId = ? AND orderId IN (${list}) AND status IN ('manual', 'pending', 'completed')`,
      [shopId, ...ids],
    ),
    tabs.length
      ? exec(
          `SELECT * FROM pospayment WHERE shopId = ? AND tabId IN (${inList(tabs)}) AND removedAt IS NULL AND amount IS NOT NULL ORDER BY id`,
          [shopId, ...tabs],
        )
      : ([] as RowDataPacket[]),
    exec(
      `SELECT source, sourceId, accountId FROM bookchoice WHERE shopId = ? AND source IN ('order', 'return')`,
      [shopId],
    ),
  ]);
  const itemsOf = by(items);
  const eventsOf = by(events);
  const historyOf = by(history);
  const onlineOf = by(paidOnline);
  const stopsOf = by(stops);
  const creditOf = by(credit);
  const usedOf = by(used);
  const soldOf = by(sold);
  const returnsOf = by(returns);
  const returnCreditOf = by(returnCredit);
  const notesOf = by(notes);
  const backOf = by(back);
  const chosen = (source: string, id: number): Target | null => {
    const c = choices.find((x) => x.source === source && x.sourceId === id);
    return c ? `acc:${c.accountId as number}` : null;
  };

  for (const o of orders) {
    const id = o.id as number;
    const currency = o.currency as string;
    const m = (v: unknown) =>
      v === null || v === undefined ? 0 : minorOf(v as string, currency);
    const createdAt = o.createdAt as Date;
    const lines = itemsOf(id);
    const { parts, taxInclusive } = orderParts(
      {
        total: o.total as string,
        deliveryFee: o.deliveryFee as string,
        discountAmount: o.discountAmount as string,
        taxAmount: o.taxAmount as string,
        currency,
      },
      lines.map((i) => ({
        id: i.id as number,
        quantity: i.quantity as number,
        priceAtPurchase: i.priceAtPurchase as string,
        taxClassId: i.taxClassId as number | null,
        taxRate: i.taxRate as string | null,
        taxAmount: i.taxAmount as string | null,
      })),
      Boolean(o.shopInclusive),
    );
    const noTaxSaved = o.taxAmount === null;
    // The fils the total was rounded by is part of the sale, not a discount.
    const given = parts.reduce((n, p) => n + p.discount, 0) > 1;
    const eventAt = (name: string) =>
      eventsOf(id).find((e) => e.event === name)?.happenedAt as
        Date | undefined;
    const delivered = o.status === 'delivered';
    const tabRows = till.filter((t) => t.tabId === o.posTabId && o.posTabId);

    const facts: OrderFacts = {
      id,
      number: o.shopOrderNumber as number,
      outletId: o.outletId as number,
      customerId: (o.customerId as number | null) ?? null,
      companyId: (o.companyId as number | null) ?? null,
      labelId: (o.labelId as number | null) ?? null,
      currency,
      createdAt,
      cancelled: o.status === 'cancelled',
      deliveredAt: !delivered
        ? null
        : (eventAt('delivered') ??
          (o.posTabId
            ? createdAt
            : ((historyOf(id)[0]?.at as Date | undefined) ?? createdAt))),
      parts: parts.map((p) => {
        const item = lines.find((i) => i.id === p.itemId);
        // The discount as it left the price: without the tax that was inside it.
        const discount = !given
          ? 0
          : taxInclusive && p.tax && p.net + p.tax
            ? Math.round((p.discount * p.net) / (p.net + p.tax))
            : p.discount;
        return {
          role: !item
            ? ('delivery' as const)
            : item.systemRole === 'custom_item' &&
                o.posTabId &&
                /^Service charge [\d.]+%$/.test(item.productName as string)
              ? ('service' as const)
              : ('sales' as const),
          net: p.net,
          discount,
          tax: p.tax,
          taxKind: noTaxSaved
            ? 'unknown'
            : item
              ? taxKindOf(p.taxRate, item.classType)
              : p.tax > 0
                ? 'standard'
                : 'none',
          taxRate: noTaxSaved ? null : (p.taxRate ?? (item ? null : 0)),
          giftCard: Boolean(item?.isGiftCard),
        };
      }),
      cardsSold: m(soldOf(id)[0]?.amount),
      giftCardUsed: m(usedOf(id)[0]?.amount),
      storeCreditUsed: creditOf(id).map((e) => ({
        amount: -m(e.amount),
        at: e.createdAt as Date,
      })),
      moneyIn: [],
      returns: [],
      moneyBack: [],
      unsorted: false,
    };

    const received =
      o.paidAmount !== null
        ? m(o.paidAmount)
        : Math.max(
            0,
            m(o.total) - m(o.giftCardAmount) - m(o.storeCreditAmount),
          );
    const ways = tabRows.filter(
      (t) => t.kind === 'payment' && TILL[t.method as string],
    );
    const imported = isMarketplaceChannel(o.channel as string | null)
      ? 'marketplace'
      : o.channel === NOON_ORDER_CHANNEL || o.channel === UDORA_ORDER_CHANNEL
        ? 'marketplace'
        : o.channel === SHOPIFY_ORDER_CHANNEL
          ? 'gateway'
          : null;
    const isPaid = o.paymentStatus === 'paid' || o.paymentStatus === 'refunded';
    if (ways.length) {
      for (const t of ways)
        facts.moneyIn.push({
          ...TILL[t.method as string],
          amount: m(t.amount),
          extra: m(t.roundingAmount),
          at: createdAt,
        });
    } else if (facts.companyId) {
      // A company pays invoices, not orders: see company-doc.ts.
    } else if (onlineOf(id).length) {
      const seen = new Set<string>();
      for (const t of onlineOf(id)) {
        const charge = `${t.gateway as string}:${(t.providerChargeReference as string | null) ?? (t.gatewayReference as string)}`;
        if (seen.has(charge)) continue;
        seen.add(charge);
        facts.moneyIn.push({
          to: 'gateway',
          detail: t.gateway as string,
          amount: m(t.amount),
          extra: 0,
          at: t.createdAt as Date,
        });
      }
    } else if (o.cashCollectedAt) {
      const stop = stopsOf(id).at(-1);
      facts.moneyIn.push({
        to: o.cashCollectedByDriverId ? 'rider_cash' : 'safe',
        detail: null,
        amount: received,
        extra:
          stop && o.cashCollectedByDriverId
            ? m(stop.cashCollectedAmount) - received
            : 0,
        at: o.cashCollectedAt as Date,
      });
    } else if (imported && isPaid) {
      facts.moneyIn.push({
        to: imported,
        detail: o.channel as string,
        amount: received,
        extra: 0,
        at: createdAt,
      });
    } else if (isPaid && received > 0) {
      const way = BY_HAND[o.manualPaymentMethod as string] ?? BY_HAND.other;
      facts.moneyIn.push({
        ...way,
        amount: received,
        extra: 0,
        at: eventAt('paid') ?? createdAt,
      });
    }
    for (const x of facts.moneyIn)
      if (x.to === 'to_sort') {
        const c = chosen('order', id);
        if (c) x.to = c;
        else facts.unsorted = true;
      }

    // A refund by hand goes back the way the money came, unless a person says otherwise.
    const main = facts.moneyIn[0];
    const wayBack = (
      source: 'return' | 'order',
      key: number,
    ): { to: Target; detail: string | null } => {
      const c = source === 'return' ? chosen('return', key) : null;
      if (c) return { to: c, detail: null };
      if (!main) return { to: 'to_sort', detail: null };
      return main.to === 'rider_cash' || main.to === 'cash'
        ? { to: 'safe', detail: null }
        : { to: main.to, detail: main.detail };
    };
    for (const r of returnsOf(id)) {
      const rid = r.id as number;
      const amount = m(r.refundAmount);
      const toGiftCard = m(r.giftCardRefundAmount);
      const toStoreCredit = returnCreditOf(id)
        .filter((e) => e.id === rid)
        .reduce((n, e) => n + m(e.amount), 0);
      const rest = amount - toGiftCard - toStoreCredit;
      const atTill = tabRows.filter(
        (t) =>
          t.kind === 'refund' && t.returnId === rid && TILL[t.method as string],
      );
      const note = notesOf(id).find((n) => n.returnId === rid);
      const waits = ['failed', 'retrying'].includes(
        (r.providerRefundStatus as string | null) ?? '',
      );
      facts.returns.push({
        id: rid,
        at: r.createdAt as Date,
        amount,
        tax: note && m(note.total) === amount ? m(note.taxAmount) : null,
        toGiftCard,
        toStoreCredit,
        money: atTill.length
          ? atTill.map((t) => ({
              ...TILL[t.method as string],
              amount: m(t.amount),
              extra: m(t.roundingAmount),
            }))
          : rest > 0 && !waits && !facts.companyId
            ? [
                {
                  ...(r.refundMethod === 'provider' && onlineOf(id)[0]
                    ? {
                        to: 'gateway' as const,
                        detail: onlineOf(id)[0].gateway as string,
                      }
                    : wayBack('return', rid)),
                  amount: rest,
                  extra: 0,
                },
              ]
            : [],
      });
    }
    for (const b of backOf(id))
      facts.moneyBack.push({
        ...(b.status !== 'manual' && onlineOf(id)[0]
          ? {
              to: 'gateway' as const,
              detail: onlineOf(id)[0].gateway as string,
            }
          : wayBack('order', id)),
        amount: m(b.amount),
        at: b.createdAt as Date,
      });
    if (facts.returns.some((r) => r.money.some((x) => x.to === 'to_sort')))
      facts.unsorted = true;
    out.set(id, facts);
  }
  return out;
}
