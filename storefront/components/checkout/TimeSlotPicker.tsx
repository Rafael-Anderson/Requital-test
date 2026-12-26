"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Clock } from "lucide-react";
import { FIELD_CLASS } from "./checkout-field-styles";
import { useT, slotText, useLanguage } from "@/lib/i18n";

// A single styled dropdown trigger + role="listbox" popover, replacing the
// old grid of loose chip buttons — same interaction pattern as the
// collections page's own Sort dropdown (app/[shop]/collections/[slug]/page.tsx's
// SortDropdown: trigger button, absolute popover, outside-click/Escape to
// close, Check icon on the selected option), matching this checkout's own
// FIELD_CLASS visual treatment rather than that page's. "No preference" is
// gone entirely — a time slot is now required once a date is picked (see
// useCheckoutForm.ts's canSubmit), so there's no valid empty state for this
// control to represent once it's actually rendered.
export default function TimeSlotPicker({
  slots,
  full = [],
  value,
  onChange,
}: {
  slots: string[];
  // Shown, and cannot be chosen.
  full?: string[];
  value: string;
  onChange: (slot: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  if (slots.length === 0) {
    return (
      <div className={`${FIELD_CLASS} flex items-center text-zinc-500 cursor-not-allowed`}>
        {t("No time slots available")}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`${FIELD_CLASS} flex items-center justify-between gap-2 cursor-pointer text-start`}
      >
        <span className="flex items-center gap-2 truncate">
          <Clock className="size-4 shrink-0 text-zinc-400" />
          <span className={value ? "" : "text-zinc-500"}>{value ? slotText(value, language) : t("Select a time slot")}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-zinc-400" />
      </button>
      {open && (
        <div
          role="listbox"
          className={`dropdown-in absolute start-0 top-full z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-stroke bg-background py-1 shadow-lg shadow-black/10`}
        >
          {slots.map((s) => (
            <button
              key={s}
              type="button"
              role="option"
              aria-selected={s === value}
              disabled={full.includes(s)}
              onClick={() => {
                onChange(s);
                setOpen(false);
              }}
              className="disabled:cursor-not-allowed disabled:text-zinc-500 disabled:hover:bg-transparent flex w-full items-center justify-between gap-2 px-3 py-1.5 max-md:min-h-11 text-start text-sm text-foreground hover:bg-black/5 transition-colors cursor-pointer"
            >
              <span>{slotText(s, language)}</span>
              {full.includes(s) ? <span className="text-xs">{t("Full")}</span> : s === value && <Check className="size-3.5 shrink-0 text-accent-text" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
