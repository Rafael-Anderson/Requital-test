// The four piles of orders the Buying overview counts and the order list opens. One text
// for both, so a count never disagrees with its list. `po` is the purchase order.
export const PURCHASE_TODO = ['approve', 'late', 'coming', 'unbilled'] as const;
export type PurchaseTodo = (typeof PURCHASE_TODO)[number];

const ON_ITS_WAY = "po.status IN ('sent', 'partially_received')";
const SQL: Record<PurchaseTodo, string> = {
  approve: "po.status = 'draft' AND po.approval = 'needed'",
  late: `${ON_ITS_WAY} AND po.expectedAt < ?`,
  coming: `${ON_ITS_WAY} AND (po.expectedAt >= ? OR po.expectedAt IS NULL)`,
  // Goods are here that no confirmed bill covers.
  unbilled: `EXISTS (SELECT 1 FROM purchaseorderline l WHERE l.poId = po.id AND l.quantityReceived >
    (SELECT COALESCE(SUM(IF(b.kind = 'credit', -1, 1) * bl.stockQuantity), 0) FROM supplierbillline bl
      JOIN supplierbill b ON b.id = bl.billId WHERE bl.poLineId = l.id AND b.status = 'confirmed'))`,
};

export function purchaseTodo(
  todo: PurchaseTodo,
  today: string,
): { sql: string; params: string[] } {
  return {
    sql: SQL[todo],
    params: todo === 'late' || todo === 'coming' ? [today] : [],
  };
}
