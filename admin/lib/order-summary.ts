import type { Order } from "@/lib/types";

type SummaryOrder = Pick<Order, "orderitem" | "deliveryFee" | "total"> & { discountAmount?: string | null };

// The rows of an order's money summary. An order that did not store a delivery
// fee (a marketplace order whose marketplace did not name one, or one from before
// the field existed) gets it from the total. When that comes out below zero it is
// not a fee: the total is simply lower than the items, and `belowItems` says by
// how much.
export function orderSummary(order: SummaryOrder): {
  subtotal: number;
  discount: number;
  deliveryFee: number | null;
  belowItems: number;
} {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const subtotal = round(order.orderitem.reduce((s, i) => s + Number(i.priceAtPurchase) * i.quantity, 0));
  const discount = Math.max(0, Number(order.discountAmount ?? 0));
  const known = order.deliveryFee !== null ? Number(order.deliveryFee) : null;
  const rest = round(Number(order.total) - (subtotal - discount) - (known ?? 0));
  return {
    subtotal,
    discount,
    deliveryFee: known ?? (rest >= 0 ? rest : null),
    belowItems: rest < 0 ? -rest : 0,
  };
}
