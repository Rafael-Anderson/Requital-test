"use client";

import Link from "next/link";
import { Bike, Clock } from "lucide-react";
import AddressUnverifiedNotice from "@/components/AddressUnverifiedNotice";
import Money from "@/components/Money";
import { AcceptDeadline } from "@/components/channels/ChannelBadges";
import OrderSourceTag from "@/components/OrderSourceTag";
import DeliveryAssignmentTag from "@/components/orders/DeliveryAssignmentTag";
import ItemPhotos from "@/components/orders/ItemPhotos";
import { GiftTag } from "@/components/GiftBanner";
import { OverLimitTag } from "@/components/orders/MoveOrder";
import RiderOfferTag from "@/components/riders/RiderOfferTag";
import { CARD, SOFT, TITLE } from "@/components/phone/look";
import { isMarketplaceChannel } from "@/lib/channels";
import { dueLabel, itemCount, listOf, payWord, waited } from "@/lib/order-view";
import { canGoToRider, type LiveOffer } from "@/lib/riders";
import { getNextAction, type Order } from "@/lib/types";

const BTN = "flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[14px] px-3 text-base font-bold transition-[background-color,transform] active:scale-[0.985] disabled:opacity-60";
const GO = `${BTN} flex-1 bg-accent text-white active:bg-accent-hover`;
const SIDE = `${BTN} shrink-0 basis-[30%] bg-border-light text-text-secondary active:bg-border dark:bg-white/10 dark:text-zinc-200`;

export interface CardActions {
  advance: (order: Order) => void;
  reject: (order: Order) => void;
  send: (order: Order) => void;
  collect: (order: Order) => void;
  // The marketplace is being asked about this one (order.marketplace.id).
  busyId?: number | null;
}

// One order in the phone's list: what it is, how long it has waited, and its next step.
export default function PhoneOrderCard({ order, offer, ridersOn, canWork, on }: { order: Order; offer?: LiveOffer; ridersOn: boolean; canWork: boolean; on: CardActions }) {
  const list = listOf(order);
  const wait = waited(order.createdAt);
  const due = dueLabel(order);
  const pay = payWord(order);
  const notes = order.orderitem.filter((i) => i.note);
  const cashDue = order.paymentMethod === "cash_on_delivery" && !order.cashCollectedAt;

  const action = getNextAction(order.status);
  // Its marketplace row is missing: only the desk can say what is going on.
  const deskOnly = isMarketplaceChannel(order.channel) && order.status === "pending" && !order.marketplace;
  const asking = !!order.marketplace && on.busyId === order.marketplace.id;
  // The tag below already says whose rider comes for it.
  const courier = order.deliveryAssignment?.kind === "marketplace";
  const inUdora = order.status === "pending" && !!order.udoraShop?.managedInUdora;
  // Ready to leave, and this shop has riders nobody has sent it to yet.
  const sendable = ridersOn && order.status === "preparing" && canGoToRider(order) && !order.deliveryAssignment && (!offer || !!offer.attention);

  return (
    <li className={`${CARD} relative p-3.5`} data-testid="phone-order-card">
      <Link href={`/orders/${order.id}`} aria-label={`Open order ${order.shopOrderNumber}`} className="absolute inset-0 rounded-[18px] focus-visible:outline-2 focus-visible:outline-accent" />
      <div className="flex min-h-6 items-center gap-2">
        <span className={`shrink-0 text-[17px] font-extrabold tabular-nums ${TITLE}`}>#{order.shopOrderNumber}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          <OrderSourceTag order={order} always />
          <GiftTag order={order} />
          <OverLimitTag order={order} />
        </div>
        <span
          className={`ms-auto flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums ${
            list === "new" ? (wait.late ? "text-danger-text dark:text-red-400" : "text-warning-text dark:text-amber-300") : SOFT
          }`}
        >
          {list === "new" && order.marketplace?.acceptBy ? (
            <AcceptDeadline short acceptBy={order.marketplace.acceptBy} />
          ) : list === "new" ? (
            <>
              <Clock className="size-4" aria-hidden="true" />
              {wait.text}
            </>
          ) : list === "done" ? (
            "Delivered"
          ) : order.status === "cancelled" ? (
            "Cancelled"
          ) : null}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <ItemPhotos items={order.orderitem} />
        <div className="min-w-0 flex-1">
          <p className={`truncate text-base font-bold ${TITLE}`}>{order.customerName}</p>
          <p className={`truncate text-sm ${SOFT}`}>
            {itemCount(order)}
            {courier ? "" : `, ${order.orderType === "pickup" ? "pickup" : order.area || order.region?.nameEn || "delivery"}`}
          </p>
        </div>
        <div className="shrink-0 text-end">
          <p className={`text-[17px] font-extrabold tabular-nums ${TITLE}`}>
            <Money amount={order.total} currency={order.currency} />
          </p>
          <p className={`text-sm font-semibold ${pay.owed ? "text-warning-text dark:text-amber-300" : "text-accent-text dark:text-brand-mint"}`}>{pay.text}</p>
        </div>
      </div>
      {due && list !== "done" && <p className={`mt-2 text-sm font-semibold ${SOFT}`}>{order.orderType === "pickup" ? "Pickup" : "Delivery"}: {due}</p>}
      {(order.deliveryAssignment || offer) && (
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          <DeliveryAssignmentTag assignment={order.deliveryAssignment} />
          <RiderOfferTag offer={offer} />
        </div>
      )}
      {order.addressUnverified && (
        <div className="mt-2">
          <AddressUnverifiedNotice compact />
        </div>
      )}
      {notes.map((i) => (
        <p key={i.id} className="mt-1.5 truncate text-sm italic text-warning-text dark:text-amber-300">
          {i.productName}: {i.note}
        </p>
      ))}
      {canWork && (action || inUdora) && (
        <div className="relative mt-3 flex gap-2">
          {inUdora ? (
            <p className={`flex min-h-12 flex-1 items-center justify-center rounded-[14px] bg-border-light text-[15px] font-semibold dark:bg-white/10 ${SOFT}`}>Accept it in Udora</p>
          ) : deskOnly ? (
            <Link href="/orders/marketplace" className={GO}>
              Accept or reject
            </Link>
          ) : order.status === "pending" ? (
            <>
              <button type="button" disabled={asking} className={SIDE} onClick={() => on.reject(order)}>
                Reject
              </button>
              <button type="button" disabled={asking} className={GO} onClick={() => on.advance(order)}>
                {asking ? "Accepting" : "Accept"}
              </button>
            </>
          ) : sendable ? (
            <button type="button" className={GO} onClick={() => on.send(order)}>
              <Bike className="size-5" aria-hidden="true" />
              Send to a rider
            </button>
          ) : order.status === "out_for_delivery" && cashDue ? (
            <button type="button" className={GO} onClick={() => on.collect(order)}>
              Cash collected
            </button>
          ) : (
            <button type="button" className={GO} onClick={() => on.advance(order)}>
              {action!.label}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
