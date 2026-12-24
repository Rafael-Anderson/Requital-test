"use client";

import { useEffect, useRef, useState } from "react";
import Card from "@/components/ui/Card";
import ScanButton from "@/components/BarcodeCamera";
import { sameCode } from "@/lib/barcode";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { riderLabel } from "@/lib/deliveroo";
import {
  askDeliverooMoreTime,
  getDeliverooOrderInfo,
  listDeliverooSubstitutions,
  setDeliverooItemPicked,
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

const REFRESH_MS = 15_000;
// Deliveroo allows 1 to 10 minutes, once per order.
const MORE_TIME = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// The open Replace box: what is searched for, and what came back (null = not
// searched yet).
interface Replacing {
  itemId: string;
  quantity: string;
  needle: string;
  list: DeliverooSubstitution[] | null;
  error: string | null;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// The Deliveroo panel on a Deliveroo order: Deliveroo's order id and status,
// the rider, and (before the order is accepted) picking, changing or replacing
// items and asking for more time.
// onItemsChanged: the order's own lines and total changed with Deliveroo's, so
// the caller reloads the order.
export default function DeliverooOrderPanel({
  orderId,
  canManage,
  onItemsChanged,
}: {
  orderId: number;
  canManage: boolean;
  onItemsChanged?: () => void;
}) {
  const toast = useToast();
  const [info, setInfo] = useState<DeliverooOrderInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [subs, setSubs] = useState<Replacing | null>(null);
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState<{ itemId: string; to: string } | null>(null);
  const [minutes, setMinutes] = useState("4");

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

  // The rider moves while the order is open. A failed refresh keeps what is shown.
  const open = info?.status === "placed" || (!!info?.riderEta && !info.riderCollectedAt);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setInterval(() => {
      getDeliverooOrderInfo(orderId).then(
        (i) => live && setInfo(i),
        () => undefined,
      );
    }, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [orderId, open]);

  // Changed here, on the Deliveroo tablet, or applied late: all show up as a new
  // item list that the order has caught up with.
  const itemsKey = info && !info.itemsPending ? info.items.map((i) => `${i.id}:${i.quantity}`).join() : null;
  const shownKey = useRef<string | null>(null);
  const changedRef = useRef(onItemsChanged);
  useEffect(() => {
    changedRef.current = onItemsChanged;
  });
  useEffect(() => {
    if (itemsKey === null) return;
    if (shownKey.current !== null && shownKey.current !== itemsKey) changedRef.current?.();
    shownKey.current = itemsKey;
  }, [itemsKey]);

  const scanned = useRef(new Map<string, number>());
  if (!info) return null;

  const subItem = subs ? info.items.find((i) => i.id === subs.itemId) : undefined;
  const qtyItem = qty ? info.items.find((i) => i.id === qty.itemId) : undefined;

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

  // Each piece is scanned; the item counts as picked with the last one.
  const scan = async (code: string) => {
    const left = info.items.filter((i) => i.codes?.some((c) => sameCode(c, code)));
    if (!left.length) return { good: false, text: `${code} is not in this order` };
    const item = left.find((i) => !i.picked);
    if (!item) return { good: false, text: `${left[0].name} is picked already` };
    const n = (scanned.current.get(item.id) ?? 0) + 1;
    scanned.current.set(item.id, n);
    if (n < item.quantity) return { good: true, text: `${item.name}: ${n} of ${item.quantity}` };
    try {
      await setDeliverooItemPicked(orderId, item.id, true);
      await load();
      return { good: true, text: `${item.name}: picked` };
    } catch (e) {
      scanned.current.set(item.id, n - 1);
      return { good: false, text: e instanceof Error ? e.message : "Deliveroo did not accept that" };
    }
  };

  // Deliveroo lets each item be changed once, so the final quantity is chosen in
  // one go.
  async function changeQuantity(itemId: string, name: string, from: number, to: number) {
    const ok = await confirmDialog({
      message:
        to === 0
          ? `Remove ${name} from this Deliveroo order? Deliveroo tells the customer, and it cannot be undone.`
          : `Send ${to} instead of ${from} x ${name}? Deliveroo tells the customer, and it can be changed only once.`,
      confirmLabel: to === 0 ? "Remove" : "Change quantity",
      destructive: true,
    });
    if (!ok) return;
    await run("qty-" + itemId, () => updateDeliverooItems(orderId, [{ itemId, finalQuantity: to }]), "Item changed on Deliveroo");
    setQty(null);
  }

  function openSubs(itemId: string, quantity: number) {
    setPick("");
    setSubs({ itemId, quantity: String(quantity), needle: "", list: null, error: null });
  }

  // Both keep their problem in the box: a toast is gone before it is read.
  async function searchSubs(s: Replacing) {
    setBusy("subs-search");
    setSubs({ ...s, list: null, error: null });
    try {
      const list = await listDeliverooSubstitutions(orderId, s.itemId, Number(s.quantity), s.needle.trim());
      setSubs({ ...s, list, error: null });
      setPick(list[0]?.substitutionId ?? "");
    } catch (e) {
      setSubs({ ...s, list: null, error: e instanceof Error ? e.message : "Deliveroo did not answer. Try again." });
    } finally {
      setBusy(null);
    }
  }

  async function replaceItem(s: Replacing, name: string, from: number) {
    const to = s.list?.find((x) => x.substitutionId === pick)?.name ?? "the chosen item";
    const ok = await confirmDialog({
      message: `Replace ${from} x ${name} with ${s.quantity} x ${to}? Deliveroo tells the customer, and it can be changed only once.`,
      confirmLabel: "Replace",
      destructive: true,
    });
    if (!ok) return;
    setBusy("sub");
    try {
      await substituteDeliverooItem(orderId, s.itemId, pick, Number(s.quantity));
      toast("Item replaced on Deliveroo");
      setSubs(null);
      await load();
    } catch (e) {
      setSubs({ ...s, error: e instanceof Error ? e.message : "Deliveroo did not accept that" });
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
        {info.riderEta && !info.riderCollectedAt && (
          <>
            <dt className="text-text-faint">Rider expected</dt>
            <dd>{clock(info.riderEta)}</dd>
          </>
        )}
        {info.justInTime && info.status === "placed" && info.prepareFor && !info.riderEta && (
          <>
            <dt className="text-text-faint">Have it ready by</dt>
            <dd>{clock(info.prepareFor)}</dd>
          </>
        )}
        {info.moreTimeMinutes !== null && (
          <>
            <dt className="text-text-faint">Extra time</dt>
            <dd>{info.moreTimeMinutes} minutes given by Deliveroo</dd>
          </>
        )}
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
      {info.riderCollectedAt && (
        <p className="text-sm text-text-secondary" role="status">
          The rider collected this order at {clock(info.riderCollectedAt)}. It can no longer be changed.
          {info.status === "placed" ? " Deliveroo accepts it by itself." : ""}
        </p>
      )}
      {info.justInTime && info.status === "placed" && !info.riderCollectedAt && (
        <p className="text-xs text-text-faint">
          The rider comes while you pick. Accept the order when it is packed and ready.
        </p>
      )}
      {info.canAskMoreTime && canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Need more time?" value={minutes} onChange={(e) => setMinutes(e.target.value)}>
            {MORE_TIME.map((m) => (
              <option key={m} value={m}>{m === 1 ? "1 minute" : `${m} minutes`}</option>
            ))}
          </Select>
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "time"}
            onClick={() => run("time", () => askDeliverooMoreTime(orderId, Number(minutes)), "Deliveroo gave you more time")}
          >
            Ask Deliveroo
          </Button>
          <p className="basis-full text-xs text-text-faint">You can ask once per order, before a rider is assigned.</p>
        </div>
      )}
      {info.startPickingError && (
        <p className="text-xs text-red-700 dark:text-red-400" role="alert">
          Deliveroo was not told you started picking: {info.startPickingError}.{" "}
          {info.startPickingRetrying ? "Requital is trying again. " : ""}Accept or reject the order within 10 minutes.
        </p>
      )}
      {info.itemsPending && (
        <p className="text-xs text-red-700 dark:text-red-400" role="alert">
          The items on this order are not the ones Deliveroo has. {info.itemsError ?? "Requital is updating them."}
        </p>
      )}
      {info.canAmend && canManage && info.items.length > 0 && (
        <div className="space-y-2">
          <ScanButton keep label="Pick with the camera" title="Scan what you pick" onCode={scan} className="flex min-h-12 w-full cursor-pointer items-center justify-center rounded-[14px] bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint" />
          <p className="text-xs text-text-faint">Tick what you have picked. Out of stock? Change or replace it before you accept the order.</p>
          <ul className="space-y-2">
            {info.items.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Checkbox
                  label={`${it.quantity} x ${it.name}`}
                  checked={it.picked}
                  disabled={busy !== null}
                  onChange={(e) => {
                    const picked = e.target.checked;
                    void run("pick-" + it.id, () => setDeliverooItemPicked(orderId, it.id, picked), picked ? "Marked as picked" : "Marked as not picked");
                  }}
                />
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" loading={busy === "qty-" + it.id} onClick={() => (it.quantity === 1 ? changeQuantity(it.id, it.name, 1, 0) : setQty({ itemId: it.id, to: String(it.quantity - 1) }))}>
                    {it.quantity === 1 ? "Remove" : "Change quantity"}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => openSubs(it.id, it.quantity)}>
                    Replace
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {qty && qtyItem && (
            <div className="flex flex-wrap items-end gap-2">
              <Select label={`How many ${qtyItem.name} can you send?`} value={qty.to} onChange={(e) => setQty({ ...qty, to: e.target.value })}>
                {Array.from({ length: qtyItem.quantity }, (_, n) => (
                  <option key={n} value={n}>{n === 0 ? "None" : n}</option>
                ))}
              </Select>
              <Button size="sm" loading={busy === "qty-" + qtyItem.id} onClick={() => changeQuantity(qtyItem.id, qtyItem.name, qtyItem.quantity, Number(qty.to))}>
                Save
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setQty(null)}>Cancel</Button>
            </div>
          )}
          {subs && subItem && (
            <form
              className="space-y-2 rounded-lg border border-border p-3 dark:border-white/10"
              aria-label={`Replace ${subItem.name}`}
              onSubmit={(e) => {
                e.preventDefault();
                void searchSubs(subs);
              }}
            >
              <p className="text-sm font-medium">Replace {subItem.name}</p>
              <div className="flex flex-wrap items-end gap-2">
                <Input
                  label="Search word"
                  value={subs.needle}
                  maxLength={50}
                  placeholder="For example: Orange"
                  onChange={(e) => setSubs({ ...subs, needle: e.target.value, list: null, error: null })}
                />
                <Select
                  label="How many"
                  value={subs.quantity}
                  onChange={(e) => setSubs({ ...subs, quantity: e.target.value, list: null, error: null })}
                >
                  {Array.from({ length: subItem.quantity }, (_, n) => (
                    <option key={n} value={n + 1}>{n + 1}</option>
                  ))}
                </Select>
                <Button type="submit" size="sm" variant="secondary" loading={busy === "subs-search"}>
                  Search
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setSubs(null)}>Cancel</Button>
              </div>
              <p className="text-xs text-text-faint">10 letters or fewer works best.</p>
              {subs.error && (
                <p className="text-sm text-red-700 dark:text-red-400" role="alert">{subs.error}</p>
              )}
              {subs.list?.length === 0 && (
                <p className="text-sm text-text-secondary" role="status">
                  Deliveroo found no replacement. Try another word or a lower quantity.
                </p>
              )}
              {subs.list && subs.list.length > 0 && (
                <div className="flex flex-wrap items-end gap-2">
                  <Select label="Replace with" value={pick} onChange={(e) => setPick(e.target.value)}>
                    {subs.list.map((s) => (
                      <option key={s.substitutionId} value={s.substitutionId}>{s.name}</option>
                    ))}
                  </Select>
                  <Button type="button" size="sm" loading={busy === "sub"} onClick={() => void replaceItem(subs, subItem.name, subItem.quantity)}>
                    Replace
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
