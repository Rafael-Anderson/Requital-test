import { CloudUpload, MapPin } from "lucide-react";
import { clockTime, joined } from "@/lib/rider";
import type { Step, WaitingOrder } from "@/lib/rider-queue";
import RiderLink from "@/components/rider/RiderLink";
import { CARD, SOFT, TILE, TITLE } from "@/components/rider/parts";

export default function OrderRow({ order, timezone }: { order: WaitingOrder; timezone: string }) {
  return (
    <RiderLink href={`/deliveries/orders/${order.id}`} className={`${CARD} flex min-h-[76px] items-center gap-3 p-3.5 transition-colors active:bg-page dark:active:bg-white/5`}>
      <span className={`${TILE} size-11 rounded-[14px]`}>
        <MapPin className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[17px] font-bold ${TITLE}`}>{order.areaName ?? order.street ?? "Delivery"}</span>
        <span className={`block truncate text-sm ${SOFT}`}>
          {order.waiting ? <Waiting /> : null}
          {!order.waiting && joined([`#${order.orderNumber}`, order.distanceKm !== null && `${order.distanceKm} km`, order.latestAt && `by ${clockTime(order.latestAt, timezone)}`])}
        </span>
      </span>
      <span
        className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-bold ${
          order.pickedUp && !order.done ? "bg-accent-tint text-accent-text dark:bg-accent/25 dark:text-brand-mint" : "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300"
        }`}
      >
        {order.done ? (order.done === "failed" ? "Not delivered" : "Delivered") : order.pickedUp ? "On the way" : "Pick up"}
      </span>
    </RiderLink>
  );
}

function Waiting() {
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold text-warning-text dark:text-amber-300">
      <CloudUpload className="size-4" aria-hidden="true" />
      Not sent yet
    </span>
  );
}

/** An order the rider said yes to without a signal. Nobody has promised it to them. */
export function UnconfirmedRow({ step }: { step: Step }) {
  return (
    <div className={`${CARD} flex min-h-[76px] items-center gap-3 border-dashed p-3.5`}>
      <span className={`${TILE} size-11 rounded-[14px]`}>
        <CloudUpload className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[17px] font-bold ${TITLE}`}>{step.label}</span>
        <span className="block text-sm font-semibold text-warning-text dark:text-amber-300">Not confirmed yet. Do not go to the shop for it</span>
      </span>
    </div>
  );
}
