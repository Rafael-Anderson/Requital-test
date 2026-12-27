"use client";

import type { CheckoutFormState } from "@/lib/useCheckoutForm";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import { nextFree } from "@/lib/useAvailability";
import { useT, rich, msg, slotText, comma, localeFor, useLanguage, type Language } from "@/lib/i18n";

// A calendar day, on no clock at all.
export const dayLabel = (day: string, language: Language) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(localeFor(language), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

const WHY = {
  full: msg("{day} is fully booked."),
  closed: msg("{day} is closed."),
  late: msg("{day} can no longer be ordered for."),
} as const;

/** Under the calendar: why the chosen date cannot be had with the next one that can, or what it costs. */
export default function DateNotice({ state }: { state: CheckoutFormState }) {
  const t = useT();
  const language = useLanguage();
  const { shop, availability, deliveryDate, deliveryTimeSlot, orderType } = state;
  if (!deliveryDate || !availability.days) return null;
  const day = availability.days.get(deliveryDate);
  const slotFull = day?.state === "open" && day.slots.some((s) => s.slot === deliveryTimeSlot && s.full);
  if (!day || day.state !== "open" || slotFull) {
    const what = !day
      ? t("{day} is too far ahead.", { day: dayLabel(deliveryDate, language) })
      : slotFull
        ? t("{slot} is full.", { slot: slotText(deliveryTimeSlot, language) })
        : t(WHY[day.state as keyof typeof WHY], { day: `${day.name ? day.name + comma(language) : ""}${dayLabel(day.day, language)}` });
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
            <span className="text-zinc-600">{t("Next free:")} </span>
            <span className="font-medium">
              {dayLabel(next.day, language)}{comma(language)}{slotText(next.slot, language)}
            </span>
          </button>
        ) : (
          day && <p className="text-sm text-zinc-600">{t("Nothing later is free in the next weeks. Please contact the shop.")}</p>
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
          {rich(day.fee.mode === "extra" ? t("delivery costs an extra {amount}") : t("delivery on this date costs {amount}"), {
            amount: (
              <>
                {formatPriceAmount(day.fee.amount, shop?.currency)} <CurrencySymbol code={shop?.currency} />
              </>
            ),
          })}
        </>
      )}
    </p>
  );
}
