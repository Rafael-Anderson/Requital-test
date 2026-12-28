"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { usesPanel } from "@/lib/access";
import { listOrders } from "@/lib/api";
import { ORDERS_CHANGED } from "@/lib/order-view";
import { setWaitingOrders } from "@/lib/phone-chrome";
import { clearNotifications, keepStaffPush } from "@/lib/push";
import { diffNewOrderIds, playOrderSound } from "@/lib/notification-sound";

// Matches the Orders kanban's own polling cadence (admin/app/orders/page.tsx)
// — this banner mirrors that page's data, so it doesn't need to be fresher
// than the page itself. No websocket/SSE infra exists anywhere in this app;
// polling is consistent with everything else here, not just simpler. Also
// the one app-wide poller Feature 7's sound notification reuses, rather
// than adding a second competing poll loop — pageSize widened from 1
// (count-only) to 50 so the actual order ids/names are available to diff
// against and to show in the notification, not just a total.
const POLL_INTERVAL_MS = 20_000;
const FETCH_PAGE_SIZE = 50;

interface NewOrder {
  id: number;
  shopOrderNumber: number;
  customerName: string;
}

export default function NewOrderBanner() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [pendingCount, setPendingCount] = useState(0);
  const [newOrders, setNewOrders] = useState<NewOrder[]>([]);
  // null until the first poll completes — that first poll seeds this set
  // silently (every order in it already existed before this session
  // started watching), so the sound/notification only ever fires for an
  // order that shows up in a LATER poll it wasn't in.
  const seenIdsRef = useRef<Set<number> | null>(null);

  useEffect(() => {
    // 'viewer' has no accept action (Orders status PATCH is admin/branch/
    // order_manager only) — a persistent "go accept this" banner makes no
    // sense for a role that structurally can't act on it.
    if (!user || (user.role === "viewer" || !usesPanel(user))) return;
    let cancelled = false;
    let latest = 0;

    async function poll() {
      const mine = ++latest;
      try {
        const res = await listOrders({ status: "pending", acceptable: true, pageSize: FETCH_PAGE_SIZE });
        // An answer from before the last change would put the old number back.
        if (cancelled || mine !== latest) return;
        setPendingCount(res.total);
        setWaitingOrders(res.total);

        // An order paid online is accepted already: it rings like any new one, but does
        // not wait for anybody.
        const orders = [...res.data, ...(res.justPaid ?? [])];
        const fetchedIds = orders.map((o) => o.id);
        if (seenIdsRef.current === null) {
          seenIdsRef.current = new Set(fetchedIds);
          return;
        }
        const newIds = diffNewOrderIds(seenIdsRef.current, fetchedIds);
        if (newIds.length === 0) return;
        const arrived = orders.filter((o) => newIds.includes(o.id));
        setNewOrders((prev) => [...prev, ...arrived.map((o) => ({ id: o.id, shopOrderNumber: o.shopOrderNumber, customerName: o.customerName }))]);
        playOrderSound();
      } catch {
        // Silent — a failed poll just leaves the last-known state showing;
        // this is a convenience banner, not a source of truth.
      }
    }

    poll();
    const id = setInterval(poll, POLL_INTERVAL_MS);
    window.addEventListener(ORDERS_CHANGED, poll);
    return () => {
      cancelled = true;
      window.removeEventListener(ORDERS_CHANGED, poll);
      clearInterval(id);
      setWaitingOrders(0);
    };
  }, [user]);

  const works = !!user && user.role !== "viewer" && usesPanel(user);
  useEffect(() => {
    if (works) void keepStaffPush().catch(() => undefined);
  }, [works]);
  // The orders are on the screen now, so the phone's own notifications about them can go.
  const onOrders = works && pathname?.startsWith("/orders");
  useEffect(() => {
    if (!onOrders) return;
    const clear = () => {
      if (document.visibilityState === "visible") void clearNotifications().catch(() => undefined);
    };
    clear();
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  }, [onOrders]);

  function dismiss(orderId: number) {
    setNewOrders((prev) => prev.filter((o) => o.id !== orderId));
  }

  function viewOrder(orderId: number) {
    dismiss(orderId);
    router.push(`/orders?orderId=${orderId}`);
  }

  if (!user || (user.role === "viewer" || !usesPanel(user))) return null;

  return (
    <>
      {pendingCount > 0 && (
        // A phone shows this number on the Orders button of its bottom bar.
        <div className="flex max-md:hidden items-center justify-between gap-4 border-b border-accent/30 dark:border-accent/40 bg-accent/10 dark:bg-accent/15 px-6 py-2.5 text-sm text-accent-text dark:text-accent">
          <span>
            {pendingCount} new order{pendingCount === 1 ? "" : "s"} waiting to be accepted.
          </span>
          <Link href="/orders" className="shrink-0 font-medium hover:opacity-70">
            View orders
          </Link>
        </div>
      )}

      {/* Persistent — does not auto-dismiss, unlike the Toast system (which
          always auto-dismisses via a timeout, see Toast.tsx). Stays until
          the merchant explicitly views or dismisses each order. */}
      {newOrders.length > 0 && (
        <>
        {/* A phone gets one line under the top bar: the number says how many, one tap opens
            the order (or the New tab when there are several). */}
        <div
          role="status"
          className="md:hidden fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[100] flex items-center gap-1 rounded-[18px] bg-brand-ink ps-4 pe-1 py-1 text-white shadow-lg shadow-black/20 dark:border dark:border-white/15"
        >
          <button
            type="button"
            onClick={() => {
              if (newOrders.length === 1) return viewOrder(newOrders[0].id);
              setNewOrders([]);
              router.push("/orders");
            }}
            className="flex min-h-12 min-w-0 flex-1 items-center justify-between gap-3 text-start"
          >
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">
                {newOrders.length === 1 ? `New order #${newOrders[0].shopOrderNumber}` : `${newOrders.length} new orders`}
              </span>
              <span className="block truncate text-sm text-white/75">
                {newOrders.map((o) => o.customerName).join(", ")}
              </span>
            </span>
            <span className="shrink-0 text-[15px] font-semibold text-brand-mint">View</span>
          </button>
          <button type="button" onClick={() => setNewOrders([])} aria-label="Dismiss new orders" className="flex size-11 shrink-0 items-center justify-center text-white/75">
            <X className="size-5" />
          </button>
        </div>
        <div className="max-md:hidden fixed top-4 end-4 z-[100] w-80 max-w-[calc(100vw-2rem)] space-y-2">
          <div className="rounded-lg border border-accent/30 dark:border-accent/40 bg-surface dark:bg-zinc-900 shadow-lg shadow-black/10">
            <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border dark:border-white/10">
              <span className="text-sm font-semibold">
                {newOrders.length === 1 ? "New order received" : `${newOrders.length} new orders received`}
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-border dark:divide-white/10">
              {newOrders.map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">Order #{order.shopOrderNumber}</p>
                    <p className="text-xs text-text-muted truncate">{order.customerName}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => viewOrder(order.id)}
                      className="text-xs font-medium text-accent-text dark:text-accent hover:opacity-70 cursor-pointer"
                    >
                      View order
                    </button>
                    <button
                      type="button"
                      onClick={() => dismiss(order.id)}
                      aria-label="Dismiss"
                      className="text-text-faint hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        </>
      )}
    </>
  );
}
