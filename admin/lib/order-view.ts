import type { Order, OrderStatus } from "@/lib/types";

// Somebody accepted, moved or closed an order here: the badge and the banner count again
// now instead of at their next poll.
export const ORDERS_CHANGED = "requital:orders-changed";

// How a phone shows an order: which list it sits in, how long it has waited, when it is due.
export type OrderList = "new" | "prep" | "out" | "done" | "later";
export const LIVE_STATUSES: OrderStatus[] = ["pending", "confirmed", "preparing", "out_for_delivery"];

const DAY = 86_400_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
export const startOfToday = () => new Date(midnight(new Date())).toISOString();

// No delivery date set is treated as "today" (immediately actionable), per product
// decision: a florist order with no explicit schedule is ASAP.
export function isDueToday(deliveryDate: string | null): boolean {
  return !deliveryDate || midnight(new Date(deliveryDate)) === midnight(new Date());
}

export function listOf(order: Pick<Order, "status" | "deliveryDate">): OrderList | null {
  if (order.status === "pending") return "new";
  // Accepted, for another day. Once somebody starts preparing it, it is today's work.
  if (order.status === "confirmed") return isDueToday(order.deliveryDate) ? "prep" : "later";
  if (order.status === "preparing") return "prep";
  if (order.status === "out_for_delivery") return "out";
  if (order.status === "delivered") return "done";
  return null;
}

export function dayLabel(date: string): string {
  const d = new Date(date);
  const days = Math.round((midnight(d) - midnight(new Date())) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function dueLabel(order: Pick<Order, "deliveryDate" | "deliveryTimeSlot">): string {
  return [order.deliveryDate && dayLabel(order.deliveryDate), order.deliveryTimeSlot].filter(Boolean).join(", ");
}

// "4 min", "2 h", "3 days", and how worried to be about a new order that nobody accepted.
export function waited(since: string, now = Date.now()): { text: string; late: boolean } {
  const min = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  const h = Math.floor(min / 60);
  const days = Math.floor(h / 24);
  return { text: min < 60 ? `${min} min` : h < 24 ? `${h} h` : `${days} ${days === 1 ? "day" : "days"}`, late: min >= 10 };
}

export function placedLabel(createdAt: string): string {
  const day = dayLabel(createdAt);
  const time = new Date(createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return `${day === "Today" || day === "Yesterday" ? day.toLowerCase() : day} ${time}`;
}

export const itemCount = (order: Pick<Order, "orderitem">) => {
  const n = order.orderitem.reduce((sum, i) => sum + i.quantity, 0);
  return `${n} ${n === 1 ? "item" : "items"}`;
};

// One word under the amount: has the money come in, and how.
export function payWord(order: Pick<Order, "paymentStatus" | "paymentMethod" | "cashCollectedAt">): { text: string; owed: boolean } {
  if (order.paymentStatus === "refunded") return { text: "Refunded", owed: false };
  if (order.paymentStatus === "paid" || order.cashCollectedAt) return { text: "Paid", owed: false };
  if (order.paymentMethod?.startsWith("cash")) return { text: "Cash", owed: true };
  if (order.paymentMethod?.startsWith("card_on")) return { text: order.paymentMethod === "card_online" ? "Not paid" : "Card later", owed: true };
  return { text: "Not paid", owed: true };
}
