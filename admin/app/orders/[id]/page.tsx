"use client";

import GiftBanner from "@/components/GiftBanner";
import { giftNote } from "@/lib/gift";
import AdminOrderSource from "@/components/AdminOrderSource";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  collectCash,
  generatePaymentLink,
  getOrder,
  updateOrderStatus,
} from "@/lib/api";
import { getValidNextStatuses, type Order, type OrderStatus } from "@/lib/types";
import { waLink } from "@/lib/validators";
import { useAuth } from "@/lib/auth-context";
import { canChangeOrders, canWorkOrders } from "@/lib/access";
import StatusBadge from "@/components/StatusBadge";
import Button from "@/components/ui/Button";
import BackButton from "@/components/ui/BackButton";
import Card from "@/components/ui/Card";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Skeleton from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import PaperLabel from "@/components/money/PaperLabel";
import OrderNotesSection from "@/components/OrderNotesSection";
import TruncatedRef from "@/components/ui/TruncatedRef";
import OrderMoneyBack from "@/components/OrderMoneyBack";
import OrderReturnsSection from "@/components/OrderReturnsSection";
import EditOrderItemsModal from "@/components/EditOrderItemsModal";
import MoveOrderDialog, { canMove, OverLimitNote } from "@/components/orders/MoveOrder";
import DeliveryPhotoCard, { DELIVERY_PHOTO_ROLES } from "@/components/orders/DeliveryPhotoCard";
import RiderPanel from "@/components/riders/RiderPanel";
import SliderDeliveryPanel from "@/components/SliderDeliveryPanel";
import Money from "@/components/Money";
import CancelOrderDialog from "@/components/orders/CancelOrderDialog";
import ShopifyOrderPanel from "@/components/shopify/ShopifyOrderPanel";
import UdoraOrderPanel from "@/components/udora/UdoraOrderPanel";
import NoonOrderPanel from "@/components/noon/NoonOrderPanel";
import DeliverooOrderPanel from "@/components/deliveroo/DeliverooOrderPanel";
import DeliveryAssignmentTag from "@/components/orders/DeliveryAssignmentTag";
import { orderItemName } from "@/lib/variant-label";
import { AcceptDeadline } from "@/components/channels/ChannelBadges";
import { decisionOf, useMarketplaceDecision } from "@/components/channels/useMarketplaceDecision";
import { isMarketplaceChannel } from "@/lib/channels";
import { marketplaceCourierLabel } from "@/lib/delivery-assignment";
import PhoneOrder from "@/components/orders/PhoneOrder";
import { usePhone } from "@/lib/usePhone";
import PageTitle from "@/components/ui/PageTitle";

// Matches backend EDITABLE_ORDER_STATUSES — items can only be changed before
// staff start physically preparing the order.
const EDITABLE_ITEM_STATUSES = ["pending", "confirmed"];

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const orderId = Number(params.id);
  return usePhone() ? <PhoneOrder key={orderId} orderId={orderId} /> : <DesktopOrder orderId={orderId} />;
}

