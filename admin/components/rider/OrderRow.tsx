import Link from "next/link";
import { MapPin } from "lucide-react";
import { clockTime, joined, type RiderOrder } from "@/lib/rider";
import { CARD, SOFT, TILE, TITLE } from "@/components/rider/parts";

export default function OrderRow({ order, timezone }: { order: RiderOrder; timezone: string }) {
  return (
    <Link href={`/deliveries/orders/${order.id}`} className={`${CARD} flex min-h-[76px] items-center gap-3 p-3.5 transition-colors active:bg-page dark:active:bg-white/5`}>
      <span className={`${TILE} size-11 rounded-[14px]`}>
        <MapPin className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[17px] font-bold ${TITLE}`}>{order.areaName ?? order.street ?? "Delivery"}</span>
        <span className={`block truncate text-sm ${SOFT}`}>
          {joined([`#${order.orderNumber}`, order.distanceKm !== null && `${order.distanceKm} km`, order.latestAt && `by ${clockTime(order.latestAt, timezone)}`])}
        </span>
      </span>
      <span
        className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-bold ${
          order.pickedUp ? "bg-accent-tint text-accent-text dark:bg-accent/25 dark:text-brand-mint" : "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300"
        }`}
      >
        {order.pickedUp ? "On the way" : "Pick up"}
      </span>
    </Link>
  );
}
