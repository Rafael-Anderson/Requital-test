"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ChevronRight, MoreVertical } from "lucide-react";
import Checkbox from "@/components/ui/Checkbox";
import DropdownMenu from "@/components/ui/DropdownMenu";
import { CARD } from "@/components/phone/look";

// The phone layout of a list page (below md): one white card of tappable rows in
// place of a table whose columns cannot fit. The page keeps its Table for md
// and up, hiding it below (`hidden md:block`); the two never show together.
// Tapping a row opens it (a stretched link, so the whole row is the target);
// the selection checkbox and the `actions` slot sit above that link and do not
// open it. Checkboxes appear once someone presses Select.

const Selecting = createContext(false);

export function CardList({
  children,
  selectAll,
  className = "",
}: {
  children: ReactNode;
  // Turns on choosing rows: a Select button above the list, and once pressed the
  // checkboxes and a "Select all" (the table header's checkbox).
  selectAll?: { checked: boolean; onChange: () => void; label: string };
  className?: string;
}) {
  const [on, setOn] = useState(false);
  return (
    <div className={`md:hidden ${className}`}>
      {selectAll && (
        <div className="-mt-3 flex min-h-11 items-center justify-between gap-3 ps-3.5">
          {on ? <Checkbox checked={selectAll.checked} onChange={selectAll.onChange} label={selectAll.label} /> : <span />}
          <button
            type="button"
            onClick={() => {
              // Leaving with everything still ticked would keep a selection nobody can see.
              if (on && selectAll.checked) selectAll.onChange();
              setOn(!on);
            }}
            className="cursor-pointer rounded-xl px-2 text-[15px] font-bold text-accent-text dark:text-brand-mint"
          >
            {on ? "Done" : "Select"}
          </button>
        </div>
      )}
      <Selecting.Provider value={on}>
        <ul className={`${CARD} divide-y divide-border-light overflow-hidden dark:divide-white/10`}>{children}</ul>
      </Selecting.Provider>
    </div>
  );
}

export function CardListItem({
  href,
  onOpen,
  openLabel,
  select,
  actions,
  children,
}: {
  href?: string;
  onOpen?: () => void;
  // Accessible name of the stretched open target, e.g. `Edit Rose bouquet`.
  openLabel: string;
  select?: { checked: boolean; onChange: () => void; label: string };
  actions?: ReactNode;
  children: ReactNode;
}) {
  const selecting = useContext(Selecting) || !!select?.checked;
  const overlay = "absolute inset-0 z-0 cursor-pointer active:bg-black/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent dark:active:bg-white/5";
  return (
    <li className="relative flex min-h-[72px] items-center gap-3 px-3.5 py-3">
      {select && selecting && (
        <label className="relative z-10 -m-2.5 flex shrink-0 cursor-pointer items-center p-2.5">
          <Checkbox checked={select.checked} onChange={select.onChange} aria-label={select.label} />
        </label>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {actions ? (
        <div className="relative z-10 shrink-0 [&_button]:-me-2">{actions}</div>
      ) : (
        (href || onOpen) && <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
      )}
      {href ? (
        <Link href={href} aria-label={openLabel} className={overlay} />
      ) : onOpen ? (
        <button type="button" onClick={onOpen} aria-label={openLabel} className={overlay} />
      ) : null}
    </li>
  );
}

// Skeleton rows that mirror CardListItem's box (leading media, two text lines,
// a trailing chip), so the loading state has the final layout's height.
export function CardListSkeleton({
  rows = 5,
  selectable = true,
  className = "",
}: {
  rows?: number;
  selectable?: boolean;
  className?: string;
}) {
  return (
    <ul aria-busy="true" className={`md:hidden ${CARD} divide-y divide-border-light dark:divide-white/10 ${className}`}>
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className="flex min-h-[72px] items-center gap-3 px-3.5 py-3">
          {selectable && <div className="size-16 shrink-0 animate-pulse rounded-2xl bg-black/10 dark:bg-white/10" />}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-2/3 animate-pulse rounded bg-black/10 dark:bg-white/10" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-black/10 dark:bg-white/10" />
          </div>
        </li>
      ))}
    </ul>
  );
}

// The row actions of a card, kept as one overflow menu so a card never needs
// more width than its name. Same menu the Products cards use; `danger` items
// are red. Rendered inside CardListItem's `actions` slot (above the open link).
export interface CardMenuItem {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
}

export function CardRowMenu({ label, items }: { label: string; items: CardMenuItem[] }) {
  return (
    <DropdownMenu
      panelClassName="w-52"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          className="inline-flex items-center justify-center rounded max-md:rounded-full p-2 text-text-muted hover:bg-black/5 dark:hover:bg-white/10"
        >
          <MoreVertical className="size-4 max-md:size-5" />
        </button>
      )}
    >
      {(close) => (
        <>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                item.onClick();
              }}
              className={`flex w-full items-center gap-2 px-3.5 py-2 text-start text-sm ${
                item.danger ? "text-red-600 hover:bg-red-50 dark:hover:bg-red-950" : "hover:bg-black/5 dark:hover:bg-white/10"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </>
      )}
    </DropdownMenu>
  );
}
