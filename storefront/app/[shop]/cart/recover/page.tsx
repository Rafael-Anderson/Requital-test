"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useCart } from "@/lib/cart";
import { recoverAbandonedCart } from "@/lib/api";
import { holdRecoveredDetails } from "@/lib/recovered-details";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { useT } from "@/lib/i18n";

// Where a reminder's link lands. It rebuilds the cart from the saved copy and, when the
// shopper had already gone to pay, brings back the details they typed. Falls back to the
// shop's first outlet when the saved cart has none.
function RecoverContent() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { shopSlug, shopBasePath, outlets, loading: shopLoading } = useShop();
  const { addItem, removeItem } = useCart();
  const [status, setStatus] = useState<"loading" | "error">("loading");

  useEffect(() => {
    if (shopLoading) return;
    const token = searchParams.get("token");
    if (!token) {
      setStatus("error");
      return;
    }
    recoverAbandonedCart(token)
      .then(({ cartItems, outletId, details }) => {
        const resolvedOutletId = outletId ?? outlets[0]?.id;
        if (!resolvedOutletId || cartItems.length === 0) {
          setStatus("error");
          return;
        }
        for (const item of cartItems) {
          // The same phone may still hold this cart: bring it back, never double it.
          removeItem(item.productId, item.variantId);
          addItem(
            {
              productId: item.productId,
              variantId: item.variantId,
              variantLabel: item.variantLabel,
              name: item.name,
              price: item.price,
              thumbnail: item.thumbnail,
              maxStock: null,
              isGiftCard: item.isGiftCard || undefined,
              note: item.note,
              // No taxRate: a recovered cart is rebuilt from the abandoned-cart
              // snapshot, which never carried one. lib/order-tax.ts treats that
              // as unknown and labels the quote estimated rather than guessing
              // silently.
            },
            item.quantity,
            resolvedOutletId,
          );
        }
        holdRecoveredDetails(shopSlug, details);
        // They had already filled in checkout: straight back to it.
        router.replace(`${shopBasePath}/${details ? "checkout" : "cart"}`);
      })
      .catch(() => setStatus("error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopLoading, outlets]);

  if (status === "error") {
    return (
      <StorefrontPageShell variant="narrow">
        <div className="text-center">
          <h1 className="text-xl font-semibold mb-2">{t("This link has expired")}</h1>
          <p className="text-sm text-zinc-500 mb-4">
            {t("That cart has already been checked out, or this recovery link is no longer valid.")}
          </p>
          <Link href={shopBasePath || "/"} className="text-accent-text hover:underline">
            {t("Continue shopping")}
          </Link>
        </div>
      </StorefrontPageShell>
    );
  }

  return <p className="text-zinc-500">{t("Restoring your cart…")}</p>;
}

export default function CartRecoverPage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-zinc-500">{t("Loading…")}</p>}>
      <RecoverContent />
    </Suspense>
  );
}
