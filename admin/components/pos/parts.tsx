"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Delete, type LucideIcon } from "lucide-react";
import Money from "@/components/Money";
import { SOFT, TITLE } from "@/components/phone/look";
import { currencyDecimals } from "@/lib/money";

// Pieces the till's screens share. Everything here is at least 48 px high: a till is used
// quickly, standing up, on a cheap tablet.
export const FIELD =
  "h-[52px] w-full rounded-[14px] border border-border bg-white px-4 text-base text-text-primary outline-none transition-shadow placeholder:text-text-muted focus:border-accent focus:ring-[3px] focus:ring-accent/20 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50";
export const CHOICE =
  "min-h-[52px] cursor-pointer rounded-[14px] border px-3 text-base font-semibold transition-[background-color,border-color,transform] active:scale-[0.98]";
export const chosen = (on: boolean) =>
  on
    ? "border-accent bg-accent-tint text-accent-text dark:border-brand-mint dark:bg-accent/25 dark:text-brand-mint"
    : "border-border bg-white text-text-secondary dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-200";

export function RoundButton({ label, icon: Icon, badge, tone = "plain", className = "", ...rest }: { label: string; icon: LucideIcon; badge?: number; tone?: "plain" | "tint" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={badge ? `${label}, ${badge}` : label}
      title={label}
      className={`relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-[14px] transition-[background-color,transform] active:scale-95 disabled:opacity-40 ${
        tone === "tint" ? "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint" : "text-text-secondary hover:bg-border-light active:bg-border-light dark:text-zinc-300 dark:hover:bg-white/10 dark:active:bg-white/10"
      } ${className}`}
      {...rest}
    >
      <Icon className="size-6" strokeWidth={1.9} aria-hidden="true" />
      {!!badge && (
        <span className="absolute end-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold tabular-nums text-white dark:bg-brand-mint dark:text-brand-ink">{badge}</span>
      )}
    </button>
  );
}

export function Row({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 text-[15px] ${strong ? `font-bold ${TITLE}` : SOFT}`}>
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 tabular-nums">{children}</span>
    </div>
  );
}

/** What rounding added to the cash of a till or a day. Nothing while it is not used. */
export function RoundingRow({ amount, currency }: { amount?: string; currency: string }) {
  const n = Number(amount ?? 0);
  if (!n) return null;
  return (
    <Row label="Cash rounding, included in cash">
      {n < 0 && "-"}
      <Money amount={Math.abs(n)} currency={currency} />
    </Row>
  );
}

/** Types into `value` the way a till does. A finger never needs the tablet's own keyboard. */
export function Keypad({ value, onChange, currency }: { value: string; onChange: (next: string) => void; currency: string }) {
  const decimals = currencyDecimals(currency);
  const press = (k: string) => {
    if (k === "back") return onChange(value.slice(0, -1));
    if (k === "." && value.includes(".")) return;
    const next = k === "." && !value ? "0." : value === "0" && k !== "." ? k : value + k;
    if ((next.split(".")[1] ?? "").length > decimals || next.replace(/\D/g, "").length > 9) return;
    onChange(next);
  };
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Number keys">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"].map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => press(k)}
          aria-label={k === "back" ? "Delete the last number" : k === "." ? "Decimal point" : k}
          className="flex h-[58px] cursor-pointer items-center justify-center rounded-[14px] border border-border bg-white text-2xl font-semibold tabular-nums text-text-primary transition-[background-color,transform] active:scale-[0.97] active:bg-accent-tint dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-50 dark:active:bg-accent/30"
        >
          {k === "back" ? <Delete className="size-6" aria-hidden="true" /> : k}
        </button>
      ))}
    </div>
  );
}

export const typedNumber = (text: string) => {
  const n = Number(text.replace(",", "."));
  return text.trim() && Number.isFinite(n) && n >= 0 ? n : null;
};
