"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  clearLateChannelOrders,
  confirmScheduledChannelOrder,
  listChannelOrders,
  listChannelProviders,
  markChannelOrderReady,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { useOutletFilter } from "@/lib/outlet-context";
import { marketplaceDeskVisible, useChannelAvailability } from "@/lib/useChannelAvailability";
import { clearLateSummary, providerLabel, splitByDeadline } from "@/lib/channels";
import { useMarketplaceDecision, type MarketplaceDecision } from "@/components/channels/useMarketplaceDecision";
import type { ChannelOrder, ChannelProviderInfo } from "@/lib/types";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import PageShell from "@/components/ui/PageShell";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import BranchBar from "@/components/BranchBar";
import OrdersTabs from "@/components/OrdersTabs";
import ChannelOrderCard from "@/components/channels/ChannelOrderCard";
import PageTitle from "@/components/ui/PageTitle";
import { LINK_OPENED } from "@/lib/native";

// A minute is long next to a seven-minute acceptance window.
const POLL_INTERVAL_MS = 15_000;

export default function MarketplaceOrdersPage() {
  const { user } = useAuth();
  const { data: availability, failed: availabilityFailed, retry: retryAvailability } = useChannelAvailability();
  const { selectedOutletId, outlets } = useOutletFilter();
  const toast = useToast();
  const [orders, setOrders] = useState<ChannelOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [providers, setProviders] = useState<ChannelProviderInfo[] | null>(null);
  // The two human-only marketplace actions go through a confirm dialog.
  const [asking, setAsking] = useState<{ order: ChannelOrder; kind: "ready" | "confirm" } | null>(null);
  const [clearing, setClearing] = useState<null | "asking" | "busy">(null);
  const visible = marketplaceDeskVisible(availability);

  // ?order=12: an alert about that order was tapped. It is brought into view and marked.
  const [wanted, setWanted] = useState<number | null>(null);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    const look = () => {
      shown.current = null;
      setWanted(Number(new URLSearchParams(window.location.search).get("order")) || null);
    };
    const first = setTimeout(look, 0);
    window.addEventListener(LINK_OPENED, look);
    return () => {
      clearTimeout(first);
      window.removeEventListener(LINK_OPENED, look);
    };
  }, []);
  useEffect(() => {
    if (!wanted || shown.current === wanted || !orders?.some((o) => o.id === wanted)) return;
    shown.current = wanted;
    document.getElementById(`channel-order-${wanted}`)?.scrollIntoView({ block: "center" });
  }, [wanted, orders]);
  const missing = wanted !== null && orders !== null && !orders.some((o) => o.id === wanted);

  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    // ponytail: one page of 100, newest first. Fine for a desk that is worked
    // through all day; add paging if a shop ever has more than 100 open ones.
    listChannelOrders({ pageSize: 100, outletId: selectedOutletId ?? undefined })
      .then((r) => {
        if (mine !== latest.current) return;
        setOrders(r.data);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load marketplace orders");
      });
  }, [selectedOutletId]);

  useEffect(() => {
    if (!visible) return;
    refresh();
    const t = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(t);
  }, [visible, refresh]);

  // Capabilities decide which buttons exist. If they cannot be loaded the desk still
  // works; the extra buttons are simply not offered (accept and reject never depend on this).
  useEffect(() => {
    if (!visible) return;
    let live = true;
    listChannelProviders().then(
      (p) => live && setProviders(p),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [visible]);

  const decision = useMarketplaceDecision(refresh);
  const toDecide = (o: ChannelOrder): MarketplaceDecision => ({ id: o.id, provider: o.provider, label: o.displayId ?? o.externalOrderId });

  async function act(order: ChannelOrder, kind: "ready" | "confirm") {
    setBusyId(order.id);
    setActionError(null);
    try {
      if (kind === "ready") await markChannelOrderReady(order.id);
      else await confirmScheduledChannelOrder(order.id);
      toast(kind === "ready" ? "Marked ready for collection" : "Scheduled order confirmed");
      setAsking(null);
      refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "The marketplace did not answer. Nothing was changed.";
      setActionError(msg);
      toast(msg, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function clearLate() {
    setClearing("busy");
    setActionError(null);
    try {
      toast(clearLateSummary(await clearLateChannelOrders(selectedOutletId ?? undefined)));
      setClearing(null);
      refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not clear the late orders. Try again.");
      setClearing("asking");
    }
  }

  const outletName = useMemo(() => new Map(outlets.map((o) => [o.id, o.name])), [outlets]);
  const { open: waiting, late } = splitByDeadline((orders ?? []).filter((o) => o.state === "pending_acceptance"), (o) => o.acceptBy);
  const mapping = (orders ?? []).filter((o) => o.state === "needs_mapping");
  // Clearing also covers late orders that still wait for item mapping.
  const toClear = late.length + splitByDeadline(mapping, (o) => o.acceptBy).late.length;
  const rest = (orders ?? []).filter((o) => o.state !== "pending_acceptance" && o.state !== "needs_mapping");
  const isAdmin = isAdminOrManager(user);

  const card = (o: ChannelOrder) => (
    <ChannelOrderCard
      key={o.id}
      found={o.id === wanted}
      order={o}
      outletName={outletName.get(o.outletId)}
      isAdmin={isAdmin}
      busy={busyId === o.id || decision.busyId === o.id}
      capabilities={providers?.find((p) => p.name === o.provider)?.capabilities}
      onReady={(x) => {
        setActionError(null);
        setAsking({ order: x, kind: "ready" });
      }}
      onConfirmScheduled={(x) => {
        setActionError(null);
        setAsking({ order: x, kind: "confirm" });
      }}
      onAccept={(x) => void decision.accept(toDecide(x))}
      onReject={(x) => decision.reject(toDecide(x))}
    />
  );

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/" />} />
      <PageTitle className="mb-[18px] text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Orders</PageTitle>
      <OrdersTabs />

      {availabilityFailed ? (
        <LoadFailed what="marketplace orders" onRetry={retryAvailability} />
      ) : availability === undefined ? (
        <div aria-busy="true" aria-label="Loading marketplace orders" className="grid gap-3 md:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : !visible ? (
        <EmptyState
          title="Marketplace orders are not available for your shop yet"
          description="When Deliveroo or Talabat orders are switched on for your shop, they will appear here."
        />
      ) : (
        <div className="space-y-6">
          {decision.error && <InlineErrorMessage>{decision.error}</InlineErrorMessage>}
          {actionError && !asking && !clearing && <InlineErrorMessage>{actionError}</InlineErrorMessage>}
          {missing && (
            <p role="status" className="rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              The order from that alert is not in this list. It may belong to another branch, or be older than the last 100.
            </p>
          )}
          {error && orders !== null && <InlineErrorMessage>{error}</InlineErrorMessage>}
          {orders === null ? (
            error ? (
              <LoadFailed what="marketplace orders" onRetry={refresh} />
            ) : (
              <div aria-busy="true" aria-label="Loading marketplace orders" className="grid gap-3 md:grid-cols-2">
                <CardSkeleton />
                <CardSkeleton />
              </div>
            )
          ) : orders.length === 0 ? (
            <EmptyState
              title="No marketplace orders yet"
              description={
                isAdmin
                  ? "Orders from your connected marketplaces show up here the moment they arrive, and you accept them here."
                  : "Orders from your connected marketplaces show up here the moment they arrive."
              }
            />
          ) : (
            <>
              <section aria-labelledby="mk-waiting">
                <h2 id="mk-waiting" className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">
                  Waiting for you ({waiting.length})
                </h2>
                {waiting.length === 0 ? (
                  <p className="text-[13px] text-text-muted">Nothing is waiting. New marketplace orders appear here with their deadline.</p>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">{waiting.map(card)}</div>
                )}
              </section>
              {toClear > 0 && (
                <section aria-labelledby="mk-late">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div>
                      <h2 id="mk-late" className="text-[15px] font-bold text-text-primary dark:text-zinc-50">
                        Time to accept has passed ({toClear})
                      </h2>
                      <p className="text-[13px] text-text-muted">The marketplace may have closed these already. Check there before you prepare one.</p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setActionError(null);
                        setClearing("asking");
                      }}
                    >
                      Clear late orders
                    </Button>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">{late.map(card)}</div>
                </section>
              )}
              {mapping.length > 0 && (
                <section aria-labelledby="mk-mapping">
                  <h2 id="mk-mapping" className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">
                    Needs item mapping ({mapping.length})
                  </h2>
                  <div className="grid gap-3 md:grid-cols-2">{mapping.map(card)}</div>
                </section>
              )}
              {rest.length > 0 && (
                <section aria-labelledby="mk-recent">
                  <h2 id="mk-recent" className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">
                    Recent
                  </h2>
                  <div className="grid gap-3 md:grid-cols-2">{rest.map(card)}</div>
                </section>
              )}
            </>
          )}
          {isAdmin && (
            <p className="text-[12.5px] text-text-faint">
              Connections, credentials and item mappings are in{" "}
              <Link href="/integrations/sales-channels" className="font-semibold text-accent-text hover:underline dark:text-accent">
                Settings, Sales channels
              </Link>
              .
            </p>
          )}
        </div>
      )}

      {asking && (
        <Modal
          size="sm"
          title={asking.kind === "ready" ? "Mark this order ready for collection?" : "Confirm this scheduled order?"}
          onClose={() => setAsking(null)}
        >
          {(requestClose) => (
            <div className="space-y-4">
              <p className="text-sm text-text-secondary dark:text-zinc-300">
                {asking.kind === "ready"
                  ? `This tells ${providerLabel(asking.order.provider, providers ?? undefined)} that order ${asking.order.displayId ?? asking.order.externalOrderId} is ready, and the courier or customer is sent for it. Only do this when the order is really ready. It cannot be undone.`
                  : `This tells ${providerLabel(asking.order.provider, providers ?? undefined)} that you will prepare order ${asking.order.displayId ?? asking.order.externalOrderId} for its scheduled time. Confirm it only if you can.`}
              </p>
              {actionError && <InlineErrorMessage>{actionError}</InlineErrorMessage>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={requestClose}>
                  Not yet
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={busyId === asking.order.id}
                  onClick={() => void act(asking.order, asking.kind)}
                >
                  {asking.kind === "ready" ? "Mark ready" : "Confirm order"}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {clearing && (
        <Modal size="sm" title={`Clear ${toClear === 1 ? "1 late order" : `${toClear} late orders`}?`} onClose={() => setClearing(null)}>
          {(requestClose) => (
            <div className="space-y-4">
              <p className="text-sm text-text-secondary dark:text-zinc-300">
                This closes them in Requital and puts back any stock they were holding. It cannot be undone.
              </p>
              <p className="text-sm text-text-secondary dark:text-zinc-300">
                We first ask the marketplace about each order, and keep any that was accepted there. We do not accept, reject or cancel anything on the
                marketplace.
              </p>
              {actionError && <InlineErrorMessage>{actionError}</InlineErrorMessage>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={requestClose}>
                  Keep them
                </Button>
                <Button type="button" variant="primary" loading={clearing === "busy"} onClick={() => void clearLate()}>
                  Clear late orders
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {decision.dialog}
    </PageShell>
  );
}
