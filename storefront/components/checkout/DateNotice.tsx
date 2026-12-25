"use client";

import type { CheckoutFormState } from "@/lib/useCheckoutForm";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import { nextFree } from "@/lib/useAvailability";

// A calendar day, on no clock at all.
export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

const WHY = { full: "is fully booked", closed: "is closed", late: "can no longer be ordered for" } as const;

/** Under the calendar: why the chosen date cannot be had with the next one that can, or what it costs. */
export default function DateNotice({ state }: { state: CheckoutFormState }) {
  const { shop, availability, deliveryDate, deliveryTimeSlot, orderType } = state;
  if (!deliveryDate || !availability.days) return null;
  const day = availability.days.get(deliveryDate);
  const slotFull = day?.state === "open" && day.slots.some((s) => s.slot === deliveryTimeSlot && s.full);
  if (!day || day.state !== "open" || slotFull) {
    const what = !day ? `${dayLabel(deliveryDate)} is too far ahead.` : slotFull ? `${deliveryTimeSlot} is full.` : `${day.name ? `${day.name}, ` : ""}${dayLabel(day.day)} ${WHY[day.state as keyof typeof WHY]}.`;
    const next = day ? nextFree(availability.days, deliveryDate, deliveryTimeSlot) : null;
    return (
      <div role="status" className="mt-2 space-y-2" data-testid="date-notice">
        <p className="text-sm text-red-600">{what}</p>
        {next ? (
          <button
            type="button"
            onClick={() => {
              state.setDeliveryDate(next.day);
              state.setDeliveryTimeSlot(next.slot);
            }}
            className="min-h-11 w-full rounded-lg border border-stroke px-3 py-2 text-start text-sm hover:bg-black/5 cursor-pointer"
          >
            <span className="text-zinc-600">Next free: </span>
            <span className="font-medium">
              {dayLabel(next.day)}, {next.slot}
            </span>
          </button>
        ) : (
          day && <p className="text-sm text-zinc-600">Nothing later is free in the next weeks. Please contact the shop.</p>
        )}
      </div>
    );
  }
  if (!day.fee && !day.name) return null;
  return (
    <p className="mt-2 text-sm text-zinc-600" data-testid="date-notice">
      {day.name}
      {day.fee && orderType === "delivery" && (
        <>
          {day.name ? ": " : ""}
          {day.fee.mode === "extra" ? "delivery costs an extra " : "delivery on this date costs "}
          {formatPriceAmount(day.fee.amount, shop?.currency)} <CurrencySymbol code={shop?.currency} />
        </>
      )}
    </p>
  );
}
