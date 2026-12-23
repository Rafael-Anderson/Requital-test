"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Power } from "lucide-react";
import { createGiftCard, listGiftCards, updateGiftCard } from "@/lib/api";
import type { GiftCard } from "@/lib/types";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardList, CardListItem } from "@/components/ui/CardList";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { useToast } from "@/components/ui/Toast";
import Tooltip from "@/components/ui/Tooltip";
import ProductsTabs from "@/components/ProductsTabs";
import PageShell from "@/components/ui/PageShell";
import Money from "@/components/Money";
import { useShopCurrency } from "@/lib/useShopCurrency";
import PageTitle from "@/components/ui/PageTitle";

const STATUS_STYLE: Record<GiftCard["status"], string> = {
  active: "border-green-400 text-green-700 dark:text-green-400",
  redeemed: "border-zinc-300 text-text-muted dark:border-zinc-700",
  expired: "border-amber-400 text-amber-700 dark:text-amber-400",
  disabled: "border-red-300 text-red-600 dark:border-red-800 dark:text-red-400",
};

export default function GiftCardsPage() {
  const shopCurrency = useShopCurrency();
  const toast = useToast();
  const [cards, setCards] = useState<GiftCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [issuing, setIssuing] = useState(false);

  // `latest` drops a response a newer refresh has superseded; a failure ends in
  // an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listGiftCards()
      .then((list) => {
        if (mine !== latest.current) return;
        setCards(list);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load gift cards");
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleIssue() {
    const value = Number(amount);
    if (!value || value <= 0) {
      toast("Enter an amount greater than zero", "error");
      return;
    }
    setIssuing(true);
    try {
      const card = await createGiftCard({ initialValue: value, expiresAt: expiresAt || undefined });
      toast(`Issued gift card ${card.code}`);
      setAmount("");
      setExpiresAt("");
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to issue gift card", "error");
    } finally {
      setIssuing(false);
    }
  }

  async function toggleDisabled(card: GiftCard) {
    try {
      const updated = await updateGiftCard(card.id, { status: card.status === "disabled" ? "active" : "disabled" });
      setCards((prev) => (prev ? prev.map((c) => (c.id === card.id ? updated : c)) : prev));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update gift card", "error");
    }
  }

  return (
    <PageShell>
      <BackButton href="/products" />
      <ProductsTabs />
      <PageTitle className="text-2xl font-semibold mb-1">Gift Cards</PageTitle>
      <p className="text-sm text-text-muted mb-4">
        Cards purchased on your storefront show up automatically. Issue one by hand below for service credit or a
        promotion.
      </p>

      <Card className="mb-4">
        <h3 className="text-sm font-semibold mb-3">Issue a gift card</h3>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-32">
            <Input label="Amount" type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="w-44">
            <Input label="Expires (optional)" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </div>
          <Button variant="primary" onClick={handleIssue} disabled={issuing}>
            {issuing ? "Issuing…" : "Issue card"}
          </Button>
        </div>
      </Card>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      {cards !== null && cards.length > 0 && (
        <CardList>
          {cards.map((c) => (
            <CardListItem
              key={c.id}
              openLabel={c.code}
              actions={
                <div className="flex flex-col items-end gap-1">
                  <span className={`text-xs rounded px-2 py-1 border capitalize ${STATUS_STYLE[c.status]}`}>{c.status}</span>
                  {(c.status === "active" || c.status === "disabled") && (
                    <button
                      type="button"
                      onClick={() => toggleDisabled(c)}
                      aria-label={c.status === "disabled" ? `Enable ${c.code}` : `Disable ${c.code}`}
                      className="inline-flex rounded p-2 text-text-muted hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Power className="size-4" />
                    </button>
                  )}
                </div>
              }
            >
              <div className="truncate font-mono text-xs text-text-primary dark:text-zinc-100">{c.code}</div>
              <div className="mt-0.5 text-[13.5px]">
                <span className="font-bold text-text-primary dark:text-zinc-100"><Money amount={c.remainingBalance} currency={c.currency ?? shopCurrency} /></span>
                <span className="text-text-muted"> left of <Money amount={c.initialValue} currency={c.currency ?? shopCurrency} /></span>
              </div>
              <div className="mt-0.5 truncate text-xs text-text-muted">
                {c.purchasedByCustomer?.name ? `Bought by ${c.purchasedByCustomer.name}` : "Issued by the shop"}
              </div>
            </CardListItem>
          ))}
        </CardList>
      )}

      <Table stickyFirst className={cards !== null && cards.length > 0 ? "hidden md:block" : ""}>
        <THead>
          <tr>
            <TH>Code</TH>
            <TH className="w-24">Balance</TH>
            <TH className="w-24">Value</TH>
            <TH className="w-24">Status</TH>
            <TH>Purchased by</TH>
            <TH className="w-24"></TH>
          </tr>
        </THead>
        <TBody>
          {cards === null ? (
            error ? (
              <tr>
                <td colSpan={6}>
                  <LoadFailed what="gift cards" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={6}>
                  <TableSkeleton rows={3} cols={6} />
                </td>
              </tr>
            )
          ) : cards.length === 0 ? (
            <tr>
              <td colSpan={6}>
                <EmptyState title="No gift cards yet" description="Issue one above, or sell a gift card product on your storefront." />
              </td>
            </tr>
          ) : (
            cards.map((c) => (
              <TR key={c.id}>
                <TD className="font-mono text-xs">{c.code}</TD>
                <TD className="text-text-muted"><Money amount={c.remainingBalance} currency={c.currency ?? shopCurrency} /></TD>
                <TD className="text-text-muted"><Money amount={c.initialValue} currency={c.currency ?? shopCurrency} /></TD>
                <TD>
                  <span className={`text-xs rounded px-2 py-1 border capitalize ${STATUS_STYLE[c.status]}`}>{c.status}</span>
                </TD>
                <TD className="text-text-muted">{c.purchasedByCustomer?.name ?? "-"}</TD>
                <TD>
                  {(c.status === "active" || c.status === "disabled") && (
                    <Tooltip label={c.status === "disabled" ? `Enable ${c.code}` : `Disable ${c.code}`}>
                      <button
                        onClick={() => toggleDisabled(c)}
                        aria-label={c.status === "disabled" ? `Enable ${c.code}` : `Disable ${c.code}`}
                        className="p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <Power className="size-4" />
                      </button>
                    </Tooltip>
                  )}
                </TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>
    </PageShell>
  );
}
