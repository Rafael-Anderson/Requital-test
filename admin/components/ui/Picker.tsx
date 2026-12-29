"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Combobox, { type ComboboxOption } from "@/components/ui/Combobox";
import { usePhone } from "@/lib/usePhone";

export interface PickerOption extends ComboboxOption {
  // A quieter word at the end of the row.
  hint?: string;
  group?: string;
}

const SHOWN = 60;

// A field to type in and pick from, for people who enter many lines: letters narrow the
// list, arrows move, Enter takes, Tab goes on. A phone gets the usual list from the bottom.
export default function Picker({
  label,
  value,
  onChange,
  options,
  placeholder = "Type to search",
  id,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: PickerOption[];
  placeholder?: string;
  id?: string;
}) {
  const phone = usePhone();
  const auto = useId();
  const inputId = id ?? auto;
  const list = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const chosen = options.find((o) => o.value === value);

  const found = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = words.length ? options.filter((o) => words.every((w) => `${o.label} ${o.hint ?? ""} ${o.group ?? ""}`.toLowerCase().includes(w))) : options;
    return all.slice(0, SHOWN);
  }, [options, text]);

  useEffect(() => {
    if (open) panel.current?.querySelector('[data-at="1"]')?.scrollIntoView({ block: "nearest" });
  }, [open, at]);

  if (phone) return <Combobox label={label} ariaLabel={chosen ? `${label}: ${chosen.label}` : label} value={value} onChange={onChange} options={options} placeholder={placeholder} searchPlaceholder={placeholder} />;

  function take(o: PickerOption | undefined) {
    if (!o) return;
    onChange(o.value);
    setOpen(false);
    setText("");
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      setAt((i) => Math.max(0, Math.min(found.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      e.stopPropagation();
      take(found[at]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      setText("");
    } else if (e.key === "Tab" && open && text) take(found[at]);
  }

  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center gap-1">
        <label htmlFor={inputId} className="text-[13px] font-medium text-text-secondary dark:text-zinc-400">
          {label}
        </label>
      </div>
      <div className="relative">
        <input
          id={inputId}
          role="combobox"
          aria-expanded={open}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={open && found[at] ? `${list}-${at}` : undefined}
          autoComplete="off"
          value={open ? text : (chosen?.label ?? "")}
          placeholder={chosen?.label ?? placeholder}
          onFocus={(e) => e.target.select()}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
            setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
            setText("");
          }}
          onKeyDown={onKey}
          className="flex h-9 w-full truncate rounded-[10px] border border-border bg-surface px-3 py-2 text-sm outline-none transition-shadow placeholder:text-text-faint focus:border-accent focus:ring-[3px] focus:ring-accent/20 dark:border-white/15 dark:bg-zinc-900"
        />
        {open && (
          <div
            ref={panel}
            id={list}
            role="listbox"
            aria-label={label}
            // The press must not take the focus out of the field before it counts.
            onMouseDown={(e) => e.preventDefault()}
            className="popover-in modal-scroll absolute start-0 top-full z-50 mt-1.5 max-h-72 w-full min-w-72 overflow-y-auto rounded-[10px] border border-border bg-surface py-1 shadow-lg shadow-black/10 dark:border-white/10 dark:bg-zinc-900"
          >
            {found.length === 0 && <p className="px-3 py-2 text-sm text-text-muted">Nothing found</p>}
            {found.map((o, i) => (
              <div key={o.value}>
                {o.group && o.group !== found[i - 1]?.group && <p className="px-3 pb-1 pt-2 text-xs font-bold text-text-muted dark:text-zinc-400">{o.group}</p>}
                <div
                  id={`${list}-${i}`}
                  role="option"
                  aria-selected={o.value === value}
                  data-at={i === at ? "1" : undefined}
                  onMouseMove={() => setAt(i)}
                  onClick={() => take(o)}
                  className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 text-sm ${i === at ? "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint" : ""}`}
                >
                  <span className="min-w-0 truncate">{o.label}</span>
                  {o.hint && <span className="shrink-0 text-xs text-text-muted dark:text-zinc-400">{o.hint}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
