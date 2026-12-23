"use client";

import Money from "@/components/Money";
import { useShopCurrency } from "@/lib/useShopCurrency";
import { useCallback, useEffect, useState } from "react";
import { listAbandonedCarts } from "@/lib/api";
import type { AbandonedCart } from "@/lib/types";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import OrdersTabs from "@/components/OrdersTabs";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export default function AbandonedCartsPage() {
  const currency = useShopCurrency();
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

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/orders" />} />
      <PageTitle className="text-2xl font-semibold mb-1">Abandoned Carts</PageTitle>
      <OrdersTabs />
      <p className="text-sm text-text-muted mb-4">
        Shoppers who started checkout but didn&apos;t complete an order. Turn on recovery emails in Settings &gt;
        Business Information.
      </p>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <Table stickyFirst>
        <THead>
          <tr>
            <TH>Contact</TH>
            <TH className="w-28">Cart value</TH>
            <TH className="w-28">Abandoned</TH>
            <TH className="w-32">Recovery email</TH>
            <TH className="w-24">Recovered</TH>
          </tr>
        </THead>
        <TBody>
          {carts === null ? (
            error ? (
              <tr>
                <td colSpan={5}>
                  <LoadFailed what="abandoned carts" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={5}>
                  <TableSkeleton rows={3} cols={5} />
                </td>
              </tr>
            )
          ) : carts.length === 0 ? (
            <tr>
              <td colSpan={5}>
                <EmptyState
                  title="No abandoned carts yet"
                  description="Shoppers who enter their contact info at checkout but don't complete an order will show up here."
                />
              </td>
            </tr>
          ) : (
            carts.map((c) => (
              <TR key={c.id}>
                <TD>
                  <p className="font-medium">{c.customerName}</p>
                  <p className="text-xs text-text-muted">{c.customerEmail ?? c.customerPhone}</p>
                </TD>
                <TD className="text-text-muted">
                  <span className="max-md:hidden">{c.cartValue}</span>
                  <span className="md:hidden">
                    <Money amount={c.cartValue} currency={currency} />
                  </span>
                </TD>
                <TD className="text-text-muted" title={new Date(c.capturedAt).toLocaleString()}>
                  {timeAgo(c.capturedAt)}
                </TD>
                <TD>
                  {c.recoveryEmailSentAt ? (
                    <span className="text-xs rounded px-2 py-1 border border-green-400 text-green-700 dark:text-green-400">
                      Sent
                    </span>
                  ) : (
                    <span className="text-xs text-text-faint">Not yet</span>
                  )}
                </TD>
                <TD>
                  {c.recoveredOrderId ? (
                    <span className="text-xs rounded px-2 py-1 border border-green-400 text-green-700 dark:text-green-400">
                      Yes{c.recoveredOrderNumber ? ` (#${c.recoveredOrderNumber})` : ""}
                    </span>
                  ) : (
                    <span className="text-xs text-text-faint">No</span>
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
