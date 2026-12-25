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

export default function OrderDetailPage() {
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
      .catch((err) => setError(err instanceof Error ? err.message : "Order not found"));
  }, [shopSlug, orderId, customer]);

  if (authLoading || !customer) {
    return <p className="text-zinc-500">Loading…</p>;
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
      setError(err instanceof Error ? err.message : "Failed to load invoice");
    } finally {
      setDownloadingInvoice(false);
    }
  }

  return (
    <StorefrontPageShell variant="medium">
      <Link href={`${shopBasePath}/account/orders`} className="tap text-sm text-zinc-500 hover:text-accent-text mb-3 inline-block">
        ← Back to order history
      </Link>
      <h1 className="text-2xl font-semibold mb-4">Order{order ? ` #${order.shopOrderNumber}` : ""}</h1>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {order && (
        <div className="rounded-lg border border-black/10 p-4 space-y-3">
          <div className="flex justify-between">
            <span className="text-zinc-500">Status</span>
            <span className="font-medium">{orderStatusLabel(order.status, order.orderType)}</span>
          </div>
          <div className="text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-zinc-500">Fulfillment</span>
              <span className="capitalize">{order.orderType ?? "-"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Location</span>
              <span>{order.outletName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Delivery address</span>
              <span className="text-end max-w-56">{order.customerAddress}</span>
            </div>
            <GiftOrderNote order={order} />
            {order.receiverName && order.receiverPhone && (
              <div className="flex justify-between">
                <span className="text-zinc-500">Receiver</span>
                <span className="text-end max-w-56">
                  {order.receiverName}
                  <span className="block text-zinc-500" dir="ltr">{order.receiverPhone}</span>
                </span>
              </div>
            )}
            {order.deliveryTimeSlot && (
              <div className="flex justify-between">
                <span className="text-zinc-500">Time slot</span>
                <span>{order.deliveryTimeSlot}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-zinc-500">Payment</span>
              <span>
                {paymentMethodLabel(order.paymentMethod) ?? "-"} · {paymentStatusLabel(order.paymentStatus)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Placed</span>
              <span>{new Date(order.createdAt).toLocaleString()}</span>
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
                <span>Delivery fee</span>
                <span>
                  {formatPriceAmount(order.deliveryFee, order.currency)} <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            {hasAmount(order.discountAmount) && (
              <div className="flex justify-between text-green-600">
                <span>Discount</span>
                <span>
                  -{formatPriceAmount(order.discountAmount!, order.currency)}{" "}
                  <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            {/* Same rule as the tracking page - see lib/order-money-rows.ts.
                This one used truthiness, which on a string is nearly always
                true, so it printed a Tax row for every zero-tax order. */}
            {hasAmount(order.taxAmount) && (
              <div className="flex justify-between text-zinc-500">
                <span>Tax</span>
                <span>
                  {formatPriceAmount(order.taxAmount!, order.currency)}{" "}
                  <CurrencySymbol code={order.currency} />
                </span>
              </div>
            )}
            <div className="flex justify-between font-medium pt-1">
              <span>Total</span>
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
                Track this order
              </Link>
            )}
            {order.hasInvoice && (
              <button
                type="button"
                onClick={handleDownloadInvoice}
                disabled={downloadingInvoice}
                className="tap text-sm text-accent-text hover:underline disabled:opacity-50 cursor-pointer"
              >
                {downloadingInvoice ? "Loading…" : "Download Invoice"}
              </button>
            )}
          </div>
        </div>
      )}
    </StorefrontPageShell>
  );
}
