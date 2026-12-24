"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { SOFT, TILE, TITLE } from "@/components/phone/look";

// One setting per row, as big as a thumb.
export const ROW = "flex min-h-[66px] w-full items-center gap-3 px-4 py-3 text-start";
// A plain action under a row, in line with its text.
export const ROW_ACTION = "min-h-12 w-full cursor-pointer px-4 pb-3 ps-[68px] text-start text-[15px] font-bold text-accent-text disabled:opacity-50 dark:text-brand-mint";

export function RowText({ icon: Icon, title, text, children }: { icon?: LucideIcon; title: string; text?: string; children?: ReactNode }) {
  return (
    <>
      {Icon && (
        <span className={`${TILE} size-10 rounded-xl`}>
          <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block text-base font-bold ${TITLE}`}>{title}</span>
        {text && <span className={`block text-sm ${SOFT}`}>{text}</span>}
      </span>
      {children}
    </>
  );
}

function Knob({ on }: { on: boolean }) {
  return (
    <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-[#aab2b0] dark:bg-zinc-600"}`}>
      <span className={`absolute top-[3px] size-6 rounded-full bg-white shadow-sm transition-[inset-inline-start] ${on ? "start-[23px]" : "start-[3px]"}`} />
    </span>
  );
}

export function SwitchRow({ icon, title, text, on, disabled, onChange }: { icon?: LucideIcon; title: string; text?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={title} disabled={disabled} className={`${ROW} cursor-pointer ${icon ? "" : "ps-[68px]"}`} onClick={() => onChange(!on)}>
      <RowText icon={icon} title={title} text={text}>
        <Knob on={on} />
      </RowText>
    </button>
  );
}
