import { inEnglish, tn, type Say } from "./i18n/text";
import type { Outlet, Product, Shop } from "./types";

// PDP "Delivered in X" line — replaces the plain "In stock" text. Pure,
// client-side resolution (unlike product-is-new.ts's server-side
// resolution, which exists only because that feature compares against
// "today" in the shop's timezone; a duration has no such dependency).
export interface DeliveryTimeEstimate {
  from: number;
  to: number;
  unit: string;
}

const MINUTES: Record<string, number> = { minutes: 1, hours: 60, days: 1440 };

type Times = Pick<Product, "estimatedDeliveryTimeFrom" | "estimatedDeliveryTimeTo" | "estimatedDeliveryTimeUnit">;
function promised(t: Times): DeliveryTimeEstimate | null {
  const { estimatedDeliveryTimeFrom: from, estimatedDeliveryTimeTo: to, estimatedDeliveryTimeUnit: unit } = t;
  return from != null && to != null && unit ? { from, to, unit } : null;
}

// The product's own time, else the shop's, else null: a time nobody set is never
// promised. Nor is one the shop cannot keep, because it (any branch that delivers) or
// the product asks for more notice, or the shop does not deliver the same day.
export function resolveDeliveryTimeEstimate(
  product: Product,
  shop: Shop,
  outlets: Pick<Outlet, "deliveryEnabled" | "deliveryNoticeMinutes">[] = [],
): DeliveryTimeEstimate | null {
  const estimate = promised(product) ?? promised(shop);
  if (!estimate) return null;
  if (estimate.unit !== "days" && shop.allowSameDayOrders === false) return null;
  const notice = Math.max(
    product.noticeMinutes ?? 0,
    ...outlets.filter((o) => o.deliveryEnabled).map((o) => o.deliveryNoticeMinutes ?? 0),
  );
  return notice > estimate.from * (MINUTES[estimate.unit] ?? 1) ? null : estimate;
}

export function formatDeliveryTimeLabel(estimate: DeliveryTimeEstimate, t: Say = inEnglish): string {
  const { from, to, unit } = estimate;
  if (from === to) {
    if (unit === "days") return tn(from, "Delivered next day", "Delivered in {n} days", t);
    if (unit === "hours") return tn(from, "Delivered in 1 hour", "Delivered in {n} hours", t);
    return tn(from, "Delivered in 1 min", "Delivered in {n} mins", t);
  }
  if (unit === "days") return t("Delivered in {from}-{to} days", { from, to });
  if (unit === "hours") return t("Delivered in {from}-{to} hours", { from, to });
  return t("Delivered in {from}-{to} minutes", { from, to });
}
