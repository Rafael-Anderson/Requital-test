"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getPaymentLinkSummary, startPaymentLinkCheckout } from "@/lib/api";
import { formatPriceAmount } from "@/lib/currency";
import type { PaymentLinkSummary } from "@/lib/types";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import CurrencySymbol from "@/components/CurrencySymbol";
import {
  AUTH_CARD_CLASS,
  AUTH_HEADING_CLASS,
  BUTTON_PRIMARY_CLASS,
} from "@/lib/form-styles";
import { useT } from "@/lib/i18n";

// The landing page for a merchant-sent payment link, and the gateway's cancel
// target. Lives under [shop] rather than at the app root because proxy.ts
// prepends the resolved shop slug to every non-local request, so a top-level
// /pay could never be reached on a real host — and because only here does the
// page sit inside ShopProvider, so it is themed like the rest of the storefront.
//
// Token arrives as ?token=, matching the three existing token pages
// ([shop]/survey, [shop]/orders/track, [shop]/cart/recover) rather than
// inventing a path segment.
function PayContent() {
  const t = useT();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [summary, setSummary] = useState<PaymentLinkSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A missing token is knowable at render time, so it is derived below rather
  // than set from the effect (which would be a cascading-render setState, and
  // there is nothing to load in that case anyway).
  const [loading, setLoading] = useState(Boolean(token));
  const [retryKey, setRetryKey] = useState(0);
  const [starting, setStarting] = useState(false);
  const shownError = token
    ? error
    : t("This payment link is missing its token.");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    // The SUMMARY endpoint, not GET /pay/:token — that one mints a gateway
    // checkout session and writes paymentSessionId, so calling it here would
    // create a live session on every render and every refresh.
    getPaymentLinkSummary(token)
      .then((s) => {
        if (!cancelled) setSummary(s);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : t("Couldn't find that payment link"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, retryKey]);

  async function handlePay() {
    setStarting(true);
    setError(null);
    try {
      const result = await startPaymentLinkCheckout(token);
      if (result.checkoutUrl) {
        window.location.href = result.checkoutUrl;
        return;
      }
      // Paid between render and click — re-read rather than guess.
      setSummary(await getPaymentLinkSummary(token));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Couldn't start the payment"),
      );
      setStarting(false);
    }
  }

  function retry() {
    setError(null);
    setLoading(true);
    setRetryKey((k) => k + 1);
  }

  return (
    <StorefrontPageShell variant="narrow">
      <div className={AUTH_CARD_CLASS}>
        <h1 className={`${AUTH_HEADING_CLASS} mb-2`}>{t("Complete your payment")}</h1>

        {loading && <p className="text-sm text-zinc-500">{t("Loading…")}</p>}

        {!loading && shownError && (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-red-600">{shownError}</p>
            {token && !summary && (
              <button type="button" onClick={retry} className="tap text-sm font-medium text-accent-text hover:underline cursor-pointer">
                {t("Try again")}
              </button>
            )}
          </div>
        )}

        {!loading && summary && (
          <div className="space-y-4">
            <p className="text-sm text-zinc-500">
              {summary.shopName
                ? t("Order {number} from {shop}", { number: `#${summary.shopOrderNumber}`, shop: summary.shopName })
                : t("Order #{shopOrderNumber}", { shopOrderNumber: summary.shopOrderNumber })}
            </p>
            <p className="text-2xl font-semibold">
              {formatPriceAmount(summary.total, summary.currency)}{" "}
              <CurrencySymbol code={summary.currency} />
            </p>

            {summary.alreadyPaid && (
              <p className="text-sm text-green-700">
                {t("This order has already been paid. Nothing further is owed.")}
              </p>
            )}

            {!summary.alreadyPaid && summary.expired && (
              <p className="text-sm text-red-600">
                {t("This payment link has expired. Ask the shop to send you a new one.")}
              </p>
            )}

            {!summary.alreadyPaid && !summary.expired && (
              <button
                type="button"
                onClick={() => void handlePay()}
                disabled={starting}
                className={BUTTON_PRIMARY_CLASS}
              >
                {starting ? t("Redirecting…") : t("Pay now")}
              </button>
            )}
          </div>
        )}
      </div>
    </StorefrontPageShell>
  );
}

export default function PayPage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-zinc-500">{t("Loading…")}</p>}>
      <PayContent />
    </Suspense>
  );
}
