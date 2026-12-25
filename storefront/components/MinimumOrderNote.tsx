"use client";

import { useShop } from "@/lib/shop-context";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import type { Outlet, OrderType } from "@/lib/types";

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
export default function MinimumOrderNote({ subtotal, outlet, orderType, className = "" }: { subtotal: number; outlet?: Outlet | null; orderType?: OrderType | null; className?: string }) {
  const { shop, outlets } = useShop();
  const from = outlet ? [outlet] : (outlets ?? []);
  const min = minimums(from);
  const short = TYPES.filter((t) => (!orderType || t === orderType) && (min[t] ?? 0) > subtotal);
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
      {short.map((t) => (
        <p key={t}>
          Minimum order for {t}: {money(min[t]!)}. Add {money(min[t]! - subtotal)} more.
        </p>
      ))}
      {areaNote && <p className="text-zinc-600">Some delivery areas have a minimum order of up to {money(areas)}.</p>}
    </div>
  );
}
