"use client";

import { useCallback, useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import Money from "@/components/Money";
import { abandonedCartWhatsApp, listAbandonedCarts } from "@/lib/api";
import { whatsappShareUrl } from "@/lib/draft-share";
import { relativeTime } from "@/lib/format";
import type { AbandonedCart } from "@/lib/types";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import { CardList, CardListItem, CardListSkeleton } from "@/components/ui/CardList";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import OrdersTabs from "@/components/OrdersTabs";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";

const METHOD_LABELS: Record<string, string> = {
  card_online: "Card (online)",
  paypal: "PayPal",
  tabby: "Tabby",
  tamara: "Tamara",
};

function itemsLine(c: AbandonedCart): string {
  return c.items.map((i) => `${i.quantity}x ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ""}`).join(", ");
}

function Unpaid({ cart }: { cart: AbandonedCart }) {
  if (!cart.unpaid || cart.recoveredOrderId) return null;
  const method = cart.unpaid.method && (METHOD_LABELS[cart.unpaid.method] ?? cart.unpaid.method.replace(/_/g, " "));
  return (
    <p className="mt-1 text-xs text-amber-800 max-md:text-sm dark:text-amber-300">
      <span className="font-semibold">Did not finish paying</span>
      {method && `, ${method}`}
      {cart.unpaid.open && <span className="block text-text-muted">The payment page may still be open.</span>}
    </p>
  );
}

function Reminder({ cart, onOpened }: { cart: AbandonedCart; onOpened: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // Set when the browser did not let us open WhatsApp by itself: the button becomes a link.
  const [url, setUrl] = useState<string | null>(null);
  if (cart.recoveryEmailSentAt) {
    return (
      <span className="rounded border border-green-400 px-2 py-1 text-xs text-green-700 dark:text-green-400">Email sent</span>
    );
  }
  if (cart.recoveredOrderId) return <span className="text-xs text-text-faint">Not needed</span>;
  if (cart.customerEmail) return <span className="text-xs text-text-faint">Not yet</span>;

  async function open() {
    setBusy(true);
    try {
      const { phone, message } = await abandonedCartWhatsApp(cart.id);
      const link = whatsappShareUrl(phone, message);
      const tab = window.open(link, "_blank");
      if (tab) tab.opener = null;
      else setUrl(link);
      onOpened();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not prepare the message", "error");
    } finally {
      setBusy(false);
    }
  }

  const look =
    "inline-flex min-h-9 max-md:min-h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-surface px-3 text-[13px] max-md:text-[15px] font-semibold text-accent-text transition-colors hover:bg-accent-tint disabled:opacity-60 dark:border-white/15 dark:bg-transparent dark:text-brand-mint dark:hover:bg-white/5";
  return (
    <div>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className={look} onClick={() => setUrl(null)}>
          <MessageCircle className="size-4" aria-hidden="true" /> Open WhatsApp
        </a>
      ) : (
        <button type="button" onClick={open} disabled={busy} className={look}>
          <MessageCircle className="size-4" aria-hidden="true" /> {busy ? "Opening..." : "Send on WhatsApp"}
        </button>
      )}
      {cart.whatsappOpenedAt && (
        <p className="mt-1 text-xs text-text-muted">Opened {relativeTime(cart.whatsappOpenedAt)}</p>
      )}
    </div>
  );
}

function Recovered({ cart, word = "Yes" }: { cart: AbandonedCart; word?: string }) {
  if (!cart.recoveredOrderId) return <span className="text-xs text-text-faint">No</span>;
  return (
    <span className="rounded border border-green-400 px-2 py-1 text-xs text-green-700 dark:text-green-400">
      {word}{cart.recoveredOrderNumber ? ` (#${cart.recoveredOrderNumber})` : ""}
    </span>
  );
}

export default function AbandonedCartsPage() {
  const [carts, setCarts] = useState<AbandonedCart[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Try again bumps `reloadKey`; the fetch itself runs in promise callbacks.
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = useCallback(() => {
    setError(null);
    setReloadKey((k) => k + 1);
  }, []);
  useEffect(() => {
    let live = true;
    listAbandonedCarts()
      .then((list) => {
        if (live) setCarts(list);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "Failed to load abandoned carts");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  const placeholder =
    carts === null ? (
      error ? <LoadFailed what="abandoned carts" onRetry={refresh} /> : null
    ) : carts.length === 0 ? (
      <EmptyState
        title="No abandoned carts yet"
        description="Shoppers who enter their contact info at checkout but don't complete an order will show up here."
      />
    ) : null;
  const total = (c: AbandonedCart) => (
    <Money amount={c.unpaid?.total ?? c.cartValue} currency={c.unpaid?.currency ?? c.currency} />
  );

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/orders" />} />
      <PageTitle className="text-2xl font-semibold mb-1">Abandoned Carts</PageTitle>
      <OrdersTabs />
      <p className="text-sm text-text-muted mb-4">
        Shoppers who started checkout but didn&apos;t place an order, or went to pay online and didn&apos;t finish.
        Turn on recovery emails in Settings &gt; Notifications.
      </p>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      {placeholder ? (
        <div className="rounded-2xl border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">{placeholder}</div>
      ) : (
        <>
          {carts === null ? (
            <CardListSkeleton rows={4} selectable={false} />
          ) : (
            <CardList>
              {carts.map((c) => (
                <CardListItem key={c.id} openLabel={c.customerName}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 truncate text-[15px] font-bold">{c.customerName}</p>
                    <p className="shrink-0 text-[15px] font-bold">{total(c)}</p>
                  </div>
                  <p className="truncate text-sm text-text-muted">
                    {c.customerEmail ?? c.customerPhone}, {relativeTime(c.capturedAt)}
                  </p>
                  <Unpaid cart={c} />
                  <p className="mt-1 text-sm [overflow-wrap:anywhere]">{itemsLine(c)}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-3">
                    {(!c.recoveredOrderId || c.recoveryEmailSentAt) && <Reminder cart={c} onOpened={refresh} />}
                    {c.recoveredOrderId && <Recovered cart={c} word="Recovered" />}
                  </div>
                </CardListItem>
              ))}
            </CardList>
          )}
          <Table className="max-md:hidden">
            <THead>
              <tr>
                <TH>Contact</TH>
                <TH>Items</TH>
                <TH className="w-28">Amount</TH>
                <TH className="w-28">Abandoned</TH>
                <TH className="w-44">Reminder</TH>
                <TH className="w-28">Recovered</TH>
              </tr>
            </THead>
            <TBody>
              {carts === null ? (
                <tr>
                  <td colSpan={6}>
                    <TableSkeleton rows={3} cols={6} />
                  </td>
                </tr>
              ) : (
                carts.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      <p className="font-medium">{c.customerName}</p>
                      <p className="text-xs text-text-muted">{c.customerEmail ?? c.customerPhone}</p>
                      <Unpaid cart={c} />
                    </TD>
                    <TD className="max-w-64 text-text-muted">
                      <p className="line-clamp-2" title={itemsLine(c)}>
                        {itemsLine(c)}
                      </p>
                    </TD>
                    <TD className="whitespace-nowrap text-text-muted">{total(c)}</TD>
                    <TD className="whitespace-nowrap text-text-muted" title={new Date(c.capturedAt).toLocaleString()}>
                      {relativeTime(c.capturedAt)}
                    </TD>
                    <TD>
                      <Reminder cart={c} onOpened={refresh} />
                    </TD>
                    <TD>
                      <Recovered cart={c} />
                    </TD>
                  </TR>
                ))
              )}
            </TBody>
          </Table>
        </>
      )}
    </PageShell>
  );
}
