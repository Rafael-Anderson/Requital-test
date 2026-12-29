"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { sales, type CompanyName } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";

const INPUT = "h-9 w-full rounded-[10px] border border-border bg-surface px-3 text-sm outline-none placeholder:text-text-faint focus:border-accent focus:ring-[3px] focus:ring-accent/20 max-md:h-11 max-md:text-base dark:border-white/15 dark:bg-zinc-900";

// Finds a company on the server, so a shop with hundreds of them types two letters.
export default function CompanyPicker({ label = "Company or person", value, onChange }: { label?: string; value: number | null; onChange: (id: number | null) => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [asked, setAsked] = useState("");
  const [picked, setPicked] = useState<CompanyName | null>(null);
  const { data: found } = useLoad(() => sales.names(asked), asked);
  // The name behind an id that came from the address bar.
  const { data: given } = useLoad(() => (value && picked?.id !== value ? sales.company(value).catch(() => null) : Promise.resolve(null)), `${value}`);
  useEffect(() => {
    const t = setTimeout(() => {
      setAsked(text.trim());
      setAt(0);
    }, 200);
    return () => clearTimeout(t);
  }, [text]);
  const name = value === null ? "" : picked?.id === value ? picked.name : given?.id === value ? given.name : (found?.find((c) => c.id === value)?.name ?? "");
  const list = found ?? [];

  function take(c: CompanyName | undefined) {
    if (!c) return;
    setPicked(c);
    onChange(c.id);
    setOpen(false);
    setText("");
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setAt((i) => Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      take(list[at]);
    } else if (e.key === "Escape") setOpen(false);
  }
  return (
    <div className="relative min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
        {label}
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}l`}
        aria-autocomplete="list"
        aria-activedescendant={open && list[at] ? `${id}-${at}` : undefined}
        autoComplete="off"
        value={open ? text : name}
        placeholder={name || "Type a name"}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setText("");
        }}
        onKeyDown={onKey}
        className={INPUT}
      />
      {open && (
        <ul id={`${id}l`} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-lg dark:border-white/15 dark:bg-zinc-900">
          {found && list.length === 0 && <li className="px-3 py-3 text-sm text-text-muted">Nobody found.</li>}
          {list.map((c, i) => (
            <li
              key={c.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerDown={(e) => e.preventDefault()}
              onPointerEnter={() => setAt(i)}
              onClick={() => take(c)}
              className={`flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-sm max-md:min-h-12 ${i === at ? "bg-accent-tint dark:bg-accent/20" : ""}`}
            >
              <span className="min-w-0 truncate font-medium text-text-primary dark:text-zinc-100">{c.name}</span>
              {c.kind === "person" && <span className="shrink-0 text-text-muted dark:text-zinc-400">Person</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
