"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { lookupOrder, getMyOrder } from "@/lib/api";
import type { OrderLookupResult } from "@/lib/types";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { AUTH_CARD_CLASS, AUTH_HEADING_CLASS, FIELD_CLASS, BUTTON_PRIMARY_CLASS } from "@/lib/form-styles";
import DeliveryPhoto from "@/components/DeliveryPhoto";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import { isOrder, orderStatusLabel } from "@/lib/order-confirmation";
import { useT, rich, slotText, useLanguage } from "@/lib/i18n";

function TrackOrderContent() {
  const t = useT();
  const language = useLanguage();
  const { shopSlug, shopBasePath, shop } = useShop();
  const { customer, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();

  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [order, setOrder] = useState<OrderLookupResult | null>(null);
  // The code that found `order`, not whatever is typed in the box since.
  const [orderToken, setOrderToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Whether the order just looked up is one of the signed-in customer's own
  // — confirmed server-side via the customer-scoped order endpoint (it
  // 404s for an order that isn't theirs), not inferred client-side, since
  // OrderLookupResult itself is intentionally identity-agnostic (see
  // PublicService.lookupOrder — no customerId/email/phone in that response).
  const [ownedByCurrentCustomer, setOwnedByCurrentCustomer] = useState(false);

  async function handleLookup(code: string) {
    if (!code.trim()) return;
    setLoading(true);
    setError(null);
    setOrder(null);
    try {
      setOrder(await lookupOrder(code.trim()));
      setOrderToken(code.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Couldn't find that order"));
    } finally {
      setLoading(false);
    }
  }

  // Auto-lookup when arriving via a link that already has ?token=...
  useEffect(() => {
    const fromUrl = searchParams.get("token");
    if (fromUrl) void handleLookup(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Separate from handleLookup and gated on authLoading rather than done
  // inline: whether `customer` has hydrated yet from localStorage can't be
  // assumed at the moment auto-lookup fires on mount, so this re-checks
  // ownership any time either the order or the auth state actually settles.
  useEffect(() => {
    if (!order || authLoading) return;
    if (!customer) {
      setOwnedByCurrentCustomer(false);
      return;
    }
    let cancelled = false;
    getMyOrder(shopSlug, order.id)
      .then(() => {
        if (!cancelled) setOwnedByCurrentCustomer(true);
      })
      .catch(() => {
        // Not theirs (someone else's order, e.g. a gift, shared via link) —
        // guest-style tracking still works fine, just no "this is yours"
        // treatment below.
        if (!cancelled) setOwnedByCurrentCustomer(false);
      });
    return () => {
      cancelled = true;
    };
  }, [order, customer, authLoading, shopSlug]);

  return (
    <StorefrontPageShell variant="narrow">
      <div className={AUTH_CARD_CLASS}>
      <h1 className={`${AUTH_HEADING_CLASS} mb-2`}>{t("Track your order")}</h1>
      {customer ? (
        <p className="text-sm text-zinc-500 mb-6">
          {rich(
            t("Signed in as {name}. Look up any order below by its tracking code, or see everything at once in your {link}.", {
              name: customer.name,
            }),
            {
              link: (
                <Link href={`${shopBasePath}/account/orders`} className="text-accent-text hover:underline">
                  {t("order history")}
                </Link>
              ),
            },
          )}
        </p>
      ) : (
        <p className="text-sm text-zinc-500 mb-6">
          {rich(
            t("Enter the tracking code from your order confirmation to check its status. No account needed. Already have an account? {link} to see your full order history instead of tracking one order at a time."),
            {
              link: (
                <Link href={`${shopBasePath}/account/login`} className="text-accent-text hover:underline">
                  {t("Sign in||in a sentence")}
                </Link>
              ),
            },
          )}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleLookup(token);
        }}
        className="flex gap-2"
      >
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={t("Tracking code")}
          aria-label={t("Tracking code")}
          className={`flex-1 ${FIELD_CLASS}`}
        />
        <button type="submit" disabled={loading} className={BUTTON_PRIMARY_CLASS}>
          {loading ? t("Looking up…") : t("Track")}
        </button>
      </form>

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {!order && !error && shop && (
        <p className="text-xs text-zinc-500 mt-4 max-md:text-sm">{t("Orders from {name} can be tracked here.", { name: shop.name })}</p>
      )}
      </div>

      {order && (
        <div className="mt-6 rounded-lg border border-black/10 bg-background p-4 space-y-3">
          {ownedByCurrentCustomer && (
            <div className="flex items-center justify-between gap-3 -mt-1 -mx-1 mb-1 px-1 pb-3 border-b border-black/10">
              <p className="text-xs text-accent-text">{t("This is one of your orders.")}</p>
              <Link href={`${shopBasePath}/account/orders/${order.id}`} className="text-xs text-accent-text hover:underline shrink-0">
                {t("View full details →")}
              </Link>
            </div>
          )}
          <div>
            <p className="text-xs text-zinc-500 uppercase tracking-wide">{t("Order #{shopOrderNumber}", { shopOrderNumber: order.shopOrderNumber })}</p>
            <p className="font-medium">{isOrder(order) ? orderStatusLabel(order.status, order.orderType, t) : t("Payment not received, so no order has been placed yet")}</p>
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
            {order.estimatedTime && (
              <div className="flex justify-between">
                <span className="text-zinc-500">{t("Estimated time")}</span>
                <span>{order.estimatedTime}</span>
              </div>
            )}
            {order.deliveryTimeSlot && (
              <div className="flex justify-between">
                <span className="text-zinc-500">{t("Time slot")}</span>
                <span>{slotText(order.deliveryTimeSlot, language)}</span>
              </div>
            )}
          </div>
          {order.hasDeliveryPhoto && (
            <DeliveryPhoto token={orderToken} orderNumber={order.shopOrderNumber} className="border-t border-black/10 pt-3" />
          )}
          <div className="border-t border-black/10 pt-3 text-sm space-y-1">
            {order.items.map((item, i) => (
              <div key={i} className="flex justify-between">
                <div>
                  <span>
                    {item.quantity}× {item.productName}
                  </span>
                  {item.variantLabel && <p className="text-xs text-zinc-500">{item.variantLabel}</p>}
                </div>
              </div>
            ))}
            <div className="flex justify-between font-medium pt-1">
              <span>{t("Total")}</span>
              <span>
                {formatPriceAmount(order.total, order.currency)} <CurrencySymbol code={order.currency} />
              </span>
            </div>
          </div>

          {/* Light touch, not a wall: a guest holding this link whose order
              contact happens to already have a registered account gets a
              nudge, never a requirement — guest tracking above works
              exactly the same whether or not this renders. Never shown once
              they're actually signed in (that's the "this is one of your
              orders" banner above instead), and never shown if it's already
              confirmed to be someone else's order while a different
              customer is signed in. */}
          {!customer && order.hasAccount && (
            <div className="border-t border-black/10 pt-3">
              <p className="text-xs text-zinc-500">
                {rich(
                  t("This order is linked to an account on {shop}. {link} to see all your orders in one place.", {
                    shop: shop?.name ?? t("this store"),
                  }),
                  {
                    link: (
                      <Link href={`${shopBasePath}/account/login`} className="text-accent-text hover:underline">
                        {t("Sign in||in a sentence")}
                      </Link>
                    ),
                  },
                )}
              </p>
            </div>
          )}
        </div>
      )}
    </StorefrontPageShell>
  );
}

export default function TrackOrderPage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-zinc-500">{t("Loading…")}</p>}>
      <TrackOrderContent />
    </Suspense>
  );
}
