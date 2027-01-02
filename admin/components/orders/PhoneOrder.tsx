"use client";

import GiftBanner from "@/components/GiftBanner";
import { giftNote } from "@/lib/gift";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bike, CalendarClock, ClipboardList, CornerUpLeft, CreditCard, FileText, History, MapPin, MessageCircle, MoreVertical, Phone, Share2, StickyNote, Truck } from "lucide-react";
import { collectCash, generatePaymentLink, getOrder, getShopBasics, riderOrderAction, updateOrderDeliveryFee, updateOrderStatus } from "@/lib/api";
import { getNextAction, type Order } from "@/lib/types";
import { useAuth } from "@/lib/auth-context";
import { canChangeOrders, canWorkOrders } from "@/lib/access";
import { AcceptDeadline } from "@/components/channels/ChannelBadges";
import { decisionOf, useMarketplaceDecision } from "@/components/channels/useMarketplaceDecision";
import { isMarketplaceChannel } from "@/lib/channels";
import { marketplaceCourierLabel } from "@/lib/delivery-assignment";
import { dueLabel, placedLabel } from "@/lib/order-view";
import { orderSummary } from "@/lib/order-summary";
import { orderSourceEntry, udoraShopTag } from "@/lib/order-sources";
import { ATTENTION_TEXT, canGoToRider, initials } from "@/lib/riders";
import { useRiderState, useRidersOn } from "@/lib/useRiders";
import { orderItemName } from "@/lib/variant-label";
import { waLink } from "@/lib/validators";
import AddressUnverifiedNotice from "@/components/AddressUnverifiedNotice";
import DropoffPinPicker from "@/components/DropoffPinPicker";
import EditOrderItemsModal from "@/components/EditOrderItemsModal";
import ManageDeliveryModal from "@/components/ManageDeliveryModal";
import Money from "@/components/Money";
import OrderInvoiceTab from "@/components/OrderInvoiceTab";
import PaperLabel from "@/components/money/PaperLabel";
import OrderNotesSection from "@/components/OrderNotesSection";
import OrderMoneyBack from "@/components/OrderMoneyBack";
import OrderReturnsSection from "@/components/OrderReturnsSection";
import OrderSourceCard from "@/components/OrderSourceCard";
import OrderStatusTimeline from "@/components/OrderStatusTimeline";
import DeliverooOrderPanel from "@/components/deliveroo/DeliverooOrderPanel";
import NoonOrderPanel from "@/components/noon/NoonOrderPanel";
import CancelOrderDialog from "@/components/orders/CancelOrderDialog";
import DeliveryPhotoCard, { DELIVERY_PHOTO_ROLES } from "@/components/orders/DeliveryPhotoCard";
import ExternalDeliveryCard from "@/components/orders/ExternalDeliveryCard";
import MoveOrderDialog, { canMove, OverLimitNote } from "@/components/orders/MoveOrder";
import OrderSteps from "@/components/orders/OrderSteps";
import ActionBar from "@/components/phone/ActionBar";
import Fold from "@/components/phone/Fold";
import HeaderActions from "@/components/phone/HeaderActions";
import PhotoTile from "@/components/phone/PhotoTile";
import { CARD, MAIN, PLAIN, SOFT, TILE, TITLE } from "@/components/phone/look";
import RiderWhere from "@/components/riders/RiderWhere";
import OfferProgress from "@/components/riders/OfferProgress";
import SendToRiderSheet from "@/components/riders/SendToRiderSheet";
import ShopifyOrderPanel from "@/components/shopify/ShopifyOrderPanel";
import UdoraOrderPanel from "@/components/udora/UdoraOrderPanel";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import DropdownMenu from "@/components/ui/DropdownMenu";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import Skeleton from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import TruncatedRef from "@/components/ui/TruncatedRef";

