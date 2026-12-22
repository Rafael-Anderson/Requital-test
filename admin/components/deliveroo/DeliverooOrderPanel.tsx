"use client";

import { useEffect, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import {
  getDeliverooOrderInfo,
  listDeliverooSubstitutions,
  substituteDeliverooItem,
  updateDeliverooItems,
} from "@/lib/api";
import type { DeliverooOrderInfo, DeliverooSubstitution } from "@/lib/types";

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  placed: "Placed, waiting for you",
  accepted: "Accepted",
  canceled: "Cancelled",
  cancelled: "Cancelled",
  rejected: "Rejected",
  delivered: "Delivered",
};

// Rider statuses as Deliveroo sends them, in plain words. Exported for tests.
export function riderLabel(status: string): string {
  const s = status.toLowerCase();
  const map: Record<string, string> = {
    unassigned: "No rider yet",
    rider_assigned: "Rider assigned",
    at_restaurant: "Rider at the shop",
    rider_at_restaurant: "Rider at the shop",
    in_transit: "On the way",
    rider_in_transit: "On the way",
    arrived_at_customer: "Arrived at the customer",
    delivered: "Delivered",
  };
  return map[s] ?? s.replace(/_/g, " ");
}

// The Deliveroo panel on a Deliveroo order: Deliveroo's order id and status,
// the rider, and (before the order is accepted) removing or substituting items.
export default function DeliverooOrderPanel({ orderId, canManage }: { orderId: number; canManage: boolean }) {
  const toast = useToast();
  const [info, setInfo] = useState<DeliverooOrderInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [subs, setSubs] = useState<{ itemId: string; list: DeliverooSubstitution[] } | null>(null);
  const [pick, setPick] = useState("");

  const load = () =>
    getDeliverooOrderInfo(orderId)
      .then(setInfo)
      .catch(() => setInfo(null));

  useEffect(() => {
    let live = true;
    getDeliverooOrderInfo(orderId)
      .then((i) => live && setInfo(i))
      .catch(() => live && setInfo(null));
    return () => {
      live = false;
    };
  }, [orderId]);

  if (!info) return null;

  async function run(name: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(name);
    try {
      await fn();
      toast(ok);
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Deliveroo did not accept that", "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove(itemId: string, name: string, quantity: number) {
    const ok = await confirmDialog({
      message: `Remove one ${name} from this Deliveroo order? Deliveroo tells the customer.`,
      confirmLabel: "Remove one",
      destructive: true,
    });
    if (!ok) return;
    await run("rm-" + itemId, () => updateDeliverooItems(orderId, [{ itemId, finalQuantity: quantity - 1 }]), "Item changed on Deliveroo");
  }

  async function openSubs(itemId: string) {
    setBusy("subs-" + itemId);
    try {
      const list = await listDeliverooSubstitutions(orderId, itemId);
      setSubs({ itemId, list });
      setPick(list[0]?.substitutionId ?? "");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Deliveroo did not answer", "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="space-y-3" data-testid="deliveroo-order-panel">
      <h3 className="font-medium">Deliveroo</h3>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-text-faint">Deliveroo order</dt>
        <dd className="font-mono text-xs" dir="ltr">
          {info.displayId ? `${info.displayId} ` : ""}
          <span className="text-text-faint">{info.externalOrderId}</span>
        </dd>
        <dt className="text-text-faint">Status on Deliveroo</dt>
        <dd>{info.status ? (STATUS_LABEL[info.status] ?? info.status) : "Unknown"}</dd>
        <dt className="text-text-faint">Rider</dt>
        <dd>
          {info.rider ? `${riderLabel(info.rider.status)}${info.rider.firstName ? ` (${info.rider.firstName})` : ""}` : "No rider yet"}
        </dd>
        {info.environment === "sandbox" && (
          <>
            <dt className="text-text-faint">Environment</dt>
            <dd>Sandbox test order</dd>
          </>
        )}
        {info.remakeParentId && (
          <>
            <dt className="text-text-faint">Remake of</dt>
            <dd className="font-mono text-xs" dir="ltr">{info.remakeParentId}</dd>
          </>
        )}
      </dl>
      {info.startPickingError && (
        <p className="text-xs text-red-700 dark:text-red-400" role="alert">
          Deliveroo was not told you started picking: {info.startPickingError}.{" "}
          {info.startPickingRetrying ? "Requital is trying again. " : ""}Accept or reject the order within 10 minutes.
        </p>
      )}
      {info.canAmend && canManage && info.items.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-text-faint">Something out of stock? Remove or replace it before you accept the order.</p>
          <ul className="space-y-2">
            {info.items.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {it.quantity} x {it.name}
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" loading={busy === "rm-" + it.id} onClick={() => remove(it.id, it.name, it.quantity)}>
                    Remove one
                  </Button>
                  <Button size="sm" variant="secondary" loading={busy === "subs-" + it.id} onClick={() => openSubs(it.id)}>
                    Replace
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {subs && (
            <div className="flex flex-wrap items-end gap-2">
              {subs.list.length === 0 ? (
                <p className="text-sm text-text-secondary">Deliveroo has no replacements for this item.</p>
              ) : (
                <>
                  <Select label="Replace with" value={pick} onChange={(e) => setPick(e.target.value)}>
                    {subs.list.map((s) => (
                      <option key={s.substitutionId} value={s.substitutionId}>{s.name}</option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    loading={busy === "sub"}
                    onClick={() =>
                      run("sub", () => substituteDeliverooItem(orderId, subs.itemId, pick), "Item replaced on Deliveroo").then(() => setSubs(null))
                    }
                  >
                    Replace
                  </Button>
                </>
              )}
              <Button size="sm" variant="secondary" onClick={() => setSubs(null)}>Cancel</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
