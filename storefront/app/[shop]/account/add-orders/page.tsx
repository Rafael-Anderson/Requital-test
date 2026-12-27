"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { confirmOrdersLink } from "@/lib/api";
import { BUTTON_PRIMARY_CLASS, AUTH_CARD_CLASS, AUTH_HEADING_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { useT } from "@/lib/i18n";

// The link sent to the email address on earlier orders. Opening it does nothing by
// itself (mail scanners open links), and it only works for the account that asked.
function AddOrdersContent() {
  const t = useT();
  const { shopSlug, shopBasePath } = useShop();
  const { customer, loading } = useAuth();
  const token = useSearchParams().get("token") ?? "";
  const [working, setWorking] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd() {
    setWorking(true);
    setError(null);
    try {
      setAdded((await confirmOrdersLink(shopSlug, token)).added);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong. Please try again."));
    } finally {
      setWorking(false);
    }
  }

  return (
    <StorefrontPageShell variant="narrow">
      <div className={`${AUTH_CARD_CLASS} space-y-3`}>
        <h1 className={AUTH_HEADING_CLASS}>{t("Add your earlier orders to your account")}</h1>
        {loading ? (
          <p className="text-sm text-zinc-500">{t("Loading…")}</p>
        ) : !customer ? (
          <>
            <p className="text-sm text-zinc-500">{t("Sign in to the account that asked for this link, then open the link again.")}</p>
            <Link href={`${shopBasePath}/account/login`} className={`flex w-full items-center justify-center ${BUTTON_PRIMARY_CLASS}`}>
              {t("Sign in")}
            </Link>
          </>
        ) : added !== null ? (
          <>
            <p className="text-sm text-zinc-500">{added > 0 ? t("Added to your orders.") : t("There are no more orders to add.")}</p>
            <Link href={`${shopBasePath}/account/orders`} className="tap text-sm text-accent-text hover:underline">
              {t("Order history")}
            </Link>
          </>
        ) : (
          <>
            <p className="text-sm text-zinc-500">{t("Orders placed with this email address will be added to {name}.", { name: customer.name })}</p>
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
            <button type="button" onClick={handleAdd} disabled={working || !token} className={`w-full ${BUTTON_PRIMARY_CLASS}`}>
              {working ? t("Please wait…") : t("Add my orders")}
            </button>
          </>
        )}
      </div>
    </StorefrontPageShell>
  );
}

export default function AddOrdersPage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-zinc-500">{t("Loading…")}</p>}>
      <AddOrdersContent />
    </Suspense>
  );
}
