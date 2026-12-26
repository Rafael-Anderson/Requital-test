"use client";

import type { CheckoutFormState } from "@/lib/useCheckoutForm";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import { useT } from "@/lib/i18n";

function Amount({ value, currency, minus }: { value: number | string; currency?: string; minus?: boolean }) {
  return (
    <>
      {minus ? <bdi dir="ltr">-{formatPriceAmount(value, currency)}</bdi> : formatPriceAmount(value, currency)} <CurrencySymbol code={currency} />
    </>
  );
}

// The order summary of the checkout. Once the server has quoted the
// cart, EVERY figure here is the server's (subtotal, discount, tax, delivery,
// total from POST delivery-quote, which runs the same pricing the order is
// charged with); nothing is added up in the browser. Before a quote exists the
// delivery row says so and the total is withheld rather than shown without
// delivery. The tax row alone falls back to the display mirror (lib/order-tax.ts).
export default function CheckoutSummary({ state }: { state: CheckoutFormState }) {
  const t = useT();
  const { shop, subtotal, taxQuote, discountAmount, giftCardAmount, useStoreCredit, orderType, deliveryQuote, retryDeliveryQuote } = state;
  const currency = shop?.currency;
  const q = deliveryQuote.phase === "ready" ? deliveryQuote.quote : null;
  const priced = q && q.total !== null ? q : null;
  const loading = deliveryQuote.phase === "loading";

  const shownDiscount = priced ? Number(priced.discountAmount) : (discountAmount ?? 0);
  const showTax = priced ? Number(priced.taxAmount) > 0 : !taxQuote.empty;

  let delivery: React.ReactNode;
  if (loading) {
    delivery = <span aria-busy="true" className="inline-block h-4 w-16 rounded bg-black/10 animate-pulse" />;
  } else if (deliveryQuote.phase === "error") {
    delivery = (
      <span className="text-red-600">
        {t("Could not calculate.")}{" "}
        <button type="button" onClick={retryDeliveryQuote} className="tap underline cursor-pointer">
          {t("Retry")}
        </button>
      </span>
    );
  } else if (q?.status === "unavailable") {
    delivery = <span className="text-red-600">{t("Unavailable")}</span>;
  } else if (priced) {
    delivery = Number(priced.deliveryFee) === 0 ? t("Free") : <Amount value={priced.deliveryFee ?? 0} currency={currency} />;
  } else if (orderType === "pickup") {
    delivery = t("Free");
  } else {
    delivery = <span className="text-zinc-500">{t("Calculated after you choose your address")}</span>;
  }

  return (
    <div className="pt-2 border-t border-black/10 space-y-1" data-testid="checkout-summary">
      <div className="flex items-center justify-between">
        <span className="text-zinc-600">{t("Subtotal")}</span>
        <span>
          <Amount value={priced?.subtotal ?? subtotal} currency={currency} />
        </span>
      </div>
      {shownDiscount > 0 && (
        <div className="flex items-center justify-between text-green-600">
          <span>{t("Discount")}</span>
          <span>
            <Amount minus value={shownDiscount} currency={currency} />
          </span>
        </div>
      )}
      {showTax && (
        <div className="flex items-center justify-between">
          <span className="text-zinc-600">
            {shop?.taxInclusive ? t("Includes tax") : t("Tax")}
            {!priced && taxQuote.estimated ? ` ${t("(estimated)")}` : ""}
          </span>
          <span>
            <Amount value={priced ? priced.taxAmount! : taxQuote.taxAmount} currency={currency} />
          </span>
        </div>
      )}
      <div className="flex items-center justify-between gap-3" data-testid="checkout-delivery-row">
        <span className="text-zinc-600">{t("Delivery")}</span>
        <span className="text-end">{delivery}</span>
      </div>
      {q?.status === "unavailable" && q.reason && (
        <p role="alert" className="text-sm text-red-600" data-testid="checkout-delivery-reason">
          {q.reason}
        </p>
      )}
      {q?.status === "needs_address" && q.reason && (
        <p className="text-sm text-zinc-600" data-testid="checkout-delivery-reason">
          {q.reason}
        </p>
      )}
      <div className="flex items-center justify-between pt-1" data-testid="checkout-total-row">
        <span className="text-zinc-600">{t("Total")}</span>
        <span className="font-medium">
          {loading ? (
            <span aria-busy="true" className="inline-block h-4 w-20 rounded bg-black/10 animate-pulse" />
          ) : priced ? (
            <span data-testid="checkout-total">
              <Amount value={priced.total!} currency={currency} />
            </span>
          ) : (
            <span className="text-zinc-500">{t("To be confirmed")}</span>
          )}
        </span>
      </div>
      {priced && ((giftCardAmount ?? 0) > 0 || useStoreCredit) && (
        <p className="text-xs text-zinc-500" data-testid="checkout-credit-note">
          {t("Your gift card and store credit are applied to this total when you place the order.")}
        </p>
      )}
      {shop?.taxDisplayText && <p className="text-xs text-zinc-500">{shop.taxDisplayText}</p>}
    </div>
  );
}

// The total again, for just above Place order on a phone or tablet (the full summary
// has scrolled out of view by then). Hidden from lg up, where the summary card is
// right there and sticky. The same server quote as the summary, never a sum of its own.
export function CheckoutTotalCompact({ state }: { state: CheckoutFormState }) {
  const t = useT();
  const { shop, deliveryQuote } = state;
  const q = deliveryQuote.phase === "ready" ? deliveryQuote.quote : null;
  const priced = q && q.total !== null ? q : null;
  return (
    <div className="flex items-center justify-between font-medium lg:hidden" data-testid="checkout-total-compact">
      <span>{t("Total")}</span>
      {deliveryQuote.phase === "loading" ? (
        <span aria-busy="true" className="inline-block h-4 w-20 rounded bg-black/10 animate-pulse" />
      ) : priced ? (
        <span>
          <Amount value={priced.total!} currency={shop?.currency} />
        </span>
      ) : (
        <span className="text-zinc-500">{t("To be confirmed")}</span>
      )}
    </div>
  );
}
