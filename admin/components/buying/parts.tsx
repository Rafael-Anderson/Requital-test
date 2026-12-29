"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, Ban, Banknote, Check, FileText, MessageCircleQuestion, PackageCheck, Send, Trash2, type LucideIcon } from "lucide-react";
import type { BillState, BuyingNote, PriceRequestRow, Step, StepKey, StepState } from "@/lib/buying";
import { localDay, rateText, REQUEST_LABELS } from "@/lib/buying";
import CurrencySymbol from "@/components/CurrencySymbol";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import BuyingOff from "@/components/buying/BuyingOff";

export const HEADING = "text-base font-bold text-text-primary dark:text-zinc-50";
export const TITLE_CLASS = "text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50";
// A word in a line of text is still a finger wide on a phone, without moving the line.
const TAP = "max-md:-my-3.5 max-md:inline-block max-md:py-3.5";
export const LINK = `${TAP} font-semibold text-accent-text hover:underline dark:text-brand-mint`;
export const NAME_LINK = `${TAP} font-semibold text-text-primary hover:text-accent-text dark:text-zinc-100`;

const STEP: Record<StepKey, { label: string; icon: LucideIcon }> = {
  ask: { label: "Ask", icon: MessageCircleQuestion },
  order: { label: "Order", icon: Send },
  receive: { label: "Receive", icon: PackageCheck },
  bill: { label: "Bill", icon: FileText },
  pay: { label: "Pay", icon: Banknote },
};
const DOT: Record<StepState, string> = {
  done: "bg-accent text-white",
  now: "bg-accent-tint text-accent-text ring-2 ring-accent dark:bg-accent/20 dark:text-brand-mint",
  problem: "bg-warning-bg text-warning-text ring-2 ring-[#d99a2b] dark:bg-amber-500/15 dark:text-amber-300",
  later: "bg-border-light text-text-muted dark:bg-white/10 dark:text-zinc-400",
  skipped: "border border-dashed border-border text-text-faint dark:border-white/20 dark:text-zinc-500",
};

