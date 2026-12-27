"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { HttpError, getCustomOrderPay, startCustomOrderPay } from "@/lib/api";
import { useShop } from "@/lib/shop-context";
import { formatPriceAmount } from "@/lib/currency";
import type { CustomOrderPay } from "@/lib/types";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import CurrencySymbol from "@/components/CurrencySymbol";
import { AUTH_CARD_CLASS, AUTH_HEADING_CLASS, BUTTON_PRIMARY_CLASS } from "@/lib/form-styles";
import { useT, comma, localeFor, slotText, useLanguage } from "@/lib/i18n";
import { formatDeliveryDate } from "@/lib/order-confirmation";

// The pay page of an order the shop prepared for the customer (an admin custom
// order): /pay/<token>. Shows the items, the bill split and the delivery or
// pickup details the shop froze when it sent the link (never its internal
// notes), and a Pay button. Pay creates a fresh gateway session each time, so
// the link never goes stale; the order is confirmed by the gateway, never by
// the page the customer comes back to. No ad or pixel event fires here: the
// path carries a token (lib/redact-token-url.ts, lib/analytics.ts).
function Money({ amount, currency, minus }: { amount: string; currency: string; minus?: boolean }) {
  return (
    <>
      {minus ? <bdi dir="ltr">-{formatPriceAmount(amount, currency)}</bdi> : formatPriceAmount(amount, currency)} <CurrencySymbol code={currency} />
    </>
  );
}

