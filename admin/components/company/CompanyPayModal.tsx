"use client";

import { useState } from "react";
import { localDay, newKey, sumMoney } from "@/lib/buying";
import { INVOICE_LABELS, PAY_METHODS, sales, type InvoiceRow } from "@/lib/company-sales";
import { formatMoney } from "@/lib/money";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import { FormModal } from "@/components/buying/OrderModals";
import { Due, smallText } from "@/components/company/parts";

const METHODS = ["bank", "cash", "card", "cheque", "other"];

// The oldest invoices take the money first; what is over stays with the company.
export function spread(amount: number, invoices: Pick<InvoiceRow, "id" | "open">[], currency: string): Record<number, number> {
  let left = amount;
  const parts: Record<number, number> = {};
  for (const i of invoices) {
    const part = Math.min(left, i.open);
    if (part <= 0) break;
    parts[i.id] = part;
    left = sumMoney([left, -part], currency);
  }
  return parts;
}

// Writes down money that came in or went back. Requital moves no money itself.
export default function CompanyPayModal({
  company,
  currency,
  invoiceId,
  unused = 0,
  onClose,
  onDone,
}: {
  company: { id: number; name: string };
  currency: string;
  // Opened from one invoice: the money is for that one.
  invoiceId?: number;
  // Money of theirs that is on no invoice yet: only that can go back.
  unused?: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(localDay());
  const [method, setMethod] = useState("bank");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [byHand, setByHand] = useState(false);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [clientKey] = useState(newKey);
  const { data } = useLoad(() => sales.invoices({ companyId: company.id, state: "open" }), String(company.id));
  const due = (i: InvoiceRow) => (i.id === invoiceId ? "" : (i.dueOn ?? i.issuedOn));
  const open = (data?.data ?? []).filter((i) => i.currency === currency && i.open > 0).sort((a, b) => due(a).localeCompare(due(b)) || a.id - b.id);
  const first = open.find((i) => i.id === invoiceId);
  // The amount of the one invoice is what was most likely paid.
  const shown = amount === "" && first && direction === "in" ? String(first.open) : amount;
  const parts = byHand ? Object.fromEntries(open.flatMap((i) => (Number(typed[i.id]) > 0 ? [[i.id, Number(typed[i.id])]] : []))) : spread(Number(shown) || 0, open, currency);
  const used = sumMoney(Object.values(parts), currency);
  const over = sumMoney([Number(shown) || 0, -used], currency);
  const coming = direction === "in";
  return (
    <FormModal
      title={coming ? "Record a payment" : "Record money given back"}
      save={coming ? "Record payment" : "Record money given back"}
      done={coming ? "Payment recorded" : "Recorded"}
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        const n = Number(shown);
        if (!shown.trim() || !(n > 0)) return "Enter the amount.";
        if (coming && over < 0) return "The invoices add up to more than the amount.";
        if (coming && open.some((i) => (parts[i.id] ?? 0) > i.open)) return "One invoice gets more than what is left on it.";
        await sales.pay(company.id, {
          direction,
          paidOn,
          method,
          reference: reference.trim() || null,
          amount: n,
          currency,
          note: note.trim() || null,
          // Left out, the server gives it to the oldest invoices.
          ...(coming && data && (byHand || invoiceId) ? { parts: Object.entries(parts).map(([id, a]) => ({ invoiceId: Number(id), amount: a })) } : {}),
          clientKey,
        });
      }}
    >
      <p className={smallText}>{coming ? `Money from ${company.name} that reached you. Requital only writes it down.` : `Pay ${company.name} with your bank or cash first, then write it down here.`}</p>
      {unused > 0 && !invoiceId && (
        <SegmentedToggle
          value={direction}
          onChange={setDirection}
          options={[
            { value: "in", label: "Money came in" },
            { value: "out", label: "You gave back" },
          ]}
        />
      )}
      {!coming && (
        <p className={smallText}>
          At most <Money amount={unused} currency={currency} />, the money of theirs that is on no invoice.
        </p>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Input label={`Amount (${currency})`} type="number" min={0} step="any" value={shown} onChange={(e) => setAmount(e.target.value)} />
        <Input label="Day" type="date" max={localDay()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        <Select label="How" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {PAY_METHODS[m]}
            </option>
          ))}
        </Select>
        <Input label="Reference" value={reference} maxLength={190} placeholder={method === "bank" ? "Transfer number" : "Optional"} onChange={(e) => setReference(e.target.value)} />
      </div>
      <Input label="Note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      {coming && open.length > 0 && (
        <div className="rounded-xl bg-page p-3.5 dark:bg-white/5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">For these invoices</p>
            <Checkbox
              label="Choose myself"
              checked={byHand}
              onChange={(e) => {
                setByHand(e.target.checked);
                if (e.target.checked) setTyped(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, String(v)])));
              }}
            />
          </div>
          <ul className="space-y-2.5">
            {open.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-semibold text-text-primary dark:text-zinc-100">{i.number}</span>
                  <span className={smallText}>
                    <Money amount={i.open} currency={currency} /> left{i.kind === "deposit" ? `, ${INVOICE_LABELS.deposit.toLowerCase()}` : ""}. <Due i={i} />
                  </span>
                </span>
                {byHand ? (
                  <span className="w-28 shrink-0">
                    <Input label="Amount" type="number" min={0} step="any" value={typed[i.id] ?? ""} onChange={(e) => setTyped((t) => ({ ...t, [i.id]: e.target.value }))} />
                  </span>
                ) : (
                  <span className={`shrink-0 tabular-nums ${parts[i.id] ? "font-semibold text-text-primary dark:text-zinc-100" : "text-text-muted dark:text-zinc-400"}`}>{parts[i.id] ? formatMoney(parts[i.id], currency) : "Nothing"}</span>
                )}
              </li>
            ))}
          </ul>
          {over > 0 && Number(shown) > 0 && <p className={`mt-3 ${smallText}`}>{formatMoney(over, currency)} is over. It stays theirs, for the next invoice.</p>}
        </div>
      )}
    </FormModal>
  );
}
