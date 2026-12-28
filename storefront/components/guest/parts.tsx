"use client";

import { useRef, type ReactNode } from "react";
import { Minus, Plus, X } from "lucide-react";
import CurrencySymbol from "@/components/CurrencySymbol";
import { formatPriceAmount } from "@/lib/currency";
import { useT } from "@/lib/i18n";
import { useDialogBehavior } from "@/lib/use-dialog-behavior";

// Pieces of the table, kiosk and booking screens, in the shop's own colours.
export const BIG = "flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-button px-5 text-lg font-bold text-button-foreground transition-[opacity,transform] active:scale-[0.985] disabled:cursor-default disabled:opacity-50";
export const QUIET = "flex min-h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-stroke bg-background px-5 text-base font-semibold text-foreground transition-transform active:scale-[0.985] disabled:opacity-50";
export const PANEL = "rounded-2xl border border-stroke bg-background";
export const TINT = "bg-[color-mix(in_srgb,var(--foreground)_6%,var(--background))]";
export const FAINT = "text-[color-mix(in_srgb,var(--foreground)_68%,var(--background))]";
export const INPUT = "min-h-13 w-full rounded-2xl border border-stroke bg-background px-4 text-base text-foreground outline-none focus:border-foreground";

export function Price({ amount, currency }: { amount: number | string; currency: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums" dir="ltr">
      <CurrencySymbol code={currency} /> {formatPriceAmount(amount, currency)}
    </span>
  );
}

export function Count({ value, min = 1, max = 20, onChange, label }: { value: number; min?: number; max?: number; onChange: (n: number) => void; label: string }) {
  const t = useT();
  const button = `flex size-13 shrink-0 cursor-pointer items-center justify-center rounded-2xl ${TINT} active:scale-95 disabled:opacity-35`;
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      <button type="button" aria-label={t("One less")} disabled={value <= min} onClick={() => onChange(value - 1)} className={button}>
        <Minus className="size-6" aria-hidden="true" />
      </button>
      <span aria-live="polite" className="min-w-12 text-center text-2xl font-bold tabular-nums">
        {value}
      </span>
      <button type="button" aria-label={t("One more")} disabled={value >= max} onClick={() => onChange(value + 1)} className={button}>
        <Plus className="size-6" aria-hidden="true" />
      </button>
    </div>
  );
}

/** From the bottom on a phone, in the middle on a tablet. */
export function Panel({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  useDialogBehavior({ open: true, onClose, containerRef: box });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 md:items-center md:p-6" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-background text-foreground md:rounded-3xl">
        <div className="flex min-h-16 shrink-0 items-center gap-2 pe-2 ps-5">
          <h2 className="min-w-0 flex-1 text-xl font-bold leading-tight" tabIndex={-1} data-autofocus>
            {title}
          </h2>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl">
            <X className="size-6" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
        {footer && <div className="shrink-0 border-t border-stroke px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">{footer}</div>}
      </div>
    </div>
  );
}

export function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[70dvh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children}
    </div>
  );
}
