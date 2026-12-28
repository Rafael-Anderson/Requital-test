"use client";

import { Fragment, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { collectCash, listOrders, updateOrderStatus } from "@/lib/api";
import { getCardActionLabel, getNextAction, type Order } from "@/lib/types";
import { relativeTime } from "@/lib/format";
import { useOutletFilter } from "@/lib/outlet-context";
import StatusBadge from "@/components/StatusBadge";
import AddressUnverifiedNotice from "@/components/AddressUnverifiedNotice";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { CardSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import OrdersTabs from "@/components/OrdersTabs";
import OrderDetailModal from "@/components/OrderDetailModal";
import CancelOrderDialog from "@/components/orders/CancelOrderDialog";
import PageShell from "@/components/ui/PageShell";
import ScrollFade from "@/components/ui/ScrollFade";
import { isMarketplaceChannel, splitByDeadline } from "@/lib/channels";
import { AcceptDeadline } from "@/components/channels/ChannelBadges";
import { decisionOf, useMarketplaceDecision } from "@/components/channels/useMarketplaceDecision";
import OrderSourceTag from "@/components/OrderSourceTag";
import OrderSourceControls from "@/components/OrderSourceControls";
import { parseSortParam, parseSourcesParam, parseUdoraShopsParam, withSourceParams } from "@/lib/order-sources";
import { useUdoraFilterShops } from "@/lib/useUdoraFilterShops";
import Link from "next/link";
import AdminOrderSource from "@/components/AdminOrderSource";
import { useAuth } from "@/lib/auth-context";
import { canOpen, canWorkOrders } from "@/lib/access";
import Money from "@/components/Money";
import { GiftTag } from "@/components/GiftBanner";
import { OverLimitTag } from "@/components/orders/MoveOrder";
import DeliveryAssignmentTag from "@/components/orders/DeliveryAssignmentTag";
import { sliderCashLine } from "@/lib/delivery-assignment";
import { Banknote, Bike, Search, X } from "lucide-react";
import RiderOfferTag from "@/components/riders/RiderOfferTag";
import SendToRiderSheet from "@/components/riders/SendToRiderSheet";
import ManageDeliveryModal from "@/components/ManageDeliveryModal";
import { canGoToRider } from "@/lib/riders";
import { useLiveOffers, useRidersOn } from "@/lib/useRiders";
import { useTillOn } from "@/lib/useTill";
import PageTitle from "@/components/ui/PageTitle";
import CreateButton from "@/components/phone/CreateButton";
import PhoneFilter from "@/components/phone/PhoneFilter";
import PhoneOrders from "@/components/orders/PhoneOrders";
import { isDueToday, LIVE_STATUSES } from "@/lib/order-view";
import { usePhone } from "@/lib/usePhone";

// Card action row (see the row itself): one height for everything, the primary
// fills the rest of the row, never wraps; secondary actions are 32px squares.
const CARD_PRIMARY = "h-8 min-w-0 flex-1 whitespace-nowrap px-2";
const CARD_ICON = "size-8 shrink-0 !p-0";

const POLL_INTERVAL_MS = 20_000;

interface Column {
  key: string;
  title: string;
  orders: Order[];
  // Marketplace orders whose time to accept has passed: under the others, not counted.
  late?: Order[];
}

export default function OrdersPage() {
  return (
    <Suspense fallback={null}>
      <OrdersPageContent />
    </Suspense>
  );
}

// useSearchParams() (for the ?orderId= deep link) requires a Suspense
// boundary in Next 16 — same wrapper shape as app/products/page.tsx's own
// InventoryPage/InventoryPageContent split.
function OrdersPageContent() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const phone = usePhone();
  const [searching, setSearching] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  // The quick Cancel on a card opens the same dialog as the detail modal's Cancel.
  const [cancelling, setCancelling] = useState<Order | null>(null);
  // "Send to a rider" for one card, and the Slider booking it can lead to.
  const [sending, setSending] = useState<Order | null>(null);
  const [booking, setBooking] = useState<Order | null>(null);
  const ridersOn = useRidersOn();
  const tillOn = useTillOn();
  const { offers, refresh: refreshOffers } = useLiveOffers(ridersOn);
  const offerOf = useMemo(() => new Map(offers.map((o) => [o.orderId, o])), [offers]);
  const toast = useToast();
  const { selectedOutletId } = useOutletFilter();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Source filter and sort live in the URL (?sources=a,b&sort=source).
  const sourcesParam = searchParams.get("sources");
  const sortParam = searchParams.get("sort");
  const sources = useMemo(() => parseSourcesParam(sourcesParam), [sourcesParam]);
  // Udora shop sub-filter (?udoraShops=1,2) and its options.
  const udoraShopsParam = searchParams.get("udoraShops");
  const udoraShops = useMemo(() => parseUdoraShopsParam(udoraShopsParam), [udoraShopsParam]);
  const udoraShopOptions = useUdoraFilterShops();
  const sort = parseSortParam(sortParam);

  // Deep-link from NewOrderBanner's "View order" action
  // (/orders?orderId=123) — opens the detail modal for that order directly
  // instead of just landing on the list.
  useEffect(() => {
    const orderId = searchParams.get("orderId");
    if (!orderId) return;
    // A phone has the whole page for it; the link itself is not a place to come back to.
    if (phone) router.replace(`/orders/${Number(orderId)}`);
    else setSelectedOrderId(Number(orderId));
  }, [searchParams, phone, router]);

  const filters = useMemo(
    () => ({
      pageSize: 100,
      // The board shows these and nothing else, so nothing else takes up its 100 rows.
      statuses: LIVE_STATUSES,
      outletId: selectedOutletId ?? undefined,
      sources,
      udoraShops,
      // The backend sorts; each column keeps that order when it filters.
      sort: sort === "source" ? ("source" as const) : undefined,
    }),
    [selectedOutletId, sources, sort, udoraShops],
  );

  const refresh = useCallback(async () => {
    try {
      const result = await listOrders(filters);
      setOrders(result.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    }
  }, [filters]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  // The marketplace has to be told, so its orders never take the ordinary route.
  const decision = useMarketplaceDecision(refresh);
  async function handleAdvance(order: Order) {
    const waiting = decisionOf(order);
    if (waiting) return decision.accept(waiting);
    const action = getNextAction(order.status);
    if (!action) return;
    try {
      await updateOrderStatus(order.id, action.next);
      toast(`Order #${order.shopOrderNumber} moved to ${action.next.replace(/_/g, " ")}`);
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update status", "error");
    }
  }

  function handleCancel(order: Order) {
    const waiting = decisionOf(order);
    if (waiting) return decision.reject(waiting);
    setCancelling(order);
  }

  async function handleCollectCash(order: Order) {
    try {
      await collectCash(order.id);
      toast(`Cash collected for order #${order.shopOrderNumber}`);
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to mark cash collected", "error");
    }
  }

  const fresh = splitByDeadline((orders ?? []).filter((o) => o.status === "pending"), (o) => o.marketplace?.acceptBy);
  const columns: Column[] = orders
    ? [
        { key: "new", title: "New Orders", orders: fresh.open, late: fresh.late },
        {
          key: "scheduled",
          title: "Scheduled",
          orders: orders.filter((o) => o.status === "confirmed" && !isDueToday(o.deliveryDate)),
        },
        {
          key: "preparing",
          title: "In Preparation",
          orders: orders.filter(
            (o) =>
              (o.status === "confirmed" && isDueToday(o.deliveryDate)) || o.status === "preparing",
          ),
        },
        {
          key: "delivery",
          title: "Out for Delivery/Ready",
          orders: orders.filter((o) => o.status === "out_for_delivery"),
        },
      ]
    : [];

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/" />} />
      <div className="mb-[18px] flex flex-wrap items-center justify-between gap-2">
        <PageTitle
          className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50"
          actions={
            <button
              type="button"
              onClick={() => setSearching((on) => !on)}
              aria-label={searching ? "Close search" : "Search orders"}
              className="flex size-11 cursor-pointer items-center justify-center rounded-xl text-text-secondary active:bg-border-light dark:text-zinc-200 dark:active:bg-white/10"
            >
              {searching ? <X className="size-[22px]" aria-hidden="true" /> : <Search className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />}
            </button>
          }
        >
          Orders
        </PageTitle>
        {user && canOpen(user, "/orders/draft-orders") && (
          <CreateButton label="New order" href="/orders/draft-orders/new">
            <Link href="/orders/draft-orders/new">
              <Button variant="primary">Create order</Button>
            </Link>
          </CreateButton>
        )}
      </div>
      <OrdersTabs />

      <PhoneFilter active={sources.length > 0 || udoraShops.length > 0}>
      <div className="mb-3">
        <OrderSourceControls tillOn={tillOn}
          sources={sources}
          sort={sort}
          udoraShops={udoraShops}
          udoraShopOptions={udoraShopOptions}
          onChange={(next) => {
            const qs = withSourceParams(
              new URLSearchParams(searchParams.toString()),
              next.sources,
              next.sort,
              next.udoraShops,
            ).toString();
            router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
          }}
        />
      </div>
      </PhoneFilter>

      {error && !phone && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      {phone ? (
        <PhoneOrders
          orders={orders}
          error={error}
          onRetry={refresh}
          filters={filters}
          searching={searching}
          offerOf={offerOf}
          ridersOn={ridersOn}
          canWork={canWorkOrders(user)}
          on={{ advance: handleAdvance, reject: handleCancel, send: setSending, collect: handleCollectCash, busyId: decision.busyId }}
        />
      ) : (
      <ScrollFade className="flex snap-x snap-mandatory gap-4 pb-2 sm:snap-none">
        {orders === null && error ? (
          <LoadFailed what="orders" onRetry={refresh} />
        ) : orders === null
          ? Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="min-w-0 shrink-0 basis-[85%] snap-start sm:min-w-64 sm:flex-1 sm:basis-0">
                <CardSkeleton />
              </div>
            ))
          : columns.map((col) => (
              <div
                key={col.key}
                data-testid="kanban-column"
                className="min-w-0 shrink-0 basis-[85%] snap-start sm:min-w-64 sm:flex-1 sm:basis-0 rounded-2xl bg-[#EFF1F0] dark:bg-white/[0.03] dark:border dark:border-white/10 p-4"
              >
                <div className="flex items-center justify-between mb-3.5">
                  <h2 className="text-[13.5px] font-bold text-text-primary dark:text-zinc-50">{col.title}</h2>
                  <span className="text-[11.5px] max-md:text-xs font-bold bg-text-primary text-white dark:bg-white dark:text-black rounded-full px-2 py-0.5 min-w-5 text-center">
                    {col.orders.length}
                  </span>
                </div>
                <div className="flex flex-col gap-2.5">
                  {col.orders.length === 0 && !col.late?.length && (
                    <p className="text-[13px] text-text-faint text-center py-8">No orders</p>
                  )}
                  {[...col.orders, ...(col.late ?? [])].map((order, i) => {
                    // Accept and Reject on a waiting marketplace order tell the marketplace.
                    // Once accepted, none can be cancelled from the board.
                    const marketplace = isMarketplaceChannel(order.channel);
                    const nextAction = getNextAction(order.status);
                    // A Udora order in read-only mode is accepted in Udora, never here.
                    const acceptInUdora = order.status === "pending" && !!order.udoraShop?.managedInUdora;
                    const showAdvance = !!nextAction && !(marketplace && order.status === "pending" && !order.marketplace) && !acceptInUdora;
                    const isCod = order.paymentMethod === "cash_on_delivery";
                    return (
                      <Fragment key={order.id}>
                      {i === col.orders.length && (
                        <h3 className="mt-2 text-[12.5px] font-bold text-text-muted dark:text-zinc-400">Time to accept has passed ({col.late!.length})</h3>
                      )}
                      <div
                        onClick={() => setSelectedOrderId(order.id)}
                        className="cursor-pointer rounded-xl border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 p-3.5 hover:border-accent-mid hover:shadow-[0_6px_18px_rgba(15,23,22,.07)] transition-[border-color,box-shadow] duration-150"
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[13.5px] font-bold text-text-primary dark:text-zinc-50">#{order.shopOrderNumber}</span>
                          <StatusBadge status={order.status} />
                        </div>
                        <div className="mb-1 flex min-w-0 flex-wrap items-center gap-1">
                          <OrderSourceTag order={order} />
                          <DeliveryAssignmentTag assignment={order.deliveryAssignment} />
                          <RiderOfferTag offer={offerOf.get(order.id)} />
                          <GiftTag order={order} />
                          <OverLimitTag order={order} />
                        </div>
                        {order.addressUnverified && (
                          <div className="mb-1">
                            <AddressUnverifiedNotice compact />
                          </div>
                        )}
                        <div className="text-[13.5px] text-text-secondary dark:text-zinc-300">{order.customerName}</div>
                        <AdminOrderSource order={order} className="mt-0.5" />
                        <div className="text-sm font-bold text-text-primary dark:text-zinc-50"><Money amount={order.total} currency={order.currency} /></div>
                        {order.deliveryDate && (
                          <div className="text-xs text-text-muted mt-1">
                            {new Date(order.deliveryDate).toLocaleDateString()}
                            {order.deliveryTimeSlot ? ` · ${order.deliveryTimeSlot}` : ""}
                          </div>
                        )}
                        <div className="text-xs text-text-faint mt-1">
                          Ordered {relativeTime(order.createdAt)}
                        </div>
                        {order.status === "pending" && order.marketplace && (
                          <div className="mt-1 text-xs">
                            <AcceptDeadline short acceptBy={order.marketplace.acceptBy} />
                          </div>
                        )}
                        {order.orderitem.some((item) => item.note) && (
                          <div className="mt-1.5 space-y-0.5">
                            {order.orderitem
                              .filter((item) => item.note)
                              .map((item) => (
                                <p key={item.id} className="text-xs italic text-amber-600 dark:text-amber-400 truncate">
                                  Customer ({item.productName}): {item.note}
                                </p>
                              ))}
                          </div>
                        )}

                        {isCod && order.cashCollectedAt && (
                          <div className="mt-1.5">
                            <span className="text-[11px] max-md:text-xs font-medium text-green-700 dark:text-green-400">
                              {sliderCashLine(order.deliveryAssignment) ? (
                                <>
                                  Cash collected by Slider rider
                                  {sliderCashLine(order.deliveryAssignment)!.amount ? (
                                    <>
                                      {": "}
                                      <Money amount={sliderCashLine(order.deliveryAssignment)!.amount} currency="AED" />
                                    </>
                                  ) : null}
                                </>
                              ) : (
                                "Cash collected ✓"
                              )}
                            </span>
                          </div>
                        )}

                        {/* One row of actions on every card: the same 32px height, the
                            primary action fills what is left, secondary actions are
                            fixed 32px icon buttons, and no label ever wraps (each card
                            label is chosen to fit a 16rem column, see
                            getCardActionLabel). e2e/tests/order-card-buttons.spec.ts. */}
                        <div
                          className="mt-3 flex flex-nowrap items-stretch gap-1.5"
                          data-testid="card-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {showAdvance && (
                            <Button
                              size="sm"
                              variant="primary"
                              className={CARD_PRIMARY}
                              title={nextAction!.label}
                              loading={!!order.marketplace && decision.busyId === order.marketplace.id}
                              onClick={() => handleAdvance(order)}
                            >
                              {getCardActionLabel(order.status)}
                            </Button>
                          )}
                          {acceptInUdora && (
                            <span
                              data-testid="accept-in-udora"
                              className={`${CARD_PRIMARY} inline-flex items-center justify-center rounded-[10px] bg-neutral-chip-bg px-2 text-xs font-semibold text-text-secondary dark:bg-zinc-800 dark:text-zinc-300`}
                            >
                              Managed in Udora
                            </span>
                          )}
                          {marketplace && order.status === "pending" && !order.marketplace && (
                            <Link
                              href="/orders/marketplace"
                              className={`${CARD_PRIMARY} inline-flex items-center justify-center rounded-[10px] bg-accent px-2 text-xs font-semibold text-white hover:bg-accent-hover`}
                            >
                              Accept or reject
                            </Link>
                          )}
                          {isCod && !order.cashCollectedAt && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className={CARD_ICON}
                              aria-label="Mark cash collected"
                              title="Mark cash collected"
                              onClick={() => handleCollectCash(order)}
                            >
                              <Banknote className="size-4" aria-hidden="true" />
                            </Button>
                          )}
                          {ridersOn && canGoToRider(order) && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className={CARD_ICON}
                              aria-label="Send to a rider"
                              title="Send to a rider"
                              onClick={() => setSending(order)}
                            >
                              <Bike className="size-4" aria-hidden="true" />
                            </Button>
                          )}
                          {(!marketplace || order.marketplace) && (
                            <Button
                              size="sm"
                              variant="danger"
                              className={CARD_ICON}
                              aria-label={order.marketplace ? "Reject order" : "Cancel order"}
                              title={order.marketplace ? "Reject order" : "Cancel order"}
                              disabled={!!order.marketplace && decision.busyId === order.marketplace.id}
                              onClick={() => handleCancel(order)}
                            >
                              <X className="size-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            ))}
      </ScrollFade>
      )}

      <OrderDetailModal
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onChanged={refresh}
      />

      {sending && (
        <SendToRiderSheet
          orderId={sending.id}
          onClose={() => setSending(null)}
          onChanged={() => {
            void refreshOffers();
            void refresh();
          }}
          onSlider={() => setBooking(sending)}
        />
      )}
      {booking && <ManageDeliveryModal order={booking} onClose={() => setBooking(null)} onChanged={refresh} />}

      {decision.dialog}
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          onClose={() => setCancelling(null)}
          onCancelled={() => {
            setCancelling(null);
            refresh();
          }}
        />
      )}
    </PageShell>
  );
}
