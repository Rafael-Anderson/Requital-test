"use client";

import { useState } from "react";
import { ListFilter } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import { MAIN } from "@/components/phone/look";
import { setFilterSlot, usePhoneChrome } from "@/lib/phone-chrome";

// One button for everything PhoneFilter collects. Shows nothing on a page with no filters.
export default function FilterButton() {
  const { filters } = usePhoneChrome();
  const [open, setOpen] = useState(false);
  const list = Object.values(filters);
  if (!list.length) return null;
  const on = list.some(Boolean);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={on ? "Filter and sort, in use" : "Filter and sort"}
        className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-text-secondary transition-colors active:bg-border-light md:hidden dark:text-zinc-200 dark:active:bg-white/10"
      >
        <ListFilter className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
        {on && <span className="absolute end-1.5 top-1.5 size-[11px] rounded-full border-2 border-page bg-accent dark:border-zinc-950 dark:bg-brand-mint" />}
      </button>
      {open && (
        <Sheet
          title="Filter and sort"
          onClose={() => setOpen(false)}
          footer={
            <button type="button" onClick={() => setOpen(false)} className={`${MAIN} !min-h-[54px] !text-base`}>
              Done
            </button>
          }
        >
          <div ref={setFilterSlot} className="space-y-3 px-1 pb-2" />
        </Sheet>
      )}
    </>
  );
}
