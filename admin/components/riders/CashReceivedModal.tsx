"use client";

import { useState } from "react";
import { ApiError, receiveRiderCash } from "@/lib/api";
import { currencyDecimals, formatMoney } from "@/lib/money";
import type { BoardRider, CashHeld } from "@/lib/riders";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

// The shop takes a rider's cash. What was counted is kept as it was counted: a
// different amount is allowed, with a note.
export default function CashReceivedModal({
  rider,
  held,
  outletId,
  onClose,
  onChanged,
}: {
  rider: BoardRider;
  held: CashHeld;
  outletId: number | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const digits = currencyDecimals(held.currency);
  const [received, setReceived] = useState(held.amount);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = received.trim();
  const valid = new RegExp(`^\\d{1,9}(\\.\\d{1,${digits}})?$`).test(typed);
  // Whole minor units, so 0.1 + 0.2 never shows as a difference.
  const minor = (v: string) => Math.round(Number(v) * 10 ** digits);
  const difference = valid ? minor(typed) - minor(held.amount) : 0;

  async function save(requestClose: () => void) {
    if (!valid) return setError("Enter the amount you counted");
    if (difference && !note.trim()) return setError("The amount is different. Add a short note to say why");
    setSaving(true);
    setError(null);
    try {
      await receiveRiderCash({
        driverId: rider.id,
        ...(outletId ? { outletId } : {}),
        currency: held.currency,
        expected: held.amount,
        received: typed,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast(`Cash received from ${rider.name}`);
      onChanged();
      requestClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "cash_changed") {
        toast(err.message, "error");
        onChanged();
        requestClose();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not save this. Try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={`Cash from ${rider.name}`}
      footer={(requestClose) => (
        <>
          <Button type="button" variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button type="submit" form="cash-received" variant="primary" loading={saving} disabled={saving}>
            Cash received
          </Button>
        </>
      )}
    >
      {(requestClose) => (
        <form
          id="cash-received"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save(requestClose);
          }}
        >
          <div className="rounded-2xl bg-brand-ink px-4 py-3.5 text-white dark:bg-platform-surface">
            <p className="text-sm text-white/70">
              Expected from {held.deliveries} {held.deliveries === 1 ? "delivery" : "deliveries"}
            </p>
            <p className="mt-0.5 text-2xl font-extrabold tabular-nums">
              <Money amount={held.amount} currency={held.currency} />
            </p>
          </div>
          <Input label={`Cash you counted (${held.currency})`} inputMode="decimal" autoComplete="off" value={received} onChange={(e) => setReceived(e.target.value)} />
          {difference !== 0 && (
            <p role="status" className="rounded-xl bg-warning-bg px-3 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              {formatMoney(Math.abs(difference) / 10 ** digits, held.currency)} {difference < 0 ? "less" : "more"} than expected
            </p>
          )}
          <Input
            label={difference !== 0 ? "Why is it different?" : "Note (optional)"}
            value={note}
            maxLength={255}
            onChange={(e) => setNote(e.target.value)}
          />
          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
        </form>
      )}
    </Modal>
  );
}
