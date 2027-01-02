import type { Source } from './paper-docs';

// Finds what happened from the shop's own tables. Used when the books start with a day in
// the past, and every night in case an event was missed. The words are the same ones the
// live code writes, so nothing is ever there twice.
//
// Each query has shop and moment as its two parameters, in that order, and gives sourceId,
// event and happenedAt.

interface Scan {
  source: Source;
  sql: string;
}

const ORDER = `o.shopId = ? AND o.awaitingPayment = 0`;

export const SCANS: Scan[] = [
  {
    source: 'order',
    sql: `SELECT o.id, 'placed', o.createdAt FROM \`order\` o WHERE ${ORDER} AND o.createdAt >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, CONCAT('paid:', t.id), t.createdAt FROM paymenttransaction t JOIN \`order\` o ON o.id = t.orderId
           WHERE ${ORDER} AND t.status = 'paid' AND t.createdAt >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, 'cash', o.cashCollectedAt FROM \`order\` o WHERE ${ORDER} AND o.cashCollectedAt >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, 'delivered', MIN(a.createdAt) FROM \`order\` o
            JOIN auditlog a ON a.shopId = o.shopId AND a.entityType = 'order' AND a.entityId = o.id
             AND a.action = 'order.status_changed' AND a.after->>'$.status' = 'delivered'
           WHERE ${ORDER} AND o.status = 'delivered' GROUP BY o.id HAVING MIN(a.createdAt) >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, CONCAT('return:', r.id), r.createdAt FROM orderreturn r JOIN \`order\` o ON o.id = r.orderId
           WHERE ${ORDER} AND r.createdAt >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, CONCAT('back:', b.id), b.createdAt FROM ordermoneyback b JOIN \`order\` o ON o.id = b.orderId
           WHERE ${ORDER} AND b.createdAt >= ?`,
  },
  {
    source: 'order',
    sql: `SELECT o.id, CONCAT('credit:', e.id), e.createdAt FROM storecreditentry e JOIN \`order\` o ON o.id = e.orderId AND o.shopId = e.shopId
           WHERE ${ORDER} AND e.createdAt >= ?`,
  },
  {
    source: 'storecredit',
    sql: `SELECT id, 'made', createdAt FROM storecreditentry WHERE shopId = ? AND orderId IS NULL AND returnId IS NULL AND createdAt >= ?`,
  },
  {
    source: 'giftcard',
    sql: `SELECT id, 'made', createdAt FROM giftcard WHERE shopId = ? AND purchaseOrderId IS NULL AND createdAt >= ?`,
  },
  {
    source: 'giftcard',
    sql: `SELECT id, 'off', updatedAt FROM giftcard WHERE shopId = ? AND status = 'disabled' AND updatedAt >= ?`,
  },
  {
    source: 'shift',
    sql: `SELECT id, 'opened', openedAt FROM posshift WHERE shopId = ? AND openedAt >= ?`,
  },
  {
    source: 'shift',
    sql: `SELECT id, 'closed', closedAt FROM posshift WHERE shopId = ? AND closedAt >= ?`,
  },
  {
    source: 'cashmove',
    sql: `SELECT id, 'made', createdAt FROM poscashmove WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'handover',
    sql: `SELECT id, 'made', createdAt FROM drivercashhandover WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'receipt',
    sql: `SELECT id, 'made', receivedAt FROM purchaseorderreceipt WHERE shopId = ? AND receivedAt >= ?`,
  },
  {
    source: 'pocost',
    sql: `SELECT c.id, CONCAT('goods:', r.id), r.receivedAt FROM purchaseordercost c JOIN purchaseorderreceipt r ON r.poId = c.poId AND r.shopId = c.shopId
           WHERE c.shopId = ? AND r.receivedAt >= ?`,
  },
  {
    source: 'pocost',
    sql: `SELECT id, 'made', createdAt FROM purchaseordercost WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'pocost',
    sql: `SELECT id, 'voided', voidedAt FROM purchaseordercost WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'supplierbill',
    sql: `SELECT id, 'confirmed', confirmedAt FROM supplierbill WHERE shopId = ? AND confirmedAt >= ?`,
  },
  {
    source: 'supplierbill',
    sql: `SELECT id, 'voided', voidedAt FROM supplierbill WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'supplierpayment',
    sql: `SELECT id, 'made', createdAt FROM supplierpayment WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'supplierpayment',
    sql: `SELECT id, 'voided', voidedAt FROM supplierpayment WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'companypayment',
    sql: `SELECT id, 'made', createdAt FROM companypayment WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'companypayment',
    sql: `SELECT id, 'voided', voidedAt FROM companypayment WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'company',
    sql: `SELECT companyId, CONCAT('paid:', id), createdAt FROM companypayment WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'company',
    sql: `SELECT companyId, CONCAT('credit:', id), createdAt FROM companyinvoice WHERE shopId = ? AND kind = 'credit' AND createdAt >= ?`,
  },
  {
    source: 'company',
    sql: `SELECT c.companyId, CONCAT('order:', c.orderId), MIN(a.createdAt) FROM companyorder c
            JOIN auditlog a ON a.shopId = c.shopId AND a.entityType = 'order' AND a.entityId = c.orderId
             AND a.action = 'order.status_changed' AND a.after->>'$.status' = 'delivered'
           WHERE c.shopId = ? GROUP BY c.companyId, c.orderId HAVING MIN(a.createdAt) >= ?`,
  },
  // Papers somebody typed into the books.
  {
    source: 'expense',
    sql: `SELECT id, 'saved', createdAt FROM expense WHERE shopId = ? AND status = 'saved' AND createdAt >= ?`,
  },
  {
    source: 'expense',
    sql: `SELECT id, 'voided', voidedAt FROM expense WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'paidback',
    sql: `SELECT id, 'made', createdAt FROM expense WHERE shopId = ? AND paidBackOn IS NOT NULL AND createdAt >= ?`,
  },
  {
    source: 'paidback',
    sql: `SELECT id, 'voided', voidedAt FROM expense WHERE shopId = ? AND paidBackOn IS NOT NULL AND voidedAt >= ?`,
  },
  {
    source: 'spread',
    sql: `SELECT id, 'made', createdAt FROM spreadcost WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'spread',
    sql: `SELECT id, 'voided', voidedAt FROM spreadcost WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'asset',
    sql: `SELECT id, 'made', createdAt FROM asset WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'asset',
    sql: `SELECT id, 'voided', voidedAt FROM asset WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'loan',
    sql: `SELECT id, 'made', createdAt FROM loan WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'loan',
    sql: `SELECT id, 'voided', voidedAt FROM loan WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'loanpayment',
    sql: `SELECT id, 'made', createdAt FROM loanpayment WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'loanpayment',
    sql: `SELECT id, 'voided', voidedAt FROM loanpayment WHERE shopId = ? AND voidedAt >= ?`,
  },
  {
    source: 'moneymove',
    sql: `SELECT id, 'made', createdAt FROM moneymove WHERE shopId = ? AND createdAt >= ?`,
  },
  {
    source: 'moneymove',
    sql: `SELECT id, 'voided', voidedAt FROM moneymove WHERE shopId = ? AND voidedAt >= ?`,
  },
];

// Read first, written down after. INSERT ... SELECT would hold locks on the orders and the
// stock ledger while the till writes to them.
export const scanSql = (s: Scan) =>
  `SELECT 0 AS sourceId, '' AS event, NOW(3) AS happenedAt FROM DUAL WHERE FALSE UNION ALL (${s.sql})`;

// Stock that changed without an order, a purchase or a move between branches. The ledger is
// written in ten places, so these are read from it instead of noted.
export const MOVEMENTS = `SELECT id AS sourceId, 'made' AS event, createdAt AS happenedAt FROM stockmovement
   WHERE shopId = ? AND id > ? AND createdAt >= ? AND ingredientId IS NOT NULL AND delta <> 0
     AND type IN ('ADJUSTMENT', 'IMPORT', 'RECEIVED')`;
