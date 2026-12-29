"use client";

import type { ReactNode } from "react";
import { AGES, INVOICE_LABELS, QUOTE_LABELS, type Ages, type InvoiceRow, type QuoteRow, type QuoteState } from "@/lib/company-sales";
import { dayText } from "@/lib/buying";
import Money from "@/components/Money";
import Input from "@/components/ui/Input";
import { Chip, smallText, type Tone } from "@/components/buying/parts";

export { Chip, Fact, HEADING, LINK, ListEmpty, NAME_LINK, NotSet, RowLink, Section, smallText } from "@/components/buying/parts";

const QUOTE_TONE: Record<QuoteState, Tone> = { draft: "quiet", sent: "warn", seen: "warn", accepted: "good", declined: "bad", expired: "quiet", cancelled: "quiet" };
export function QuoteChip({ q }: { q: Pick<QuoteRow, "state" | "isChanged"> & { orderProblem?: string | null } }) {
  if (q.state === "accepted" && q.orderProblem) return <Chip tone="bad">No order yet</Chip>;
  if (q.isChanged && ["sent", "seen", "expired", "declined"].includes(q.state)) return <Chip tone="warn">Changed, not sent</Chip>;
  return <Chip tone={QUOTE_TONE[q.state]}>{QUOTE_LABELS[q.state]}</Chip>;
}

export function InvoiceChip({ i }: { i: Pick<InvoiceRow, "kind" | "open" | "age" | "credited" | "paid" | "total"> }) {
  if (i.kind === "proforma") return <Chip tone="quiet">Not a tax invoice</Chip>;
  if (i.kind === "credit") return <Chip tone="quiet">Credit note</Chip>;
  if (i.open <= 0) return <Chip tone="quiet">{i.paid <= 0 && i.credited > 0 ? "Credited" : "Paid"}</Chip>;
  if (i.age && i.age !== "notDue") return <Chip tone="bad">Late</Chip>;
  return i.paid > 0 ? <Chip tone="warn">Part paid</Chip> : <Chip tone="good">To be paid</Chip>;
}
export const kindText = (kind: InvoiceRow["kind"]) => INVOICE_LABELS[kind];

export function Due({ i }: { i: Pick<InvoiceRow, "dueOn" | "age" | "open"> }) {
  if (!i.dueOn) return null;
  const late = i.open > 0 && i.age !== null && i.age !== "notDue";
  return <span className={late ? "font-semibold text-danger-text dark:text-red-300" : ""}>{late ? `Late since ${dayText(i.dueOn)}` : dayText(i.dueOn)}</span>;
}

// How late the money is: one bar whose parts are as wide as the amounts, and the same in
// words, so nobody has to read colours.
const AGE_LOOK = ["bg-accent", "bg-[#d9b36a]", "bg-[#d99a2b]", "bg-[#c9682f]", "bg-[#b3362c]"];
export function AgeBar({ ages, currency }: { ages: Ages; currency: string }) {
  const parts = AGES.map((a, i) => ({ ...a, amount: ages[a.key], look: AGE_LOOK[i] })).filter((p) => p.amount > 0);
  const all = parts.reduce((s, p) => s + p.amount, 0);
  if (!all) return null;
  return (
    <div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.key} className={`${p.look} min-w-1.5`} style={{ flexGrow: p.amount / all, flexBasis: 0 }} />
        ))}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <span className={`size-2.5 shrink-0 rounded-full ${p.look}`} aria-hidden="true" />
            <span className="text-text-muted dark:text-zinc-400">{p.long}</span>
            <span className="font-semibold tabular-nums">
              <Money amount={p.amount} currency={currency} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Totals({ rows }: { rows: { label: string; amount: number | string | null; currency: string; strong?: boolean; none?: string }[] }) {
  return (
    <dl className="space-y-1.5 text-sm tabular-nums">
      {rows.map((r) => (
        <div key={r.label} className={`flex justify-between gap-4 ${r.strong ? "border-t border-border pt-2 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50" : "text-text-secondary dark:text-zinc-300"}`}>
          <dt>{r.label}</dt>
          <dd className="text-end">{r.amount === null ? <span className="font-normal text-text-muted">{r.none ?? "Not known"}</span> : <Money amount={r.amount} currency={r.currency} />}</dd>
        </div>
      ))}
    </dl>
  );
}

// Older and newer, for a list that says how many there are.
export function Pager({ page, pageSize, total, onPage, children }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; children?: ReactNode }) {
  if (total <= pageSize) return null;
  const look = "min-h-9 cursor-pointer rounded-[10px] border border-border px-3 font-semibold disabled:cursor-default disabled:opacity-40 max-md:min-h-11 dark:border-white/15";
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm">
      <button type="button" className={look} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className={smallText}>
        {children ?? `${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total}`}
      </span>
      <button type="button" className={look} disabled={page * pageSize >= total} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

export function SearchBox({ label, placeholder, onSearch }: { label: string; placeholder: string; onSearch: (q: string) => void }) {
  return (
    <form
      className="w-full md:w-72"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(String(new FormData(e.currentTarget).get("q") ?? "").trim());
      }}
    >
      <Input name="q" label={label} type="search" placeholder={placeholder} onChange={(e) => !e.target.value && onSearch("")} />
    </form>
  );
}
