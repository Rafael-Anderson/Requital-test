"use client";

import { useEffect, useState } from "react";
import { formatPriceAmount } from "@/lib/currency";
import { hasAmount } from "@/lib/order-money-rows";
import { orderStatusLabel, paymentMethodLabel, paymentStatusLabel } from "@/lib/order-confirmation";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { getMyInvoiceHtml, getMyOrder } from "@/lib/api";
import type { CustomerOrderSummary } from "@/lib/types";
import GiftOrderNote from "@/components/GiftOrderNote";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import CurrencySymbol from "@/components/CurrencySymbol";
import { useT, slotText, useLanguage, localeFor } from "@/lib/i18n";

export default function OrderDetailPage() {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { shopSlug, shopBasePath } = useShop();
  const { customer, loading: authLoading } = useAuth();
  const params = useParams<{ id: string }>();
  const orderId = Number(params.id);

  const [order, setOrder] = useState<CustomerOrderSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);

  useEffect(() => {
    if (!authLoading && !customer) router.replace(`${shopBasePath}/account/login`);
  }, [authLoading, customer, shopBasePath, router]);

  useEffect(() => {
    if (!customer) return;
    getMyOrder(shopSlug, orderId)
      .then(setOrder)
      .catch((err) => setError(err instanceof Error ? err.message : t("Order not found")));
  }, [shopSlug, orderId, customer]);

  if (authLoading || !customer) {
    return <p className="text-zinc-500">{t("Loading…")}</p>;
  }

  // Opens the invoice as a real HTML document in a new tab (via a Blob URL)
  // rather than a plain <a href> — the endpoint needs the customer's bearer
  // token attached (see lib/api.ts's authedFetchText), which a static link
  // can't do. From there the browser's own Print > Save as PDF covers
  // "download as PDF" without this app carrying a PDF-generation dependency.
  async function handleDownloadInvoice() {
    setDownloadingInvoice(true);
    try {
      const html = await getMyInvoiceHtml(shopSlug, orderId);
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to load invoice"));
    } finally {
      setDownloadingInvoice(false);
    }
  }

  return (
    <StorefrontPageShell variant="medium">
      <Link href={`${shopBasePath}/account/orders`} className="tap text-sm text-zinc-500 hover:text-accent-text mb-3 inline-block">
        {t("← Back to order history")}
      </Link>
      <h1 className="text-2xl font-semibold mb-4">{t("Order")}{order ? ` #${order.shopOrderNumber}` : ""}</h1>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {order && (
        <div className="rounded-lg border border-black/10 p-4 space-y-3">
          <div className="flex justify-between">
            <span className="text-zinc-500">{t("Status")}</span>
            <span className="font-medium">{orderStatusLabel(order.status, order.orderType, t)}</span>
          </div>
          <div className="text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-zinc-500">{t("Fulfillment")}</span>
              <span>{order.orderType ? (order.orderType === "pickup" ? t("Pickup") : t("Delivery")) : "-"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">{t("Location")}</span>
              <span><bdi>{order.outletName}</bdi></span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">{t("Delivery address")}</span>
              <span className="text-end max-w-56"><bdi>{order.customerAddress}</bdi></span>
            </div>
            <GiftOrderNote order={order} />
            {order.receiverName && order.receiverPhone && (
              <div className="flex justify-between">
                <span className="text-zinc-500">{t("Receiver")}</span>
                <span className="text-end max-w-56">
                  <bdi>{order.receiverName}</bdi>
                  <span className="block text-zinc-500" dir="ltr">{order.receiverPhone}</span>
                </span>
              </div>
            )}
            {order.deliveryTimeSlot && (
              <div className="flex justify-between">
                <span className="text-zinc-500">{t("Time slot")}</span>
                <span>{slotText(order.deliveryTimeSlot, language)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-zinc-500">{t("Payment")}</span>
              <span>
                {paymentMethodLabel(order.paymentMethod, t) ?? "-"} · {paymentStatusLabel(order.paymentStatus, t)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">{t("Placed")}</span>
              <span>{new Date(order.createdAt).toLocaleString(language === "ar" ? localeFor(language) : undefined)}</span>
            </div>
          </div>

          <div className="border-t border-black/10 pt-3 text-sm space-y-1">
            {order.items.map((item, i) => (
              <div key={i} className="flex justify-between">
                <div>
                  <span>
                    {item.quantity}× {item.productName}
                  </span>
                  {item.variantLabel && <p className="text-xs text-zinc-500">{item.variantLabel}</p>}
                </div>
                <span>
                  {formatPriceAmount(item.priceAtPurchase, order.currency)} <CurrencySymbol code={order.currency} />
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-black/10 pt-3 text-sm space-y-1">
            {order.deliveryFee && (
              <div className="flex justify-between text-zinc-500">
                <span>{t("Delivery fee")}</span>
                <span>
                  {formatPriceAmount(order.deliveryFee, order.currency)} <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            {hasAmount(order.discountAmount) && (
              <div className="flex justify-between text-green-600">
                <span>{t("Discount")}</span>
                <span>
                  <bdi dir="ltr">-{formatPriceAmount(order.discountAmount!, order.currency)}</bdi>{" "}
                  <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            {/* Same rule as the tracking page - see lib/order-money-rows.ts.
                This one used truthiness, which on a string is nearly always
                true, so it printed a Tax row for every zero-tax order. */}
            {hasAmount(order.taxAmount) && (
              <div className="flex justify-between text-zinc-500">
                <span>{t("Tax")}</span>
                <span>
                  {formatPriceAmount(order.taxAmount!, order.currency)}{" "}
                  <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            <div className="flex justify-between font-medium pt-1">
              <span>{t("Total")}</span>
              <span>
                {formatPriceAmount(order.total, order.currency)} <CurrencySymbol code={order.currency} />
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {order.trackingToken && (
              <Link
                href={`${shopBasePath}/orders/track?token=${order.trackingToken}`}
                className="tap text-sm text-accent-text hover:underline"
              >
                {t("Track this order")}
              </Link>
            )}
            {order.hasInvoice && (
              <button
                type="button"
                onClick={handleDownloadInvoice}
                disabled={downloadingInvoice}
                className="tap text-sm text-accent-text hover:underline disabled:opacity-50 cursor-pointer"
              >
                {downloadingInvoice ? t("Loading…") : t("Download Invoice")}
              </button>
            )}
          </div>
        </div>
      )}
    </StorefrontPageShell>
  );
}
