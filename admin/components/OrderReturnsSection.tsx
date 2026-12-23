"use client";

import { useEffect, useState } from "react";
import { createOrderReturn, getOrderReturns, markRefunded, retryProviderRefund } from "@/lib/api";
import type { Order, OrderReturn } from "@/lib/types";
import { TriangleAlert } from "lucide-react";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Combobox from "@/components/ui/Combobox";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { formatAmount } from "@/lib/money";
import Money from "@/components/Money";
import CurrencySymbol from "@/components/CurrencySymbol";
import { confirmDialog, promptDialog } from "@/lib/dialogs";
import { orderItemName } from "@/lib/variant-label";

const RETURN_REASONS: { value: OrderReturn["reason"]; label: string }[] = [
  { value: "damaged", label: "Damaged" },
  { value: "wrong_item", label: "Wrong item" },
  { value: "changed_mind", label: "Customer changed mind" },
  { value: "other", label: "Other" },
];

const unpaid = (r: OrderReturn) => r.providerRefundStatus === "failed" || r.providerRefundStatus === "retrying";

function howRefunded(r: OrderReturn): string {
  if (r.providerRefundStatus === "failed") return "card refund failed";
  if (r.providerRefundStatus === "retrying") return "card refund being tried again";
  if (r.refundMethod === "provider") return r.providerRefundStatus === "pending" ? "refund sent to the gateway, not confirmed yet" : "refunded via gateway";
  if (r.manualRefundAt) return "refunded by hand";
  return r.refundMethod === "store_credit" ? "refunded to store credit" : "manual refund";
}

