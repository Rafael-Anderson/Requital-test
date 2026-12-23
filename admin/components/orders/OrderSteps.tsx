import { Check } from "lucide-react";
import { CARD } from "@/components/phone/look";
import type { Order } from "@/lib/types";

// How far an order has come: a tick for what is done, a dot for where it is now. "Ready"
// only shows for a shop whose riders are told about it.
export default function OrderSteps({ order, withReady }: { order: Pick<Order, "status" | "readyAt" | "orderType">; withReady: boolean }) {
  if (order.status === "cancelled") {
    return <p className={`${CARD} px-4 py-3.5 text-base font-bold text-danger-text dark:text-red-400`}>This order was cancelled</p>;
  }
  const pickup = order.orderType === "pickup";
  const steps = ["New", "Prep", ...(withReady ? ["Ready"] : []), pickup ? "Collect" : "Out", "Done"];
  const out = steps.length - 2;
  const at = {
    pending: 0,
    // Accepted, not started: New is behind it and nothing is under way yet.
    confirmed: 0.5,
    preparing: withReady && order.readyAt ? 2 : 1,
    out_for_delivery: out,
    delivered: steps.length,
  }[order.status];
  return (
    <ol aria-label="Progress" className={`${CARD} flex px-2 pb-3 pt-4`}>
      {steps.map((name, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <li key={name} aria-current={now ? "step" : undefined} className="relative flex min-w-0 flex-1 flex-col items-center">
            {i > 0 && <span className={`absolute end-1/2 top-[13px] h-[3px] w-full ${i <= at ? "bg-accent" : "bg-border dark:bg-white/15"}`} aria-hidden="true" />}
            <span
              className={`relative z-10 flex size-7 items-center justify-center rounded-full ${
                done ? "bg-accent text-white" : now ? "bg-accent-tint dark:bg-[#0b4646]" : "border-[3px] border-border bg-white dark:border-white/15 dark:bg-zinc-900"
              }`}
            >
              {done && <Check className="size-4" strokeWidth={3} aria-label="done" />}
              {now && <span className="size-3.5 rounded-full bg-accent dark:bg-brand-mint" />}
            </span>
            <span className={`mt-1.5 text-[13px] ${now ? "font-bold text-accent-text dark:text-brand-mint" : "font-medium text-text-secondary dark:text-zinc-300"}`}>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}
