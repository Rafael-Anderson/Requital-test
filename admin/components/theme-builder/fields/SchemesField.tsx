"use client";

import { useState } from "react";
import { ChevronDown, Copy, Plus, Trash2 } from "lucide-react";
import ColorPicker from "@/components/ui/ColorPicker";
import { SCHEME_COLOURS } from "@/lib/theme/schema";
import type { ColorScheme } from "@/lib/types";
import { ICON_BUTTON, LABEL, TEXT_INPUT } from "./styles";

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Can people read this text on this background? 4.5 is the usual limit for normal text. */
export function readable(text: string, background: string): boolean {
  if (![text, background].every((x) => /^#[0-9a-f]{6}$/i.test(x ?? ""))) return true;
  const [a, b] = [luminance(text), luminance(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5;
}

/** What a colour set looks like on a small shop: title, text and a button. */
export function SchemeSample({ scheme, small }: { scheme: ColorScheme; small?: boolean }) {
  return (
    <span className={`flex flex-col justify-center gap-1 overflow-hidden rounded-lg border border-black/10 dark:border-white/20 ${small ? "h-11 px-2" : "h-14 px-3"}`} style={{ background: scheme.background }} aria-hidden>
      <span className="text-[13px] font-bold leading-none" style={{ color: scheme.text }}>
        Aa
      </span>
      <span className="h-1.5 w-7 rounded-full" style={{ background: scheme.button }} />
    </span>
  );
}

export default function SchemesField({ value, onChange }: { value: ColorScheme[]; onChange: (next: ColorScheme[]) => void }) {
  const [open, setOpen] = useState<string | null>(value[0]?.id ?? null);
  const set = (id: string, patch: Partial<ColorScheme>) => onChange(value.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const add = (from: ColorScheme) => {
    const next = { ...from, id: `scheme-${Date.now().toString(36)}`, name: `${from.name} copy` };
    onChange([...value, next]);
    setOpen(next.id);
  };

  return (
    <div className="space-y-2">
      {value.map((x, i) => {
        const on = open === x.id;
        const problems = [
          !readable(x.text, x.background) && "The text is hard to read on this background.",
          !readable(x.buttonLabel, x.button) && "The words on buttons are hard to read. The shop picks black or white instead.",
        ].filter(Boolean) as string[];
        return (
          <div key={x.id} className="rounded-xl border border-border dark:border-white/10">
            <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : x.id)} className="flex w-full cursor-pointer items-center gap-3 p-2 pe-3 text-start">
              <span className="w-16 shrink-0">
                <SchemeSample scheme={x} small />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold max-md:text-base">{x.name}</span>
                <span className="block text-xs text-text-muted max-md:text-sm">{i === 0 ? "The whole shop" : "For sections that use it"}</span>
              </span>
              <ChevronDown className={`size-4 shrink-0 text-text-faint transition-transform ${on ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {on && (
              <div className="space-y-3 border-t border-border-light p-3 dark:border-white/10">
                <input value={x.name} onChange={(e) => set(x.id, { name: e.target.value })} aria-label="Name of this colour set" className={TEXT_INPUT} />
                {SCHEME_COLOURS.map(({ key, label }) => (
                  <div key={key} className="flex items-center justify-between gap-3">
                    <span className={LABEL}>{label}</span>
                    <ColorPicker value={x[key] as string} onChange={(hex) => set(x.id, { [key]: hex })} ariaLabel={`${label} of ${x.name}`} />
                  </div>
                ))}
                {problems.map((p) => (
                  <p key={p} className="rounded-lg bg-warning-bg px-3 py-2 text-[13px] text-warning-text max-md:text-sm">
                    {p}
                  </p>
                ))}
                <div className="flex justify-end gap-1">
                  <button type="button" className={ICON_BUTTON} aria-label={`Copy ${x.name}`} onClick={() => add(x)}>
                    <Copy className="size-4" />
                  </button>
                  {i > 0 && (
                    <button type="button" className={ICON_BUTTON} aria-label={`Delete ${x.name}`} onClick={() => onChange(value.filter((y) => y.id !== x.id))}>
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => add({ ...value[0], name: `Set ${value.length + 1}` })}
        className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-border text-[13px] font-semibold text-accent-text hover:border-accent hover:bg-accent-tint max-md:h-12 max-md:text-[15px] dark:border-white/20 dark:hover:bg-accent/15"
      >
        <Plus className="size-4" aria-hidden />
        Add a colour set
      </button>
    </div>
  );
}