export default function OrderReturnsSection({
  order,
  onChanged,
  canManage = true,
}: {
  order: Order;
  onChanged?: () => void;
  canManage?: boolean;
}) {
  const [returns, setReturns] = useState<OrderReturn[] | null>(null);
  const [initiating, setInitiating] = useState(false);
  const [selected, setSelected] = useState<Record<number, number>>({}); // orderItemId -> qty
  const [reason, setReason] = useState<OrderReturn["reason"]>("damaged");
  const [restock, setRestock] = useState(true);
  const [refundAmount, setRefundAmount] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [refundTo, setRefundTo] = useState<"original" | "store_credit">("original");
  const [saving, setSaving] = useState(false);
  const [marking, setMarking] = useState<number | null>(null);
  const [retrying, setRetrying] = useState<number | null>(null);
  const toast = useToast();

  useEffect(() => {
    getOrderReturns(order.id)
      .then(setReturns)
      .catch(() => setReturns([]));
  }, [order.id]);

  async function retry(r: OrderReturn) {
    const yes = await confirmDialog({
      message: "Send this refund to the payment gateway again? If you already refunded it in the gateway's own dashboard, do not try again: the customer could be paid twice.",
      confirmLabel: "Try the refund again",
    });
    if (!yes) return;
    setRetrying(r.id);
    try {
      const now = await retryProviderRefund(order.id, r.id);
      toast(now.providerRefundStatus === "pending" ? "Refund sent. The gateway will confirm it" : "Refund sent to the customer");
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "The refund did not go through", "error");
    } finally {
      setRetrying(null);
      // Read it back either way: another person may have retried it meanwhile.
      getOrderReturns(order.id).then(setReturns).catch(() => {});
    }
  }

  async function markDone(r: OrderReturn) {
    const note = await promptDialog({
      title: "Mark as refunded",
      message: "Only do this when the customer already has the money back, for example because you refunded it in the gateway's own dashboard. Nothing is sent to the gateway. How was it refunded?",
      placeholder: "For example: refunded in the Ziina dashboard",
      confirmLabel: "Mark as refunded",
    });
    if (note === null) return;
    if (note.trim().length < 3) {
      toast("Write a short note on how it was refunded", "error");
      return;
    }
    setMarking(r.id);
    try {
      await markRefunded(order.id, r.id, note.trim());
      toast("Marked as refunded");
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not mark it as refunded", "error");
    } finally {
      setMarking(null);
      getOrderReturns(order.id).then(setReturns).catch(() => {});
    }
  }

  if (order.status !== "delivered" && !returns?.length) return null;

  const alreadyReturnedByItem = new Map<number, number>();
  for (const r of returns ?? []) {
    for (const ri of r.orderreturnitem) {
      alreadyReturnedByItem.set(ri.orderItemId, (alreadyReturnedByItem.get(ri.orderItemId) ?? 0) + ri.quantity);
    }
  }
  const returnableItems = order.orderitem
    .map((item) => ({ item, remaining: item.quantity - (alreadyReturnedByItem.get(item.id) ?? 0) }))
    .filter((x) => x.remaining > 0);

  const computedRefund = returnableItems.reduce((sum, { item }) => {
    const qty = selected[item.id] ?? 0;
    return sum + qty * Number(item.priceAtPurchase);
  }, 0);

  function toggleItem(itemId: number, remaining: number, checked: boolean) {
    setSelected((prev) => {
      const next = { ...prev };
      if (checked) next[itemId] = remaining;
      else delete next[itemId];
      return next;
    });
    setAmountTouched(false);
  }

  function setQty(itemId: number, qty: number, remaining: number) {
    const clamped = Math.max(1, Math.min(qty, remaining));
    setSelected((prev) => ({ ...prev, [itemId]: clamped }));
    setAmountTouched(false);
  }

  async function handleSubmit() {
    const items = Object.entries(selected)
      .filter(([, qty]) => qty > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId: Number(orderItemId), quantity }));
    if (items.length === 0) {
      toast("Select at least one item to return", "error");
      return;
    }
    setSaving(true);
    try {
      const saved = await createOrderReturn(order.id, {
        items,
        reason,
        restock,
        refundAmount: amountTouched ? Number(refundAmount) : undefined,
        refundTo,
      });
      if (saved.providerRefundStatus === "failed") toast("The return is saved, but the card refund failed. Try the refund again below", "error");
      else toast("Return processed");
      setInitiating(false);
      setSelected({});
      setAmountTouched(false);
      getOrderReturns(order.id).then(setReturns);
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to process return", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border border-border rounded-lg p-4 dark:border-white/10 max-md:border-0 max-md:p-0">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-medium max-md:sr-only">Returns / refunds</h3>
        {canManage && order.status === "delivered" && !initiating && returnableItems.length > 0 && (
          <Button variant="secondary" size="sm" onClick={() => setInitiating(true)}>
            Process return
          </Button>
        )}
      </div>

      {returns === null ? (
        <p className="text-sm text-text-faint">Loading…</p>
      ) : returns.length > 0 ? (
        <div className="space-y-2 mb-3">
          {returns.map((r) => (
            <div key={r.id} className="text-sm border border-border rounded-md p-2.5 dark:border-white/10">
              <div className="flex justify-between">
                <span className="font-medium">
                  <Money amount={r.refundAmount} currency={order.currency} /> {unpaid(r) ? "to refund" : "refunded"}
                </span>
                <span className="text-xs text-text-muted">{new Date(r.createdAt).toLocaleDateString()}</span>
              </div>
              <div className="text-xs text-text-muted mt-0.5 capitalize">
                {r.reason.replace(/_/g, " ")} · {howRefunded(r)} ·{" "}
                {r.restocked ? "restocked" : "not restocked"} · by {r.staff.name}
              </div>
              {r.manualRefundAt && (
                <p className="mt-1.5 text-xs text-text-muted [overflow-wrap:anywhere]">
                  Refunded by hand{r.manualRefundBy ? ` by ${r.manualRefundBy}` : ""} on {new Date(r.manualRefundAt).toLocaleDateString()}: {r.manualRefundNote}
                </p>
              )}
              {r.refundOpen && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-danger-bg p-2.5 text-danger-text dark:bg-red-500/15 dark:text-red-300">
                  <span className="flex min-w-0 items-start gap-1.5">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {r.providerRefundStatus === "retrying"
                      ? "The last try did not finish, so nobody knows if the customer was paid back. Look in your payment gateway's dashboard first."
                      : "This card refund failed. The customer has most likely not been paid back."}
                  </span>
                  {canManage && (
                    <span className="flex flex-wrap gap-2 max-md:w-full max-md:[&>button]:flex-1">
                      <Button variant="secondary" size="sm" onClick={() => void retry(r)} loading={retrying === r.id} disabled={retrying !== null || marking !== null}>
                        Try the refund again
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => void markDone(r)} loading={marking === r.id} disabled={retrying !== null || marking !== null}>
                        Mark as refunded
                      </Button>
                    </span>
                  )}
                </div>
              )}
              {r.providerRefundStatus === "retrying" && !r.refundOpen && (
                <p className="mt-1.5 text-xs text-text-muted">
                  The refund is being sent now. If it still says this in 5 minutes, open the order again to retry it or to mark it as refunded.
                </p>
              )}
            </div>
          ))}
        </div>
      ) : (
        !initiating && <p className="text-sm text-text-faint">No returns yet.</p>
      )}

      {initiating && (
        <div className="space-y-3 border-t border-gray-200 dark:border-white/10 pt-3 mt-1">
          <div className="space-y-2">
            {returnableItems.map(({ item, remaining }) => {
              const checked = item.id in selected;
              return (
                <div key={item.id} className="flex items-center gap-3">
                  <Checkbox
                    checked={checked}
                    onChange={(e) => toggleItem(item.id, remaining, e.target.checked)}
                  />
                  <div className="flex-1 min-w-0 text-sm">
                    {orderItemName(item)}
                    <span className="text-text-faint"> ({remaining} eligible)</span>
                  </div>
                  {checked && (
                    <input
                      type="number" inputMode="numeric"
                      min={1}
                      max={remaining}
                      value={selected[item.id]}
                      onChange={(e) => setQty(item.id, Number(e.target.value), remaining)}
                      className="h-7 w-16 rounded-md border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-2 text-sm text-end outline-none focus:border-accent"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-sm text-text-muted shrink-0">Reason</span>
              <div className="w-44">
                <Combobox
                  value={reason}
                  onChange={(value) => setReason(value as OrderReturn["reason"])}
                  options={RETURN_REASONS}
                />
              </div>
            </div>
            <Checkbox
              label="Restock returned items"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
            />
          </div>

          <label className="text-sm text-text-muted flex items-center gap-2">
            Refund amount
            <input
              type="number" inputMode="decimal"
              min={0}
              step="0.01"
              value={
                amountTouched
                  ? refundAmount
                  : formatAmount(computedRefund, order.currency)
              }
              onChange={(e) => {
                setAmountTouched(true);
                setRefundAmount(e.target.value);
              }}
              className="h-8 w-28 rounded-md border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-2 text-sm text-end outline-none focus:border-accent"
            />
            <CurrencySymbol code={order.currency} />
          </label>

          {order.customerId != null && (
            <div className="max-w-xs">
              <Select label="Refund to" value={refundTo} onChange={(e) => setRefundTo(e.target.value as "original" | "store_credit")}>
                <option value="original">Original payment</option>
                <option value="store_credit">Customer store credit</option>
              </Select>
              {Number(order.storeCreditAmount ?? 0) > 0 && (
                <p className="mt-1 text-xs text-text-faint">
                  The part paid with store credit always goes back to store credit.
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => { setInitiating(false); setSelected({}); setAmountTouched(false); }}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSubmit} disabled={saving}>
              {saving ? "Processing…" : "Confirm return"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
