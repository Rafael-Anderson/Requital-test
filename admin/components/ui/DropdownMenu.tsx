"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Sheet from "@/components/ui/Sheet";
import { usePhone } from "@/lib/usePhone";

// Same open/close/click-outside/escape behavior as components/UserMenu.tsx's
// profile dropdown — extracted here since "New product"/"New ingredient"
// need the identical pattern (a button that opens a small menu) rather than
// duplicating the effect twice more.
export default function DropdownMenu({
  trigger,
  children,
  align = "right",
  panelClassName = "w-52",
  title = "Actions",
}: {
  trigger: (state: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  // Overrides the panel's default w-52 - PageSwitcher's grouped
  // collection/product list needs more room than the short "New
  // product"/"New ingredient" menus this component was built for.
  panelClassName?: string;
  // Heading of the bottom sheet this becomes on a phone.
  title?: string;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // On a phone the menu is a sheet, which handles its own closing.
    if (!open || phone) return;
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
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
  }, [open, phone]);

  return (
    <div className="relative inline-block" ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && phone && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <div className="menu-sheet pb-4">{children(() => setOpen(false))}</div>
        </Sheet>
      )}
      {open && !phone && (
        <div
          role="menu"
          className={`popover-in absolute ${align === "right" ? "end-0" : "start-0"} top-full mt-2 ${panelClassName} rounded-[10px] border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 shadow-lg shadow-black/10 py-1.5 z-50`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