function DesktopOrder({ orderId }: { orderId: number }) {
  const toast = useToast();
  const { user } = useAuth();

  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkResult, setLinkResult] = useState<{ url: string; expiresAt: string } | null>(
    null,
  );
  const [moving, setMoving] = useState(false);
  const [editingItems, setEditingItems] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [collectingCash, setCollectingCash] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setOrder(await getOrder(orderId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load order");
    }
  }, [orderId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const decision = useMarketplaceDecision(refresh);

  async function handleStatusChange(status: OrderStatus) {
    try {
      await updateOrderStatus(orderId, status);
      toast(`Order moved to ${status.replace(/_/g, " ")}`);
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update status", "error");
    }
  }

  function handleCancel() {
    setConfirmingCancel(true);
  }

  async function handleCollectCash() {
    setCollectingCash(true);
    try {
      await collectCash(orderId);
      toast("Cash collected");
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to mark cash collected", "error");
    } finally {
      setCollectingCash(false);
    }
  }

  async function handleGenerateLink() {
    try {
      const result = await generatePaymentLink(orderId);
      setLinkResult(result);
      toast("Payment link generated");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to generate payment link", "error");
    }
  }

  if (error) {
    return order ? (
      <InlineErrorMessage>{error}</InlineErrorMessage>
    ) : (
      <LoadFailed
        what="the order"
        onRetry={() => {
          setError(null);
          void refresh();
        }}
      />
    );
  }
  if (!order) {
    return (
      <div className="max-w-3xl space-y-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  // The marketplace has to be told, so its waiting orders are answered on their own route
  // and none is cancelled here.
  const waiting = decisionOf(order);
  const marketplace = isMarketplaceChannel(order.channel);
  const open = order.status !== "delivered" && order.status !== "cancelled";
  const canCancel = open && !marketplace;
  const isCod = order.paymentMethod === "cash_on_delivery";
  const cashUncollected = isCod && !order.cashCollectedAt;
  const availableStatuses = getValidNextStatuses(order.status).filter(
    (s) => !(s === "delivered" && cashUncollected) && !(s === "cancelled" && marketplace),
  );

  return (
    <PageShell variant="form">
      <BackButton href="/orders" />

      <div className="mb-6">
        <div className="flex items-center justify-between">
          <PageTitle className="text-2xl font-semibold">Order #{order.shopOrderNumber}</PageTitle>
          <AdminOrderSource order={order} />
          <div className="flex flex-wrap items-center gap-2">
            <DeliveryAssignmentTag assignment={order.deliveryAssignment} />
            <StatusBadge status={order.status} />
            <StatusBadge status={order.paymentStatus} />
          </div>
        </div>
        {order.trackingToken && (
          <div className="flex items-center gap-1.5 mt-1 text-xs text-text-muted">
            <span>Tracking ref: </span>
            <TruncatedRef value={order.trackingToken} copyLabel="Tracking ref" />
          </div>
        )}
      </div>

      <OrderMoneyBack order={order} canManage={canChangeOrders(user)} onChanged={() => void refresh()} className="mb-4" />

      {waiting && canWorkOrders(user) && (
        <Card className="mb-4 space-y-3">
          <AcceptDeadline acceptBy={order.marketplace!.acceptBy} />
          {decision.error && <InlineErrorMessage>{decision.error}</InlineErrorMessage>}
          <div className="flex gap-2">
            <Button variant="primary" loading={decision.busyId !== null} onClick={() => void decision.accept(waiting)}>
              Accept order
            </Button>
            <Button variant="danger" disabled={decision.busyId !== null} onClick={() => decision.reject(waiting)}>
              Reject order
            </Button>
          </div>
          {decision.dialog}
        </Card>
      )}

      {order.channel === "noon" && (
        <div className="mb-4">
          <NoonOrderPanel orderId={order.id} canManage={canWorkOrders(user)} />
        </div>
      )}
      {order.channel === "deliveroo" && (
        <div className="mb-4">
          <DeliverooOrderPanel orderId={order.id} canManage={canWorkOrders(user)} />
        </div>
      )}

      <Card className="mb-4">
        <h2 className="font-medium mb-2">Customer</h2>
        <p>{order.customerName}</p>
        <p className="text-sm text-text-muted">
          <a
            href={waLink(order.customerPhone)}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-accent-text dark:hover:text-accent hover:underline"
          >
            {order.customerPhone}
          </a>
        </p>
        {order.customerEmail && (
          <p className="text-sm text-text-muted">{order.customerEmail}</p>
        )}
        <GiftBanner note={giftNote(order)} className="mt-3" />
        {order.receiverName && order.receiverPhone && (
          <div className="mt-3" data-testid="order-receiver">
            <h3 className="text-sm font-medium">Receiver</h3>
            <p>{order.receiverName}</p>
            <p className="text-sm text-text-muted">
              <a
                href={waLink(order.receiverPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-accent-text dark:hover:text-accent hover:underline"
              >
                {order.receiverPhone}
              </a>
            </p>
          </div>
        )}
        <p className="text-sm mt-2"><bdi>{order.customerAddress}</bdi></p>
        <p className="text-sm text-text-muted">
          {order.area ? `${order.area}, ` : ""}
          {order.region?.nameEn}
        </p>
      </Card>

      {order.channel === "shopify" && (
        <div className="mb-4">
          <ShopifyOrderPanel orderId={order.id} canRetry={canWorkOrders(user)} />
        </div>
      )}
      {order.channel === "udora" && (
        <div className="mb-4">
          <UdoraOrderPanel
            orderId={order.id}
            canManage={canWorkOrders(user)}
            postcard={order.receiverMessage}
            recipientName={order.receiverName ?? null}
          />
        </div>
      )}

      <Card className="mb-4">
        <h2 className="font-medium mb-2">Delivery</h2>
        {order.deliveryAssignment?.kind === "marketplace" && <p className="text-sm font-medium">{marketplaceCourierLabel(order.deliveryAssignment.provider)}</p>}
        <p className="text-sm">
          {order.deliveryDate
            ? new Date(order.deliveryDate).toLocaleDateString()
            : "No delivery date set"}
          {order.deliveryTimeSlot ? ` · ${order.deliveryTimeSlot}` : ""}
        </p>
        {canWorkOrders(user) && canMove(order) && (
          <Button size="sm" className="mt-3" onClick={() => setMoving(true)}>
            Change date or time
          </Button>
        )}
      </Card>
      <OverLimitNote className="mb-4" order={order} />
      {moving && <MoveOrderDialog order={order} onClose={() => setMoving(false)} onMoved={() => void refresh()} />}

      <RiderPanel order={order} onChanged={refresh} className="mb-4 rounded-2xl bg-surface p-6 dark:bg-zinc-900" />

      {user && DELIVERY_PHOTO_ROLES.includes(user.role) && order.orderType !== "pickup" && (
        <DeliveryPhotoCard key={order.id} orderId={order.id} page />
      )}

      {canWorkOrders(user) &&
        (!order.externaldelivery || order.externaldelivery.provider === "slider") && (
          // The panel renders nothing for a shop without Slider: no empty card then.
          <Card className="mb-4 [&:not(:has(>:nth-child(2)))]:hidden">
            <h2 className="font-medium mb-3">External Delivery</h2>
            <SliderDeliveryPanel order={order} onChanged={refresh} />
          </Card>
        )}

      <Card className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-medium">Items</h2>
          {canChangeOrders(user) && EDITABLE_ITEM_STATUSES.includes(order.status) && order.channel !== "shopify" && order.channel !== "udora" && (
            <Button variant="secondary" size="sm" onClick={() => setEditingItems(true)}>
              Edit items
            </Button>
          )}
        </div>
        <table className="w-full text-sm">
          <tbody>
            {order.orderitem.map((item) => (
              <tr key={item.id} className="border-t border-gray-200 dark:border-white/10 first:border-t-0">
                <td className="py-2">
                  {orderItemName(item)}
                </td>
                <td className="py-2 text-text-muted">× {item.quantity}</td>
                <td className="py-2 text-end"><Money amount={item.priceAtPurchase} currency={order.currency} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-gray-200 font-medium dark:border-white/10">
              <td className="py-2" colSpan={2}>
                Total
              </td>
              <td className="py-2 text-end"><Money amount={order.total} currency={order.currency} /></td>
            </tr>
            {Number(order.storeCreditAmount ?? 0) > 0 && (
              <>
                <tr>
                  <td className="py-1 text-text-muted" colSpan={2}>
                    Paid with store credit
                  </td>
                  <td className="py-1 text-end">-<Money amount={order.storeCreditAmount!} currency={order.currency} /></td>
                </tr>
                <tr className="font-medium">
                  <td className="py-1" colSpan={2}>
                    Left to pay
                  </td>
                  <td className="py-1 text-end">
                    <Money amount={Math.max(0, Number(order.total) - Number(order.storeCreditAmount) - Number(order.giftCardAmount ?? 0))} currency={order.currency} />
                  </td>
                </tr>
              </>
            )}
          </tfoot>
        </table>
      </Card>

      {canWorkOrders(user) && (
      <Card className="mb-4">
        <h2 className="font-medium mb-3">Actions</h2>
        {!(marketplace && order.status === "pending") && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <label className="text-sm text-text-muted">Move to:</label>
          <select
            className="border border-border dark:border-white/15 rounded px-2 py-1 text-sm dark:bg-zinc-900 transition-colors hover:border-black/30 dark:hover:border-white/30 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            value=""
            disabled={!open}
            onChange={(e) => e.target.value && handleStatusChange(e.target.value as OrderStatus)}
          >
            <option value="">Select status…</option>
            {availableStatuses.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </select>
          {canCancel && !(user?.role === "cashier" && order.paymentStatus !== "unpaid") && (
            <Button variant="danger" size="sm" onClick={handleCancel}>
              Cancel order
            </Button>
          )}
        </div>
        )}
        {marketplace && order.status === "pending" && !waiting && (
          <Link href="/orders/marketplace" className="mb-3 inline-block text-sm font-semibold text-accent-text hover:underline dark:text-accent">
            Open Marketplace desk
          </Link>
        )}
        {cashUncollected && (
          <p className="text-xs text-text-faint mb-3">
            Mark cash collected before this order can be moved to delivered.
          </p>
        )}

        {isCod && (
          <div className="flex items-center gap-2 mb-3">
            {order.cashCollectedAt ? (
              <p className="text-sm text-green-700 dark:text-green-400 font-medium">
                Cash collected ✓ {new Date(order.cashCollectedAt).toLocaleString()}
                {order.cashCollectedByName ? ` · ${order.cashCollectedByName}` : ""}
              </p>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleCollectCash}
                disabled={collectingCash}
                loading={collectingCash}
              >
                Mark cash collected
              </Button>
            )}
          </div>
        )}

        <div>
          <Button
            variant="primary"
            onClick={handleGenerateLink}
            disabled={order.paymentStatus === "paid" || order.status === "cancelled"}
          >
            Generate payment link
          </Button>
          {linkResult && (
            <p className="text-xs mt-2 break-all">
              <Link href={linkResult.url} className="underline" target="_blank">
                {linkResult.url}
              </Link>
              <span className="text-text-muted">
                {" "}
                (expires {new Date(linkResult.expiresAt).toLocaleString()})
              </span>
            </p>
          )}
        </div>
      </Card>
      )}

      <div className="mb-4">
        <OrderReturnsSection order={order} canManage={canChangeOrders(user)} onChanged={refresh} />
      </div>

      <PaperLabel source="order" sourceId={order.id} className="mb-4 max-w-sm" />
      <OrderNotesSection orderId={order.id} notes={order.ordernote ?? []} onAdded={refresh} />

      {confirmingCancel && (
        <CancelOrderDialog
          order={order}
          onClose={() => setConfirmingCancel(false)}
          onCancelled={() => {
            setConfirmingCancel(false);
            refresh();
          }}
        />
      )}

      {editingItems && (
        <EditOrderItemsModal
          order={order}
          onClose={() => setEditingItems(false)}
          onSaved={(updated) => setOrder(updated)}
        />
      )}
    </PageShell>
  );
}
