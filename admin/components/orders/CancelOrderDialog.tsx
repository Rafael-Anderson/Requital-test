"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Modal from "@/components/ui/Modal";
import Money from "@/components/Money";
import { useToast } from "@/components/ui/Toast";
import { cancelOrder } from "@/lib/api";
import type { Order } from "@/lib/types";

export type CancellableOrder = Pick<Order, "id" | "shopOrderNumber" | "customerName" | "total" | "currency" | "channel"> & {
  orderitem?: Order["orderitem"];
};

// THE cancel confirmation for an order, used everywhere an order can be cancelled:
// the order detail modal, the order page and the quick Cancel on the kanban cards.
// Shows a short summary and the stock note; for an order a connected Shopify store
// sent it also offers "Also cancel in Shopify" (OFF by default; Shopify refunds
// nobody and puts the items back in its own stock).
export default function CancelOrderDialog({
  order,
  onClose,
  onCancelled,
}: {
  order: CancellableOrder;
  onClose: () => void;
  onCancelled: (updated: Order) => void;
}) {
  const toast = useToast();
  const fromShopify = order.channel === "shopify";
  const [alsoShopify, setAlsoShopify] = useState(false);
  const [busy, setBusy] = useState(false);
  const items = order.orderitem ?? [];
  const units = items.reduce((n, i) => n + i.quantity, 0);

  async function confirmCancel() {
    setBusy(true);
    try {
      const updated = await cancelOrder(order.id, fromShopify ? { alsoCancelInShopify: alsoShopify } : {});
      toast(`Order #${order.shopOrderNumber} cancelled`);
      onCancelled(updated);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to cancel order", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      trapFocus
      title={`Cancel order #${order.shopOrderNumber}?`}
      footer={(close) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>
            Keep order
          </Button>
          <Button variant="danger" onClick={confirmCancel} loading={busy} disabled={busy}>
            Cancel order
          </Button>
        </div>
      )}
    >
      <dl data-testid="cancel-order-summary" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-text-muted">Customer</dt>
        <dd className="truncate text-text-primary dark:text-zinc-100">{order.customerName || "Unknown"}</dd>
        {items.length > 0 && (
          <>
            <dt className="text-text-muted">Items</dt>
            <dd className="text-text-primary dark:text-zinc-100">{units}</dd>
          </>
        )}
        <dt className="text-text-muted">Total</dt>
        <dd className="text-text-primary dark:text-zinc-100">
          <Money amount={order.total} currency={order.currency} />
        </dd>
      </dl>
      <p className="mt-3 text-sm text-text-secondary dark:text-zinc-300">Any decremented stock will be restored.</p>
      {fromShopify && (
        <>
          <p className="mt-3 text-sm text-text-secondary dark:text-zinc-300">This order came from Shopify. It is cancelled in Requital.</p>
          <label className="mt-3 flex items-start gap-2 text-sm text-text-primary dark:text-zinc-100">
            <Checkbox
              aria-label="Also cancel in Shopify"
              checked={alsoShopify}
              onChange={(e) => setAlsoShopify(e.target.checked)}
            />
            <span>
              <span className="font-medium">Also cancel in Shopify</span>
              <span className="mt-0.5 block text-[13px] text-text-secondary dark:text-zinc-300">
                Shopify does not refund the customer (do that in Shopify if needed) and puts the items back in Shopify&apos;s stock.
                The customer is not emailed.
              </span>
            </span>
          </label>
        </>
      )}
    </Modal>
  );
}