export default function CustomOrderPayPage() {
  const t = useT();
  const language = useLanguage();
  const params = useParams<{ shop: string; token: string }>();
  const { shopBasePath } = useShop();
  const shopSlug = params.shop;
  const token = params.token;

  const [data, setData] = useState<CustomOrderPay | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    getCustomOrderPay(shopSlug, token).then(
      (d) => {
        if (!live) return;
        setData(d);
        setError(null);
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof HttpError && err.status === 404) setNotFound(true);
        else setError(err instanceof Error ? err.message : t("Couldn't load this order"));
      },
    );
    return () => {
      live = false;
    };
  }, [shopSlug, token, reload]);

  async function pay() {
    setStarting(true);
    setError(null);
    try {
      const result = await startCustomOrderPay(shopSlug, token);
      if (result.checkoutUrl) {
        window.location.href = result.checkoutUrl;
        return;
      }
      setReload((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't start the payment"));
    }
    setStarting(false);
  }

  if (notFound) {
    return (
      <StorefrontPageShell variant="narrow">
        <div className={AUTH_CARD_CLASS} data-testid="pay-state-notfound">
          <h1 className={`${AUTH_HEADING_CLASS} mb-2`}>{t("Payment link not found")}</h1>
          <p className="text-sm text-zinc-500">{t("This link is not valid. Please check it, or contact the shop.")}</p>
        </div>
      </StorefrontPageShell>
    );
  }

  if (!data) {
    return (
      <StorefrontPageShell variant="narrow">
        <div className={AUTH_CARD_CLASS}>
          {error ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm text-red-600">{error}</p>
              <button type="button" onClick={() => setReload((k) => k + 1)} className="tap text-sm font-medium text-accent-text hover:underline cursor-pointer">
                {t("Try again")}
              </button>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">{t("Loading…")}</p>
          )}
        </div>
      </StorefrontPageShell>
    );
  }

  const { bill, fulfilment: f, shop } = data;
  const day = language === "ar" ? formatDeliveryDate(f.deliveryDate, localeFor(language)) : f.deliveryDate;
  const c = bill.currency;
  const contact = [shop.phone, shop.email].filter(Boolean).join(" · ");

  return (
    <StorefrontPageShell variant="narrow">
      <div className={`${AUTH_CARD_CLASS} space-y-5`} data-testid={`pay-state-${data.state}`}>
        <div>
          <h1 className={AUTH_HEADING_CLASS}>{t("Your order from {name}", { name: shop.name })}</h1>
          <p className="mt-1 text-sm text-zinc-500">{t("Prepared for {customerName}", { customerName: f.customerName })}</p>
        </div>

        <ul className="space-y-1.5 text-sm">
          {bill.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>
                {l.quantity} × {l.name}
                {l.variantLabel ? ` · ${l.variantLabel}` : ""}
              </span>
              <span className="shrink-0">
                <Money amount={l.lineTotal} currency={c} />
              </span>
            </li>
          ))}
        </ul>

        <dl className="space-y-1 border-t border-zinc-200 pt-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-zinc-500">{t("Subtotal")}</dt>
            <dd>
              <Money amount={bill.subtotal} currency={c} />
            </dd>
          </div>
          {Number(bill.discount.amount) > 0 && (
            <div className="flex justify-between">
              <dt className="text-zinc-500">{t("Discount")}{bill.discount.code ? ` (${bill.discount.code})` : ""}</dt>
              <dd>
                <Money minus amount={bill.discount.amount} currency={c} />
              </dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-zinc-500">{f.orderType === "pickup" ? t("Pickup") : t("Delivery")}</dt>
            <dd>{Number(bill.deliveryFee ?? 0) > 0 ? <Money amount={bill.deliveryFee!} currency={c} /> : t("Free")}</dd>
          </div>
          {bill.taxAmount !== null && Number(bill.taxAmount) > 0 && (
            <div className="flex justify-between">
              <dt className="text-zinc-500">{bill.taxInclusive ? t("Includes tax") : t("Tax")}</dt>
              <dd>
                <Money amount={bill.taxAmount} currency={c} />
              </dd>
            </div>
          )}
          {bill.total !== null && (
            <div className="flex justify-between pt-1 text-base font-semibold">
              <dt>{t("Total")}</dt>
              <dd>
                <Money amount={bill.total} currency={c} />
              </dd>
            </div>
          )}
        </dl>

        <div className="space-y-1 text-sm text-zinc-600">
          {f.orderType === "pickup" ? (
            <p>{t("Pickup at {outletName}", { outletName: f.outletName })}</p>
          ) : (
            <p>{t("Delivery to {value}", { value: [f.customerAddress, f.area, f.regionName].filter(Boolean).join(comma(language)) })}</p>
          )}
          {day && (
            <p>
              {f.orderType === "pickup"
                ? t("Pickup on {date}", { date: day })
                : t("Delivery on {date}", { date: day })}
              {f.deliveryTimeSlot ? comma(language) + slotText(f.deliveryTimeSlot, language) : ""}
            </p>
          )}
          {f.receiverName && (
            <p>
              {t("Receiver: {receiverName}", { receiverName: f.receiverName })}
              {f.receiverPhone && <>{comma(language)}<bdi>{f.receiverPhone}</bdi></>}
            </p>
          )}
          {f.receiverMessage && <p>{t("Gift message: {receiverMessage}", { receiverMessage: f.receiverMessage })}</p>}
          {f.customerNote && <p>{t("Note: {customerNote}", { customerNote: f.customerNote })}</p>}
        </div>

        {data.state === "payable" && (
          <div className="space-y-2">
            <button type="button" onClick={() => void pay()} disabled={starting} className={BUTTON_PRIMARY_CLASS}>
              {starting ? t("Redirecting…") : t("Pay")}
            </button>
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
          </div>
        )}
        {data.state === "paid" && (
          <div className="space-y-2" role="status">
            <p className="text-sm font-medium text-green-700">
              {data.order
                ? t("Paid. Thank you: your order is #{number}.", { number: data.order.shopOrderNumber })
                : t("Paid. Thank you.")}
            </p>
            {data.order && (
              <Link href={`${shopBasePath}/orders/${data.order.trackingToken}`} className="tap text-sm font-medium text-accent-text hover:underline">
                {t("Track your order")}
              </Link>
            )}
          </div>
        )}
        {data.state === "unavailable" && (
          <p role="status" className="text-sm text-amber-700">
            {contact
              ? t("Card payment is temporarily unavailable. Please contact the shop: {contact}.", { contact })
              : t("Card payment is temporarily unavailable. Please contact the shop.")}
          </p>
        )}
        {data.state === "expired" && (
          <p role="status" className="text-sm text-red-600">
            {t("This payment link has expired. Ask the shop to send you a new one.")}
          </p>
        )}
        {data.state === "cancelled" && (
          <p role="status" className="text-sm text-red-600">
            {t("This order was cancelled by the shop. Nothing is owed.")}
          </p>
        )}
        {data.state === "review" && (
          <p role="status" className="text-sm text-amber-700">
            {t("A payment for this order reached the shop after it was closed. The shop is checking it and will contact you. Please do not pay again.")}
          </p>
        )}
        {data.state === "closed" && (
          <p role="status" className="text-sm text-zinc-600">
            {t("No online payment is needed for this order. The shop will arrange payment with you.")}
          </p>
        )}

        {contact && data.state !== "unavailable" && (
          <p className="text-xs text-zinc-500">
            {t("Questions? Contact {name}: {contact}", { name: shop.name, contact })}
          </p>
        )}
      </div>
    </StorefrontPageShell>
  );
}
