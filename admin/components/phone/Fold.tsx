"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { CARD, SOFT, TITLE } from "@/components/phone/look";

// A card that opens in place, for what a phone page keeps but does not lead with. Its
// contents load when it is first opened. The section inside loses its own box and heading.
export default function Fold({ title, hint, icon: Icon, open: initial = false, children }: { title: string; hint?: string; icon?: LucideIcon; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className={CARD}>
      <h2>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 text-start">
          {Icon && <Icon className="size-5 shrink-0 text-accent dark:text-brand-mint" strokeWidth={1.8} aria-hidden="true" />}
          <span className={`min-w-0 flex-1 truncate text-base font-bold ${TITLE}`}>{title}</span>
          {hint && <span className={`max-w-[45%] shrink-0 truncate text-sm ${SOFT}`}>{hint}</span>}
          <ChevronDown className={`size-5 shrink-0 text-text-faint transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      </h2>
      {open && <div className="fold-body px-4 pb-4">{children}</div>}
    </section>
  );
}
