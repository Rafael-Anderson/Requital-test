"use client";

import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { buying, dayText, localDay, METHOD_LABELS, newKey, sumMoney, type BillRow, type PayMethod } from "@/lib/buying";
import { confirmDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import Money from "@/components/Money";
import { FormError } from "@/components/buying/Frame";
import { BillChip } from "@/components/buying/parts";

// Writes down a payment the shop made (or money that came back on a credit note). Requital
// moves no money itself, and the form says so.
export default function PayModal({ bills, onClose, onPaid }: { bills: BillRow[]; onClose: () => void; onPaid: () => void }) {
  const toast = useToast();
  const back = bills[0]?.kind === "credit";
  const oneSupplier = new Set(bills.map((b) => `${b.supplierId}|${b.currency}`)).size === 1;
  const currencies = [...new Set(bills.map((b) => b.currency))];
  const [amounts, setAmounts] = useState<Record<number, string>>(() => Object.fromEntries(bills.map((b) => [b.id, String(Number(b.left))])));
  const [paidOn, setPaidOn] = useState(localDay());
  const [method, setMethod] = useState<PayMethod>("bank");
  const [creditId, setCreditId] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientKey] = useState(newKey);
  const { data: open } = useLoad(() => (oneSupplier && !back ? buying.bills({ show: "open", supplierId: bills[0].supplierId }) : Promise.resolve(null)), "credits");
  const credits = (open?.bills ?? []).filter((b) => b.state === "credit" && b.currency === bills[0]?.currency);
  const methods = (["bank", "cash", "card", ...(credits.length ? ["credit"] : [])] as PayMethod[]);

  async function save(anyway?: boolean) {
    const parts = bills.map((b) => ({ billId: b.id, amount: Number(amounts[b.id]) })).filter((p) => p.amount);
    if (!parts.length) return setError("Enter the amount.");
    if (parts.some((p) => !Number.isFinite(p.amount) || p.amount < 0)) return setError("The amount must be a number above zero.");
    if (method === "credit" && !creditId) return setError("Choose the credit note.");
    setBusy(true);
    setError(null);
    try {
      await buying.pay({
        clientKey,
        paidOn,
        method,
        ...(method === "credit" ? { creditBillId: Number(creditId) } : {}),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        parts,
        ...(anyway ? { anyway } : {}),
      });
      toast("Payment recorded");
      onPaid();
      onClose();
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "needs_a_look" && !anyway) {
        const yes = await confirmDialog({ title: "Not the same as the order", message: e.message, confirmLabel: "Pay it anyway", cancelLabel: "Go back" });
        if (yes) await save(true);
        return;
      }
      setError(e instanceof Error ? e.message : "Could not record the payment");
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="md"
      title={back ? "Record money that came back" : "Record a payment"}
      trapFocus
      footer={(close) => (
        <>
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="pay-bills" variant="primary" loading={busy}>
            Record payment
          </Button>
        </>
      )}
    >
      <form
        id="pay-bills"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-5"
      >
        <p className="text-sm text-text-muted dark:text-zinc-400">Pay with your bank, cash or card first, then write it down here. Requital does not move money.</p>
        <ul className="space-y-3">
          {bills.map((b) => (
            <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_8.5rem] items-end gap-3">
              <div className="min-w-0 pb-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold text-text-primary dark:text-zinc-100">{b.supplierNumber ?? b.number}</span>
                  {(b.state === "wait" || b.state === "look") && <BillChip state={b.state} />}
                </div>
                <div className="text-text-muted dark:text-zinc-400">
                  {!oneSupplier && `${b.supplierName ?? ""}, `}
                  <Money amount={b.left} currency={b.currency} /> left{b.dueDate ? `, due ${dayText(b.dueDate)}` : ""}
                </div>
              </div>
              <Input label={`Amount (${b.currency})`} type="number" min={0} step="any" value={amounts[b.id] ?? ""} onChange={(e) => setAmounts((a) => ({ ...a, [b.id]: e.target.value }))} />
            </li>
          ))}
        </ul>
        <p className="border-t border-border pt-3 text-end text-base font-bold tabular-nums text-text-primary dark:border-white/10 dark:text-zinc-50">
          {currencies.map((c) => formatMoney(sumMoney(bills.filter((b) => b.currency === c).map((b) => Number(amounts[b.id]) || 0), c), c)).join(" and ")}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label={back ? "Came back on" : "Paid on"} type="date" value={paidOn} max={localDay()} onChange={(e) => setPaidOn(e.target.value)} />
          <Select label="How" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {methods.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABELS[m]}
              </option>
            ))}
          </Select>
          {method === "credit" && (
            <div className="sm:col-span-2">
              <Select label="Credit note" value={creditId} onChange={(e) => setCreditId(e.target.value)}>
                <option value="">Choose a credit note</option>
                {credits.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.supplierNumber ?? c.number}: {formatMoney(c.left, c.currency)} left
                  </option>
                ))}
              </Select>
            </div>
          )}
          <Input label="Reference (optional)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder={method === "bank" ? "Transfer number" : ""} />
          <Input label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </div>
        <FormError>{error}</FormError>
      </form>
    </Modal>
  );
}
