"use client";

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import Money from "@/components/Money";
import Select from "@/components/ui/Select";
import BuyingFrame from "@/components/buying/Frame";
import { HEADING, smallText } from "@/components/buying/parts";
import MoneyTabs from "@/components/money/MoneyTabs";
import { useOutletFilter } from "@/lib/outlet-context";
import { useLabels } from "@/lib/useBooks";

export { FormError, Hint } from "@/components/buying/Frame";
export { Chip, Fact, HEADING, LINK, ListEmpty, Section, smallText } from "@/components/buying/parts";

export default function Frame(p: Omit<ComponentProps<typeof BuyingFrame>, "tabs" | "branch">) {
  return <BuyingFrame {...p} tabs={<MoneyTabs />} />;
}

// The dark card: one on a page, for its key number.
export function InkCard({ title, amount, currency, children, className = "" }: { title: string; amount: string | number; currency: string; children?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[18px] bg-[#0A1618] p-5 text-white dark:border dark:border-white/10 ${className}`}>
      <h2 className="text-sm font-semibold text-white/70">{title}</h2>
      <p className="mt-1 text-3xl font-extrabold tracking-[-0.02em] tabular-nums">
        <Money amount={amount} currency={currency} />
      </p>
      {children}
    </section>
  );
}
export function InkLine({ label, children, strong = false }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold text-[#FFC56B]" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

// A white card of rows, the same on every size of screen.
export function Rows({ title, why, action, children, className = "" }: { title?: string; why?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      {(title || action) && (
        <div className="mb-2.5 flex min-h-9 flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className={HEADING}>{title}</h2>}
            {why && <p className={smallText}>{why}</p>}
          </div>
          {action}
        </div>
      )}
      <ul className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">{children}</ul>
    </section>
  );
}

export function Row({ title, sub, amount, currency, href, chip, end, faded = false }: { title: ReactNode; sub?: ReactNode; amount?: string | number | null; currency?: string; href?: string; chip?: ReactNode; end?: ReactNode; faded?: boolean }) {
  const body = (
    <>
      <span className={`min-w-0 flex-1 ${faded ? "opacity-60" : ""}`}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`min-w-0 break-words text-[15px] font-semibold text-text-primary dark:text-zinc-100 ${faded ? "line-through" : ""}`}>{title}</span>
          {chip}
        </span>
        {sub && <span className={`block break-words ${smallText}`}>{sub}</span>}
      </span>
      {amount !== undefined && amount !== null && (
        <span className={`shrink-0 text-[15px] font-bold tabular-nums text-text-primary dark:text-zinc-50 ${faded ? "line-through opacity-60" : ""}`}>
          <Money amount={amount} currency={currency} />
        </span>
      )}
    </>
  );
  const box = "flex min-h-16 items-center gap-3 px-4 py-3";
  return (
    <li className="flex items-center border-t border-border-light first:border-0 dark:border-white/10">
      {href ? (
        <Link href={href} className={`min-w-0 flex-1 ${box} hover:bg-page dark:hover:bg-white/5 ${end ? "pe-1" : ""}`}>
          {body}
          {!end && <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />}
        </Link>
      ) : (
        <div className={`min-w-0 flex-1 ${box} ${end ? "pe-1" : ""}`}>{body}</div>
      )}
      {end && <span className="flex shrink-0 items-center gap-1 ps-2 pe-3">{end}</span>}
    </li>
  );
}

// The branch and the label a cost or a figure belongs to. Nothing to choose, nothing shown.
export function BranchSelect({ value, onChange, none = "Whole shop" }: { value: string; onChange: (v: string) => void; none?: string }) {
  const { outlets } = useOutletFilter();
  if (outlets.length < 2) return null;
  return (
    <Select label="Branch" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{none}</option>
      {outlets.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}
export function LabelSelect({ value, onChange, none = "No label" }: { value: string; onChange: (v: string) => void; none?: string }) {
  const { data } = useLabels();
  const list = (data?.items ?? []).filter((l) => !l.archived || String(l.id) === value);
  if (!list.length) return null;
  return (
    <Select label="Label" value={value} onChange={(e) => onChange(e.target.value)} tooltip="An event, a wedding or a project. See what it earned and what it cost.">
      <option value="">{none}</option>
      {list.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </Select>
  );
}

export const idOf = (v: string) => (v ? Number(v) : null);
// Empty or not a number is NaN, so a form can say what is missing.
export const amountOf = (v: string) => (v.trim() === "" ? NaN : Number(v));
