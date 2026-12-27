"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { getMyOrders } from "@/lib/api";
import { formatPriceAmount } from "@/lib/currency";
import { orderStatusLabel } from "@/lib/order-confirmation";
import type { CustomerOrderSummary } from "@/lib/types";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import AddEarlierOrders from "@/components/AddEarlierOrders";
import CurrencySymbol from "@/components/CurrencySymbol";
import { useT, localeFor, useLanguage } from "@/lib/i18n";

export default function OrderHistoryPage() {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { shopSlug, shopBasePath } = useShop();
  const { customer, loading: authLoading } = useAuth();

  const [orders, setOrders] = useState<CustomerOrderSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !customer) router.replace(`${shopBasePath}/account/login`);
  }, [authLoading, customer, shopBasePath, router]);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!customer) return;
    getMyOrders(shopSlug)
      .then(setOrders)
      .catch((err) => setError(err instanceof Error ? err.message : t("Failed to load orders")));
  }, [shopSlug, customer, reload]);

  if (authLoading || !customer) {
    return <p className="text-zinc-500">{t("Loading…")}</p>;
  }

  return (
    <StorefrontPageShell variant="medium">
      <Link href={`${shopBasePath}/account`} className="tap text-sm text-zinc-500 hover:text-accent-text mb-3 inline-block">
        {t("← Back to account")}
      </Link>
      <h1 className="text-2xl font-semibold mb-4">{t("Order history")}</h1>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {orders === null && !error && <p className="text-zinc-500">{t("Loading orders…")}</p>}
      {orders !== null && orders.length === 0 && <p className="text-zinc-500">{t("You haven't placed any orders yet.")}</p>}

      <div className="space-y-3">
        {orders?.map((order) => (
          <Link
            key={order.id}
            href={`${shopBasePath}/account/orders/${order.id}`}
            className="block rounded-lg border border-black/10 p-4 hover:border-accent/50 transition-colors"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="font-medium">{t("Order #{shopOrderNumber}", { shopOrderNumber: order.shopOrderNumber })}</p>
                <p className="text-xs text-zinc-500">{new Date(order.createdAt).toLocaleDateString(language === "ar" ? localeFor(language) : undefined)}</p>
              </div>
              <div className="text-end">
                <p className="text-sm">{orderStatusLabel(order.status, order.orderType, t)}</p>
                <p className="font-medium">
                  {formatPriceAmount(order.total, order.currency)} <CurrencySymbol code={order.currency} />
                </p>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {orders !== null && <AddEarlierOrders onAdded={() => setReload((n) => n + 1)} />}
    </StorefrontPageShell>
  );
}
