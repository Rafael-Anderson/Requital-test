"use client";

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { getFullness, isOverLimit, moveOrder } from "@/lib/api";
import { isMarketplaceChannel } from "@/lib/channels";
import { OVER_LIMIT_TEXT, type DayLoad } from "@/lib/order-limits";
import type { Order } from "@/lib/types";

// A marketplace tells its customer the time itself, so that one is not ours to change.
export const canMove = (order: Pick<Order, "status" | "channel">) => ["pending", "confirmed", "preparing"].includes(order.status) && !isMarketplaceChannel(order.channel);

// Over the shop's own limits, and what to do about it.
export function OverLimitNote({ order, onMove, className = "" }: { order: Pick<Order, "overLimit" | "status">; onMove?: () => void; className?: string }) {
  if (!order.overLimit || order.status === "cancelled" || order.status === "delivered") return null;
  return (
    <div role="note" className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm font-medium text-amber-900 max-md:text-[15px] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 ${className}`} data-testid="over-limit">
      <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-48">{OVER_LIMIT_TEXT[order.overLimit] ?? OVER_LIMIT_TEXT.staff}</span>
      {onMove && (
        <Button size="sm" className="max-md:min-h-11 max-md:px-3 max-md:text-sm" onClick={onMove}>
          Change date or time
        </Button>
      )}
    </div>
  );
}

// The same, as a mark on a card in a list.
export function OverLimitTag({ order }: { order: Pick<Order, "overLimit" | "status"> }) {
  if (!order.overLimit || order.status === "cancelled" || order.status === "delivered") return null;
  return (
    <span title={OVER_LIMIT_TEXT[order.overLimit]} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
      <TriangleAlert className="size-3" aria-hidden="true" />
      Over limit
    </span>
  );
}

const OTHER = "other";

export default function MoveOrderDialog({ order, onClose, onMoved }: { order: Order; onClose: () => void; onMoved: () => void }) {
  const toast = useToast();
  const [day, setDay] = useState(order.deliveryDate?.slice(0, 10) ?? "");
  const [slot, setSlot] = useState(order.deliveryTimeSlot ?? "");
  const [typing, setTyping] = useState(false);
  const [loads, setLoads] = useState<{ day: string; load: DayLoad | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the date goes over: the next press takes it anyway.
  const [warning, setWarning] = useState<string | null>(null);
  // The buyer, never the person who receives a gift.
  const email = order.customerEmail?.trim() ?? "";
  const imported = order.channel === "shopify";
  const [tell, setTell] = useState(true);
  const way = order.orderType === "pickup" ? "pickup" : "delivery";

  useEffect(() => {
    if (!day) return;
    let live = true;
    getFullness(order.outletId, day, 1)
      .then((d) => live && setLoads({ day, load: d.days[0]?.[way] ?? null }))
      .catch(() => live && setLoads({ day, load: null }));
    return () => {
      live = false;
    };
  }, [day, order.outletId, way]);

  const load = loads?.day === day ? loads.load : null;
  const slots = load?.slots ?? [];
  const free = typing || (loads?.day === day && slots.length === 0) || (!!slot && loads?.day === day && !slots.some((s) => s.slot === slot));

  async function save(done: () => void) {
    setBusy(true);
    setError(null);
    try {
      const wantTold = tell && !!email && !imported;
      const { told } = await moveOrder(order.id, { deliveryDate: day, deliveryTimeSlot: slot.trim(), ...(warning ? { allowOverLimit: true } : {}), ...(wantTold ? { tellCustomer: true } : {}) });
      if (wantTold && told !== "sent") toast(`Order #${order.shopOrderNumber} moved, but the email could not be sent. Call the customer: ${order.customerPhone}`, "error");
      else toast(`Order #${order.shopOrderNumber} moved${told === "sent" ? ". The customer is being emailed" : ""}`);
      onMoved();
      done();
    } catch (err) {
      if (isOverLimit(err)) setWarning(err.message);
      else setError(err instanceof Error ? err.message : "Could not move the order");
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Move order #${order.shopOrderNumber}`}
      size="sm"
      onClose={onClose}
      trapFocus
      footer={(close) => (
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={busy || !day || !slot.trim()} onClick={() => void save(close)}>
            {warning ? "Move it anyway" : "Move"}
          </Button>
        </>
      )}
    >
      <div className="space-y-4">
        <Input
          label={way === "pickup" ? "Pickup date" : "Delivery date"}
          type="date"
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setWarning(null);
          }}
        />
        {free ? (
          <Input
            label="Time"
            placeholder="e.g. 14:00-16:00"
            maxLength={60}
            value={slot}
            onChange={(e) => {
              setSlot(e.target.value);
              setWarning(null);
            }}
          />
        ) : (
          <Select
            label="Time"
            value={slot}
            disabled={!load}
            onChange={(e) => {
              if (e.target.value === OTHER) {
                setTyping(true);
                setSlot("");
              } else setSlot(e.target.value);
              setWarning(null);
            }}
          >
            <option value="">{load ? "Choose a time" : day ? "Loading times" : "Choose a date first"}</option>
            {slots.map((s) => (
              <option key={s.slot} value={s.slot}>
                {s.slot}
                {s.limit !== null ? ` (${s.orders} of ${s.limit}${s.orders >= s.limit ? ", full" : ""})` : s.orders ? ` (${s.orders} ${s.orders === 1 ? "order" : "orders"})` : ""}
              </option>
            ))}
            <option value={OTHER}>Another time</option>
          </Select>
        )}
        {free && slots.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setTyping(false);
              setSlot("");
              setWarning(null);
            }}
            className="cursor-pointer text-sm font-medium text-accent-text underline underline-offset-2 max-md:min-h-11 dark:text-accent"
          >
            Choose from the shop&apos;s times
          </button>
        )}
        {warning && (
          <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {warning}
          </p>
        )}
        {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
        {email && !imported ? (
          <div className="rounded-xl border border-border px-3.5 py-3 max-md:py-4">
            <Checkbox label="Tell the customer" checked={tell} onChange={(e) => setTell(e.target.checked)} />
            <p className="mt-1.5 text-sm break-words text-text-muted">
              {tell ? (
                <>
                  Emails the new date and time to {order.customerName} (<bdi>{email}</bdi>), who placed the order.
                </>
              ) : (
                "The customer gets no message about this, so tell them yourself."
              )}
              {tell && order.isGift && " The person receiving the gift is not told."}
            </p>
          </div>
        ) : (
          <p role="note" className="rounded-xl border border-border px-3.5 py-3 text-sm">
            {imported ? "This order came from Shopify, so we don't email the customer." : "This customer left no email, so we can't tell them."} Call {order.customerName}:{" "}
            <a href={`tel:${order.customerPhone}`} className="font-medium whitespace-nowrap text-accent-text underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center dark:text-accent">
              <bdi>{order.customerPhone}</bdi>
            </a>
          </p>
        )}
        <p className="text-sm text-text-muted">The price stays the same.</p>
      </div>
    </Modal>
  );
}
