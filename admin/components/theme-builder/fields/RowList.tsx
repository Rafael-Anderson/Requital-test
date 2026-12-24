"use client";

import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { ICON_BUTTON } from "./styles";

/** A list the owner puts in order: arrows (they work with a thumb and a keyboard), remove, add. */
export default function RowList<T>({
  items,
  onChange,
  keyOf,
  title,
  body,
  empty,
  add,
  addLabel,
  max,
}: {
  items: T[];
  onChange: (next: T[]) => void;
  keyOf: (item: T, i: number) => string;
  title: (item: T, i: number) => ReactNode;
  body?: (item: T, set: (next: T) => void, i: number) => ReactNode;
  empty?: string;
  /** Adds one straight away. Leave it out when `addLabel` is a picker of its own. */
  add?: () => T;
  addLabel: ReactNode;
  max?: number;
}) {
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {items.length === 0 && empty && <p className="rounded-xl bg-page px-3 py-2.5 text-[13px] text-text-muted max-md:text-sm dark:bg-white/5">{empty}</p>}
      {items.map((item, i) => (
        <div key={keyOf(item, i)} className="rounded-xl border border-border dark:border-white/10">
          <div className="flex items-center gap-0.5 ps-3 pe-1">
            <span className="min-w-0 flex-1 truncate py-2 text-[13px] font-medium max-md:text-[15px]">{title(item, i)}</span>
            <button type="button" className={ICON_BUTTON} aria-label={`Move ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp className="size-3.5" />
            </button>
            <button type="button" className={ICON_BUTTON} aria-label={`Move ${i + 1} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown className="size-3.5" />
            </button>
            <button type="button" className={ICON_BUTTON} aria-label={`Remove ${i + 1}`} onClick={() => onChange(items.filter((_, x) => x !== i))}>
              <X className="size-3.5" />
            </button>
          </div>
          {body && <div className="space-y-2.5 border-t border-border-light p-3 dark:border-white/10">{body(item, (next) => onChange(items.map((x, y) => (y === i ? next : x))), i)}</div>}
        </div>
      ))}
      {(max === undefined || items.length < max) &&
        (add ? (
          <button
            type="button"
            onClick={() => onChange([...items, add()])}
            className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-border text-[13px] font-semibold text-accent-text hover:border-accent hover:bg-accent-tint max-md:h-12 max-md:text-[15px] dark:border-white/20 dark:hover:bg-accent/15"
          >
            <Plus className="size-4" aria-hidden />
            {addLabel}
          </button>
        ) : (
          addLabel
        ))}
    </div>
  );
}