const ROUND = `${TILE} size-11 rounded-[14px] transition-colors active:bg-accent-mid`;
const LINE = "border-t border-border-light dark:border-white/10";
const MENU = "flex w-full items-center gap-3 px-3 text-start font-semibold";
// Matches backend EDITABLE_ORDER_STATUSES.
const EDITABLE = ["pending", "confirmed"];

type Dialog = "cancel" | "items" | "send" | "slider" | "pin" | "fee" | "link" | "move" | null;

// One order, full screen: where it stands, who it is for, what is in it, and the next
// step fixed under the thumb. Everything the desktop pop-up can do is here as well.
export default function PhoneOrder({ orderId }: { orderId: number }) {
  const { user } = useAuth();
  const toast = useToast();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taxText, setTaxText] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState(0);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const ridersOn = useRidersOn();
  const rider = useRiderState(orderId, !!order && ridersOn && canGoToRider(order));

  const refresh = useCallback(
    () =>
      getOrder(orderId)
        .then((loaded) => {
          setOrder(loaded);
          setError(null);
          setChanges((n) => n + 1);
        })
        .catch((err) => setError(err instanceof Error ? err.message : "Failed to load order")),
    [orderId],
  );
  useEffect(() => {
    void refresh();
    getShopBasics()
      .then((s) => setTaxText(s.taxDisplayText))
      .catch(() => {});
  }, [refresh]);

  const decision = useMarketplaceDecision(refresh);

  async function run(work: () => Promise<unknown>, done: string, failed: string) {
    setBusy(true);
    try {
      await work();
      toast(done);
      void rider.refresh();
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : failed, "error");
    } finally {
      setBusy(false);
    }
  }

  if (!order) {
    return (
      <PageShell>
        <BackButton href="/orders" />
        <PageTitle>Order</PageTitle>
        {error ? (
          <div className={CARD}>
            <LoadFailed what="the order" onRetry={() => void refresh()} />
          </div>
        ) : (
          <div role="status" aria-label="Loading the order" className="space-y-3">
            <Skeleton className="h-[84px] w-full rounded-[18px]" />
            <Skeleton className="h-[140px] w-full rounded-[18px]" />
            <Skeleton className="h-[220px] w-full rounded-[18px]" />
          </div>
        )}
      </PageShell>
    );
  }

  const works = canWorkOrders(user);
  const marketplace = isMarketplaceChannel(order.channel);
  const marketplaceNew = marketplace && order.status === "pending";
  const waiting = decisionOf(order);
  const courier = order.deliveryAssignment?.kind === "marketplace" ? marketplaceCourierLabel(order.deliveryAssignment.provider) : null;
  const inUdora = order.status === "pending" && !!order.udoraShop?.managedInUdora;
  const open = order.status !== "delivered" && order.status !== "cancelled";
  // An imported order's amounts are what the other platform charged.
  const frozen = order.channel === "shopify" || order.channel === "udora";
  const action = getNextAction(order.status);
  const canCancel = works && open && !marketplace && !(user?.role === "cashier" && order.paymentStatus !== "unpaid");
  const canEditItems = canChangeOrders(user) && EDITABLE.includes(order.status) && !frozen;
  const canEditFee = works && open && !frozen;
  const canLink = works && order.paymentStatus !== "paid" && order.status !== "cancelled";
  const cod = order.paymentMethod === "cash_on_delivery";
  const cashDue = cod && !order.cashCollectedAt;
  const { subtotal, discount, deliveryFee, belowItems } = orderSummary(order);
  const credit = Number(order.storeCreditAmount ?? 0);
  const gift = Number(order.giftCardAmount ?? 0);
  const left = Math.max(0, Number(order.total) - credit - gift);
  const txn = order.paymenttransaction?.[0];

  const offer = rider.state?.offer;
  const assigned = rider.state?.assigned;
  const offering = !!offer && ["open", "waiting"].includes(offer.status);
  const sendable = ridersOn && works && order.status === "preparing" && canGoToRider(order) && !order.deliveryAssignment && !assigned && !offering;
  const startFirst = ridersOn && works && order.status === "confirmed" && order.orderType === "delivery";

  const source = orderSourceEntry(order.source);
  const from = order.udoraShop ? udoraShopTag(order.udoraShop.name) : (source?.label ?? "Order");
  const menu = [
    works && canMove(order) && { label: "Change date or time", icon: CalendarClock, run: () => setDialog("move") },
    canEditItems && { label: "Edit items", icon: ClipboardList, run: () => setDialog("items") },
    canEditFee && deliveryFee !== null && { label: "Change delivery fee", icon: Truck, run: () => setDialog("fee") },
    sendable && action && { label: action.label, icon: Truck, run: () => advance() },
    works && (offering || assigned) && { label: "Change or cancel the rider", icon: Bike, run: () => setDialog("send") },
    canLink && { label: "Get a payment link", icon: CreditCard, run: () => makeLink() },
    canCancel && { label: "Cancel order", icon: StickyNote, run: () => setDialog("cancel"), danger: true },
  ].filter((m) => !!m);

  const advance = () => action && run(() => updateOrderStatus(order.id, action.next), `Order #${order.shopOrderNumber} moved to ${action.next.replace(/_/g, " ")}`, "Failed to update status");
  async function makeLink() {
    try {
      setLink(await generatePaymentLink(order!.id));
      setDialog("link");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to generate payment link", "error");
    }
  }

  const main = !works ? null : inUdora ? (
    <p className={`w-full py-2 text-center text-[15px] font-semibold ${SOFT}`}>Accept it in your Udora account</p>
  ) : waiting ? (
    <>
      <button type="button" disabled={decision.busyId !== null} onClick={() => decision.reject(waiting)} className={`${PLAIN} !basis-[32%] !flex-none`}>
        Reject
      </button>
      <button type="button" disabled={decision.busyId !== null} onClick={() => void decision.accept(waiting)} className={MAIN}>
        {decision.busyId !== null ? "Accepting" : "Accept"}
      </button>
    </>
  ) : marketplaceNew ? (
    <Link href="/orders/marketplace" className={MAIN}>
      Accept or reject
    </Link>
  ) : order.status === "pending" ? (
    <>
      {canCancel && (
        <button type="button" onClick={() => setDialog("cancel")} className={`${PLAIN} !basis-[32%] !flex-none`}>
          Reject
        </button>
      )}
      <button type="button" disabled={busy} onClick={advance} className={MAIN}>
        Accept
      </button>
    </>
  ) : sendable ? (
    <>
      {!rider.state?.readyAt && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => riderOrderAction(order.id, "ready"), "Marked ready", "Could not mark it ready")}
          className={`${PLAIN} !basis-[34%] !flex-none`}
        >
          Mark ready
        </button>
      )}
      <button type="button" onClick={() => setDialog("send")} className={MAIN}>
        <Bike className="size-6" aria-hidden="true" />
        Send to a rider
      </button>
    </>
  ) : order.status === "out_for_delivery" && cashDue ? (
    <button type="button" disabled={busy} onClick={() => run(() => collectCash(order.id), "Cash collected", "Failed to mark cash collected")} className={MAIN}>
      Mark cash collected
    </button>
  ) : action ? (
    <button type="button" disabled={busy} onClick={advance} className={MAIN}>
      {action.label}
    </button>
  ) : null;

  return (
    <PageShell>
      <BackButton href="/orders" />
      <PageTitle subtitle={`${from}, ${placedLabel(order.createdAt)}`}>Order #{order.shopOrderNumber}</PageTitle>
      {menu.length > 0 && (
        <HeaderActions>
          <DropdownMenu
            title={`Order #${order.shopOrderNumber}`}
            trigger={({ toggle, open: on }) => (
              <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={on} aria-label="More actions" className="flex size-11 cursor-pointer items-center justify-center rounded-full text-text-secondary active:bg-border-light dark:text-zinc-200 dark:active:bg-white/10">
                <MoreVertical className="size-6" aria-hidden="true" />
              </button>
            )}
          >
            {(close) =>
              menu.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    close();
                    m.run();
                  }}
                  className={`${MENU} ${"danger" in m ? "text-danger-text dark:text-red-400" : TITLE}`}
                >
                  <m.icon aria-hidden="true" />
                  {m.label}
                </button>
              ))
            }
          </DropdownMenu>
        </HeaderActions>
      )}

      <div className="space-y-3">
        <OrderSteps order={{ ...order, readyAt: rider.state?.readyAt ?? order.readyAt }} withReady={ridersOn && order.orderType === "delivery"} />

        <OrderMoneyBack order={order} canManage={canChangeOrders(user)} onChanged={() => void refresh()} />

        <OverLimitNote order={order} onMove={works && canMove(order) ? () => setDialog("move") : undefined} />

        {order.marketplace && (
          <section className={`${CARD} px-4 py-3.5`}>
            <AcceptDeadline acceptBy={order.marketplace.acceptBy} />
            {decision.error && (
              <p role="alert" className="mt-2 text-[15px] font-semibold text-danger-text dark:text-red-400">
                {decision.error}
              </p>
            )}
          </section>
        )}

        {startFirst && <p className="rounded-xl bg-accent-tint px-4 py-3 text-[15px] font-semibold text-accent-text dark:bg-accent/20 dark:text-brand-mint">Start preparing to send it to a rider.</p>}

        {(assigned || offering || offer?.attention) && (
          <section className={`${CARD} p-4`} data-testid="phone-rider">
            {offer?.attention && (
              <p role="alert" className="mb-2 text-[15px] font-bold text-warning-text dark:text-amber-300">
                {ATTENTION_TEXT[offer.attention]}. Send it again or choose somebody.
              </p>
            )}
            {assigned ? (
              <>
              <p className={`flex items-center gap-3 text-base font-bold ${TITLE}`}>
                <span className={`${TILE} size-11 rounded-[14px]`}>
                  <Bike className="size-[22px]" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate">{assigned.name}</span>
                  <span className={`block text-sm font-normal ${SOFT}`}>{assigned.pickedUp ? "On the way" : "Not picked up yet"}</span>
                </span>
              </p>
              {assigned.pickedUp && <RiderWhere name={assigned.name} place={assigned.place ?? null} />}
              </>
            ) : offer && offer.riders.length > 0 && offer.status !== "cancelled" ? (
              <OfferProgress offer={offer} />
            ) : offering ? (
              <p className={`text-[15px] ${SOFT}`}>Sends by itself {offer!.sendAt ? new Date(offer!.sendAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "soon"}</p>
            ) : null}
          </section>
        )}

        <GiftBanner note={giftNote(order)} />
        <section className={CARD}>
          <Person name={order.customerName} phone={order.customerPhone} hint={(order.customerOrderCount ?? 1) > 1 ? `${order.customerOrderCount! - 1} ${order.customerOrderCount === 2 ? "order" : "orders"} before this` : "First order"} />
          {order.receiverName && order.receiverPhone && (
            <div className={LINE} data-testid="order-receiver">
              <Person name={order.receiverName} phone={order.receiverPhone} hint="Receives the order" />
            </div>
          )}
          <div className={`flex gap-3 px-4 py-3.5 ${LINE}`}>
            <MapPin className="mt-0.5 size-5 shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.8} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              {order.orderType === "pickup" ? (
                <p className={`text-base font-semibold ${TITLE}`}>{courier ?? "Pickup from the shop"}</p>
              ) : (
                <p className={`break-words text-base font-semibold leading-snug ${TITLE}`}><bdi>{order.customerAddress || "No address"}</bdi></p>
              )}
              <p className={`mt-0.5 text-[15px] ${SOFT}`}>{[order.orderType !== "pickup" && [order.area, order.region?.nameEn].filter(Boolean).join(", "), dueLabel(order) || "No delivery date set"].filter(Boolean).join(". ")}</p>
              {order.deliveryNotes && <p className={`mt-1.5 break-words text-[15px] ${TITLE}`}><bdi>{order.deliveryNotes}</bdi></p>}
              {order.addressUnverified && <AddressUnverifiedNotice onConfirm={works ? () => setDialog("pin") : undefined} />}
            </div>
          </div>
        </section>

        <section className={`${CARD} px-4 pb-4 pt-1`}>
          <ul>
            {order.orderitem.map((item, i) => (
              <li key={item.id} className={`flex items-center gap-3 py-3 ${i ? LINE : ""}`}>
                <PhotoTile src={item.product?.thumbnail} />
                {/* A long name beside a long amount leaves neither room: the amount then drops below. */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
                  <div className="min-w-0 flex-[1_1_9.5rem]">
                    <p className={`break-words text-base font-bold leading-snug ${TITLE}`}>{orderItemName(item)}</p>
                    <p className={`text-sm tabular-nums ${SOFT}`}>
                      {item.quantity} × <Money amount={item.priceAtPurchase} currency={order.currency} />
                    </p>
                    {item.note && <p className="mt-0.5 break-words text-sm italic text-warning-text dark:text-amber-300">{item.note}</p>}
                  </div>
                  <p className={`shrink-0 text-base font-bold tabular-nums ${TITLE}`}>
                    <Money amount={Number(item.priceAtPurchase) * item.quantity} currency={order.currency} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {order.cartNote && <p className={`mb-3 whitespace-pre-wrap break-words rounded-xl bg-page px-3.5 py-3 text-[15px] dark:bg-white/5 ${TITLE}`}>Customer note: {order.cartNote}</p>}
          {order.receiverMessage && <p className={`mb-3 whitespace-pre-wrap break-words rounded-xl bg-page px-3.5 py-3 text-[15px] dark:bg-white/5 ${TITLE}`}>Card: <bdi>{order.receiverMessage}</bdi></p>}
          <dl className={`space-y-2 pt-3 text-[15px] ${LINE}`}>
            {(discount > 0 || order.orderitem.length > 1) && <Row name="Items" value={<Money amount={subtotal} currency={order.currency} />} />}
            {discount > 0 && <Row name="Discount" value={<>-<Money amount={discount} currency={order.currency} /></>} />}
            {deliveryFee !== null && <Row name="Delivery" value={<Money amount={deliveryFee} currency={order.currency} />} />}
            {belowItems > 0 && <Row name="Difference from the items" value={<>-<Money amount={belowItems} currency={order.currency} /></>} />}
            {credit > 0 && <Row name="Store credit" value={<>-<Money amount={order.storeCreditAmount!} currency={order.currency} /></>} />}
            {gift > 0 && <Row name="Gift card" value={<>-<Money amount={order.giftCardAmount!} currency={order.currency} /></>} />}
            <div className={`flex items-baseline justify-between gap-3 pt-3 ${LINE}`}>
              <dt className={`text-[17px] font-extrabold ${TITLE}`}>{cashDue && open ? "Cash to collect" : order.paymentStatus === "paid" || order.cashCollectedAt ? "Paid" : order.paymentStatus === "refunded" ? "Refunded" : "Total, not paid"}</dt>
              <dd className={`min-w-0 text-end text-[21px] font-extrabold tabular-nums ${TITLE}`}>
                <Money amount={left} currency={order.currency} />
              </dd>
            </div>
          </dl>
          {taxText && <p className={`mt-1 text-end text-sm ${SOFT}`}>{taxText}</p>}
          {belowItems > 0 && marketplace && (
            <p role="alert" className="mt-2 text-sm font-semibold text-warning-text dark:text-amber-300">
              The marketplace sent a total that is lower than the items on this order. Its total was kept. Check the order in the marketplace before you prepare it.
            </p>
          )}
        </section>

        {order.channel === "shopify" && <ShopifyOrderPanel orderId={order.id} canRetry={works} />}
        {order.channel === "udora" && <UdoraOrderPanel orderId={order.id} canManage={works} postcard={order.receiverMessage} recipientName={order.receiverName ?? null} />}
        {order.channel === "noon" && <NoonOrderPanel orderId={order.id} canManage={works} />}
        {order.channel === "deliveroo" && <DeliverooOrderPanel orderId={order.id} canManage={works} onItemsChanged={() => void refresh()} />}
        {user && DELIVERY_PHOTO_ROLES.includes(user.role) && order.orderType !== "pickup" && <DeliveryPhotoCard orderId={order.id} page />}

        <PaperLabel source="order" sourceId={order.id} />
        <OrderNotesSection orderId={order.id} notes={order.ordernote ?? []} onAdded={() => void refresh()} />

        <Fold title="Payment" icon={CreditCard} hint={order.paymentStatus === "unpaid" ? "Not paid" : order.paymentStatus === "paid" ? "Paid" : "Refunded"}>
          <dl className="space-y-2.5 text-[15px]">
            <Row name="How" value={<span className="first-letter:uppercase">{order.paymentMethod?.replace(/_/g, " ") ?? "Not chosen"}</span>} />
            {txn && <Row name="Through" value={<span className="capitalize">{txn.gateway}</span>} />}
            {order.manualPaymentReference && <Row name="Reference" value={order.manualPaymentReference} />}
            {cod && <Row name="Cash" value={order.cashCollectedAt ? `Collected ${placedLabel(order.cashCollectedAt)}${order.cashCollectedByName ? ` by ${order.cashCollectedByName}` : ""}` : "Not collected yet"} />}
          </dl>
          {works && cashDue && order.status !== "out_for_delivery" && order.status !== "cancelled" && (
            <Button className="mt-4 w-full" disabled={busy} onClick={() => run(() => collectCash(order.id), "Cash collected", "Failed to mark cash collected")}>
              Mark cash collected
            </Button>
          )}
        </Fold>
        <Fold title="Invoice" icon={FileText}>
          <OrderInvoiceTab orderId={order.id} canManage={canChangeOrders(user)} giftSecrets={Boolean(order.giftHidePrices || order.giftHideSender)} />
        </Fold>
        {order.orderType !== "pickup" && (
          <Fold title="Outside courier" icon={Truck} open={!!order.externaldelivery} hint={order.externaldelivery?.carrier}>
            <ExternalDeliveryCard order={order} onChanged={() => void refresh()} />
          </Fold>
        )}
        <Fold title="Returns and refunds" icon={CornerUpLeft}>
          <OrderReturnsSection order={order} canManage={canChangeOrders(user)} onChanged={() => void refresh()} />
        </Fold>
        <Fold title="History" icon={History}>
          <OrderStatusTimeline orderId={order.id} refreshKey={changes} />
        </Fold>
        <Fold title="Where it came from" icon={Share2} hint={source?.label}>
          <div className="space-y-3">
            {order.createdByName && <p className="text-[15px]">Entered by {order.createdByName}</p>}
            {order.attribution !== undefined && <OrderSourceCard attribution={order.attribution} />}
            {order.trackingToken && (
              <div className="flex items-center justify-between gap-3 text-[15px]">
                <span className={`shrink-0 ${SOFT}`}>Tracking ref</span>
                <TruncatedRef value={order.trackingToken} copyLabel="Tracking ref" />
              </div>
            )}
          </div>
        </Fold>
        {order.surveyresponse?.respondedAt && (
          <section className={`${CARD} p-4`}>
            <h2 className={`text-base font-bold ${TITLE}`}>The customer gave it {order.surveyresponse.rating} out of 5</h2>
            {order.surveyresponse.comment && <p className={`mt-1 whitespace-pre-wrap break-words text-[15px] ${SOFT}`}>{order.surveyresponse.comment}</p>}
          </section>
        )}
      </div>

      {main && <ActionBar>{main}</ActionBar>}

      {decision.dialog}
      {dialog === "cancel" && (
        <CancelOrderDialog
          order={order}
          onClose={() => setDialog(null)}
          onCancelled={() => {
            setDialog(null);
            void refresh();
          }}
        />
      )}
      {dialog === "move" && <MoveOrderDialog order={order} onClose={() => setDialog(null)} onMoved={() => void refresh()} />}
      {dialog === "items" && <EditOrderItemsModal order={order} onClose={() => setDialog(null)} onSaved={() => void refresh()} />}
      {dialog === "send" && (
        <SendToRiderSheet
          orderId={order.id}
          onClose={() => setDialog(null)}
          onChanged={() => {
            void rider.refresh();
            void refresh();
          }}
          onSlider={assigned ? undefined : () => setDialog("slider")}
        />
      )}
      {dialog === "slider" && <ManageDeliveryModal order={order} onClose={() => setDialog(null)} onChanged={() => void refresh()} />}
      {dialog === "pin" && (
        <Modal title="Set the delivery point" onClose={() => setDialog(null)} size="lg">
          <DropoffPinPicker
            orderId={order.id}
            heading="Confirm the delivery address on the map"
            initialQuery={[order.customerAddress, order.area, order.region?.nameEn].filter(Boolean).join(", ")}
            onSaved={() => {
              setDialog(null);
              toast("Location saved");
              void refresh();
            }}
          />
        </Modal>
      )}
      {dialog === "fee" && (
        <FeeDialog
          fee={deliveryFee ?? 0}
          onClose={() => setDialog(null)}
          onSave={(value) => run(() => updateOrderDeliveryFee(order.id, value), "Delivery fee updated", "Failed to update delivery fee")}
        />
      )}
      {dialog === "link" && link && (
        <Modal
          title="Payment link"
          size="sm"
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => navigator.clipboard.writeText(link.url).then(() => toast("Link copied"), () => toast("Could not copy the link", "error"))}>Copy</Button>
              <a href={`${waLink(order.customerPhone)}?text=${encodeURIComponent(link.url)}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[50px] flex-1 items-center justify-center rounded-[14px] bg-accent px-4 text-base font-semibold text-white">
                Send on WhatsApp
              </a>
            </>
          }
        >
          <p className={`break-all text-[15px] ${TITLE}`}>{link.url}</p>
          <p className={`mt-2 text-sm ${SOFT}`}>Works until {new Date(link.expiresAt).toLocaleString()}.</p>
        </Modal>
      )}
    </PageShell>
  );
}

function Row({ name, value }: { name: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={`shrink-0 ${SOFT}`}>{name}</dt>
      <dd className={`min-w-0 break-words text-end tabular-nums ${TITLE}`}>{value}</dd>
    </div>
  );
}

function Person({ name, phone, hint }: { name: string; phone: string; hint: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-text-primary text-[15px] font-bold text-white dark:bg-white/15" aria-hidden="true">
        {initials(name)}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`break-words text-base font-bold leading-snug ${TITLE}`}>{name}</p>
        <p className={`truncate text-sm ${SOFT}`}>{hint}</p>
      </div>
      {phone && (
        <>
          <a href={`tel:${phone}`} aria-label={`Call ${name}`} className={ROUND}>
            <Phone className="size-5" strokeWidth={1.8} aria-hidden="true" />
          </a>
          <a href={waLink(phone)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${name}`} className={ROUND}>
            <MessageCircle className="size-5" strokeWidth={1.8} aria-hidden="true" />
          </a>
        </>
      )}
    </div>
  );
}

function FeeDialog({ fee, onClose, onSave }: { fee: number; onClose: () => void; onSave: (value: number) => Promise<void> }) {
  const [value, setValue] = useState(String(fee));
  const amount = Number(value);
  const ok = value.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  return (
    <Modal
      title="Delivery fee"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="order-fee" disabled={!ok}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="order-fee"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) void onSave(amount).then(onClose);
        }}
      >
        <Input label="Fee for this order" type="number" inputMode="decimal" min="0" step="any" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
      </form>
    </Modal>
  );
}
