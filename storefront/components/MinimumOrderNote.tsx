"use client";

import { useShop } from "@/lib/shop-context";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import type { AvailableDay, Outlet, OrderType } from "@/lib/types";
import { useT, rich } from "@/lib/i18n";

const TYPES = ["delivery", "pickup"] as const;

/** The lowest minimum of each way of ordering, over the branches that offer it; null = none. */
export function minimums(outlets: Outlet[]): Partial<Record<OrderType, number>> {
  const out: Partial<Record<OrderType, number>> = {};
  for (const type of TYPES) {
    const offered = outlets.filter((o) => (type === "pickup" ? o.pickupEnabled : o.deliveryEnabled));
    const all = offered.map((o) => Number(o.minOrder?.[type] ?? 0));
    if (all.length && Math.min(...all) > 0) out[type] = Math.min(...all);
  }
  return out;
}

/** What is still missing to order, while the cart is below the shop's minimum. */
export default function MinimumOrderNote({ subtotal, outlet, orderType, day, className = "" }: { subtotal: number; outlet?: Outlet | null; orderType?: OrderType | null; day?: AvailableDay; className?: string }) {
  const t = useT();
  const { shop, outlets } = useShop();
  const from = outlet ? [outlet] : (outlets ?? []);
  const min = minimums(from);
  // A chosen date may ask for more, or less, than other days.
  if (day && orderType) min[orderType] = Number(day.minOrder ?? 0);
  const short = TYPES.filter((type) => (!orderType || type === orderType) && (min[type] ?? 0) > subtotal);
  const areas = Math.max(0, ...from.map((o) => Number(o.minOrderAreasUpTo ?? 0)));
  const areaNote = orderType !== "pickup" && areas > Math.max(subtotal, min.delivery ?? 0);
  if (!short.length && !areaNote) return null;
  const money = (n: number) => (
    <span className="font-medium">
      {formatPriceAmount(n, shop?.currency)} <CurrencySymbol code={shop?.currency} />
    </span>
  );
  return (
    <div role="status" className={`rounded-lg border border-stroke px-3 py-2.5 text-sm space-y-1 ${className}`} data-testid="minimum-order">
      {short.map((type) => (
        <p key={type}>
          {rich(
            type === "pickup"
              ? t("Minimum order for pickup: {minimum}. Add {missing} more.")
              : t("Minimum order for delivery: {minimum}. Add {missing} more."),
            { minimum: money(min[type]!), missing: money(min[type]! - subtotal) },
          )}
        </p>
      ))}
      {areaNote && <p className="text-zinc-600">{rich(t("Some delivery areas have a minimum order of up to {areas}."), { areas: money(areas) })}</p>}
    </div>
  );
}
