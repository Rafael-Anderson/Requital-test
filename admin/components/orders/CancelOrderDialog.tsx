"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import Money from "@/components/Money";
import { useToast } from "@/components/ui/Toast";
import { cancelOrder, getUdoraOrderPanel } from "@/lib/api";
import type { Order, UdoraOrderPanel } from "@/lib/types";

export type CancellableOrder = Pick<Order, "id" | "shopOrderNumber" | "customerName" | "total" | "currency" | "channel"> & {
  orderitem?: Order["orderitem"];
};

// THE cancel confirmation for an order, used everywhere an order can be cancelled:
// the order detail modal, the order page and the quick Cancel on the kanban cards.
// Shows a short summary and the stock note; for an order a connected Shopify store
// sent it also offers "Also cancel in Shopify" (OFF by default; Shopify refunds
// nobody and puts the items back in its own stock). For a Udora order while the
// shop's Udora write-back is on, the cancel also refuses the order in Udora, so
// Udora's refusal reason is required (Other needs a short text).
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
  const fromUdora = order.channel === "udora";
  // undefined while loading the Udora panel; null when it could not be read.
  const [udora, setUdora] = useState<UdoraOrderPanel | null | undefined>(fromUdora ? undefined : null);
  const [reason, setReason] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [commentClient, setCommentClient] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  useEffect(() => {
    if (!fromUdora) return;
    let live = true;
    getUdoraOrderPanel(order.id)
      .then((p) => live && setUdora(p))
      .catch(() => live && setUdora(null));
    return () => {
      live = false;
    };
  }, [fromUdora, order.id]);
  const refuseInUdora = fromUdora && !!udora?.writeBackEnabled && !udora.cancelledOnUdoraAt;
  const items = order.orderitem ?? [];
  const units = items.reduce((n, i) => n + i.quantity, 0);

  async function confirmCancel() {
    if (refuseInUdora) {
      if (!reason) {
        setReasonError("Choose why you are refusing this order in Udora.");
        return;
      }
      if (reason === "6" && !reasonText.trim()) {
        setReasonError("Say why in a few words.");
        return;
      }
    }
    setReasonError(null);
    setBusy(true);
    try {
      const updated = await cancelOrder(
        order.id,
        fromShopify
          ? { alsoCancelInShopify: alsoShopify }
          : refuseInUdora
            ? {
                udoraRefuse: {
                  reason: Number(reason),
                  ...(reason === "6" ? { reasonText: reasonText.trim() } : {}),
                  ...(commentClient.trim() ? { commentClient: commentClient.trim() } : {}),
                },
              }
            : {},
      );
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
          <Button variant="danger" onClick={confirmCancel} loading={busy} disabled={busy || (fromUdora && udora === undefined)}>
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
      {fromUdora && udora !== undefined && !refuseInUdora && (
        <p data-testid="udora-cancel-local" className="mt-3 text-sm text-text-secondary dark:text-zinc-300">
          This order came from Udora. It is cancelled in Requital only: write-back is off, so refuse it in your Udora account too.
        </p>
      )}
      {refuseInUdora && udora && (
        <div data-testid="udora-refuse" className="mt-3 space-y-3">
          <p className="text-sm text-text-secondary dark:text-zinc-300">
            This order came from Udora and write-back is on, so it is also refused in Udora.
          </p>
          <Select
            label="Reason for Udora"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={reasonError && !reason ? reasonError : undefined}
          >
            <option value="">Choose a reason</option>
            {udora.refuseReasons.map((r) => (
              <option key={r.code} value={String(r.code)}>
                {r.label}
              </option>
            ))}
          </Select>
          {reason === "6" && (
            <Textarea
              label="Reason"
              value={reasonText}
              maxLength={255}
              onChange={(e) => setReasonText(e.target.value)}
              error={reasonError && reason === "6" && !reasonText.trim() ? reasonError : undefined}
            />
          )}
          <Textarea
            label="Message to the customer (optional)"
            value={commentClient}
            maxLength={700}
            onChange={(e) => setCommentClient(e.target.value)}
          />
        </div>
      )}
    </Modal>
  );
}