// One purchase from question to payment, always the same five places, so a glance says how
// far it is. The line between two places fills once the first of them is behind you.
export function Chain({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid grid-cols-5" aria-label="How far this purchase is">
      {steps.map((s, i) => {
        const { label, icon: Icon } = STEP[s.key];
        const passed = s.state === "done" || s.state === "skipped";
        return (
          <li key={s.key} aria-current={s.state === "now" || s.state === "problem" ? "step" : undefined} className="relative flex min-w-0 flex-col items-center px-0.5 text-center">
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute start-1/2 top-[19px] h-0.5 w-full md:top-[21px] ${s.state === "done" ? "bg-accent" : passed ? "bg-accent-mid dark:bg-accent/40" : "bg-border dark:bg-white/10"}`}
              />
            )}
            <span className={`relative z-10 flex size-10 items-center justify-center rounded-full md:size-11 ${s.state === "skipped" ? "bg-surface dark:bg-zinc-900" : ""} ${DOT[s.state]}`}>
              {s.state === "done" ? <Check className="size-5" aria-hidden="true" /> : s.state === "problem" ? <AlertTriangle className="size-5" aria-hidden="true" /> : <Icon className="size-[18px]" aria-hidden="true" />}
            </span>
            <span className={`mt-2 text-sm font-bold leading-tight ${s.state === "later" || s.state === "skipped" ? "text-text-muted dark:text-zinc-400" : "text-text-primary dark:text-zinc-50"}`}>{label}</span>
            <span className="mt-0.5 text-xs leading-tight text-text-muted max-[359px]:hidden dark:text-zinc-400">{s.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

const TONE = {
  good: "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint",
  warn: "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300",
  bad: "bg-danger-bg text-danger-text dark:bg-red-500/15 dark:text-red-300",
  quiet: "bg-neutral-chip-bg text-text-muted dark:bg-zinc-800 dark:text-zinc-400",
};
export type Tone = keyof typeof TONE;
export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${TONE[tone]}`}>{children}</span>;
}

const BILL: Record<BillState, { label: string; tone: Tone }> = {
  draft: { label: "Not confirmed", tone: "quiet" },
  pay: { label: "Pay", tone: "good" },
  wait: { label: "Wait", tone: "warn" },
  look: { label: "Look", tone: "bad" },
  paid: { label: "Paid", tone: "quiet" },
  credit: { label: "Credit to use", tone: "good" },
  void: { label: "Cancelled", tone: "quiet" },
};
export const BILL_MEANING: Partial<Record<BillState, string>> = {
  pay: "It matches the order and the goods are here.",
  wait: "The goods on this bill have not all arrived.",
  look: "The quantity or the price is not what was ordered.",
  draft: "Check it against the paper, then confirm it.",
  credit: "Use it to pay another bill of this supplier.",
};
export const BillChip = ({ state }: { state: BillState }) => <Chip tone={BILL[state].tone}>{BILL[state].label}</Chip>;

// A price with up to four decimals, in the shop's usual look.
export function Rate({ amount, currency }: { amount: number | string; currency: string }) {
  if (currency !== "AED") return <>{rateText(amount, currency)}</>;
  return (
    <span className="whitespace-nowrap">
      {rateText(amount, currency).replace(/ AED$/, " ")}
      <CurrencySymbol code="AED" />
    </span>
  );
}

export function NoteList({ notes, onRemove }: { notes: BuyingNote[]; onRemove?: (n: BuyingNote) => void }) {
  if (!notes.length) return null;
  return (
    <ul className="space-y-2">
      {notes.map((n) => (
        <li key={n.id} className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-sm ${n.kind === "block" ? TONE.bad : TONE.warn}`}>
          {n.kind === "block" ? <Ban className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
          <span className="min-w-0 flex-1 break-words">
            <span className="font-bold">{n.about}</span>: {n.text}
            {n.kind === "block" && <span className="block text-xs font-semibold">No new orders while this note is here.</span>}
          </span>
          {onRemove && (
            <button type="button" onClick={() => onRemove(n)} aria-label={`Remove the note "${n.text}"`} className="-my-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-black/5 max-md:-my-2.5 max-md:size-11 dark:hover:bg-white/10">
              <Trash2 className="size-4" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Section({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h2 className={HEADING}>{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] font-medium text-text-secondary dark:text-zinc-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-text-primary dark:text-zinc-100">{children}</dd>
    </div>
  );
}
export const smallText = "text-sm text-text-muted dark:text-zinc-400";
export const NotSet = () => <span className="text-text-muted dark:text-zinc-400">Not set</span>;

// Ordered, received and billed next to each other. A number that does not agree with the
// one before it stands out.
export function ThreeWay({ ordered, received, billed }: { ordered: number; received: number; billed: number }) {
  const cell = (label: string, n: number, tone: string) => (
    <span className={`flex min-w-0 flex-1 flex-col items-center rounded-[10px] px-2 py-1.5 ${tone}`}>
      <span className="text-base font-bold tabular-nums">{n.toLocaleString("en-US")}</span>
      <span className="text-xs">{label}</span>
    </span>
  );
  const calm = "bg-page text-text-primary dark:bg-white/5 dark:text-zinc-100";
  return (
    <span className="flex gap-1.5">
      {cell("Ordered", ordered, calm)}
      {cell("Received", received, received === ordered || received === 0 ? calm : TONE.warn)}
      {cell("Billed", billed, billed > Math.max(received, 0) && billed > 0 ? (billed > Math.max(ordered, received) ? TONE.bad : TONE.warn) : calm)}
    </span>
  );
}

export function ListEmpty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="pb-8 text-center">
      <EmptyState title={title} description={text} />
      {action && <div className="-mt-8 flex justify-center">{action}</div>}
    </div>
  );
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="whitespace-nowrap font-semibold text-text-primary hover:text-accent-text dark:text-zinc-100 dark:hover:text-brand-mint">
      {children}
    </Link>
  );
}

export { BuyingOff };

export function RequestChip({ r }: { r: Pick<PriceRequestRow, "status" | "answered" | "asked" | "answerBy"> }) {
  if (r.status === "sent" && r.answered >= r.asked && r.asked > 0) return <Chip tone="good">Ready to choose</Chip>;
  if (r.status === "sent" && r.answerBy && r.answerBy < localDay()) return <Chip tone="warn">Answer is late</Chip>;
  const tone: Record<PriceRequestRow["status"], Tone> = { draft: "quiet", sent: "warn", ordered: "good", cancelled: "quiet" };
  return <Chip tone={tone[r.status]}>{REQUEST_LABELS[r.status]}</Chip>;
}
