"use client";

import type { CheckoutFormState } from "@/lib/useCheckoutForm";
import { fulfilmentUnavailableMessage } from "@/lib/fulfilment";
import { storeButtonClassName } from "@/lib/button-style";
import { FIELD_CLASS } from "./checkout-field-styles";
import { useT } from "@/lib/i18n";

// Shown instead of the whole form when nothing can be ordered. The button is
// rendered (disabled) so the shopper sees why, not a page with no way forward.
export function FulfilmentUnavailable({ state }: { state: CheckoutFormState }) {
  const t = useT();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("Checkout")}</h1>
      <p role="alert" className="text-sm text-red-600">
        {fulfilmentUnavailableMessage(state.fulfilment.reason, t)}
      </p>
      <button type="button" disabled className={`w-full h-11 font-medium ${storeButtonClassName(state.shop)}`}>
        {t("Place order")}
      </button>
    </div>
  );
}

// The Delivery / Pickup choice, the branch picker and, for pickup, where to
// collect. The Delivery / Pickup buttons exist only when the selected outlet
// offers both; a single option is applied with no control (the fields below
// already show only what that option needs).
export default function FulfilmentSection({ state }: { state: CheckoutFormState }) {
  const t = useT();
  const { fulfilment, orderType, setOrderType, outletOptions, outletId, setOutletId, selectedOutlet } = state;
  return (
    <>
      {fulfilment.mode === "both" && (
        <div>
          <p className="text-sm font-medium mb-2">{t("Fulfillment")}</p>
          <div className="flex gap-2">
            {(["delivery", "pickup"] as const).map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={orderType === type}
                onClick={() => setOrderType(type)}
                className={`flex-1 h-10 max-md:h-11 rounded-lg border font-medium cursor-pointer transition-colors ${
                  orderType === type ? "border-accent bg-accent/10 text-accent-text" : "border-black/15 bg-white text-zinc-600"
                }`}
              >
                {type === "delivery" ? t("Delivery") : t("Pickup")}
              </button>
            ))}
          </div>
        </div>
      )}

      {outletOptions.length > 1 && (
        <div>
          <label className="text-sm font-medium block mb-1">{orderType === "pickup" ? t("Pickup location") : t("Branch")}</label>
          <select value={outletId ?? ""} onChange={(e) => setOutletId(Number(e.target.value))} className={FIELD_CLASS}>
            {outletOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.deliveryEnabled && o.pickupEnabled ? "" : o.pickupEnabled ? ` ${t("(pickup only)")}` : ` ${t("(delivery only)")}`}
                {o.isOpen ? "" : ` ${t("(closed)")}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {selectedOutlet && !selectedOutlet.isOpen && <p className="text-sm text-red-600">{t("This location is currently closed.")}</p>}

      {orderType === "pickup" && selectedOutlet && (
        <div data-testid="pickup-details" className="rounded-lg border border-black/10 p-4 text-sm space-y-1">
          <p className="font-medium">{t("Pickup from")}</p>
          <p><bdi>{selectedOutlet.name}</bdi></p>
          {selectedOutlet.area && <p className="text-zinc-600">{selectedOutlet.area}</p>}
          {selectedOutlet.phone && <p className="text-zinc-600">{selectedOutlet.phone}</p>}
        </div>
      )}
    </>
  );
}
