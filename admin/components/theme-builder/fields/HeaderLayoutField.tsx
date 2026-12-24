"use client";

import { HEADER_LAYOUTS, currentHeaderLayout } from "@/lib/theme/sections";
import type { ThemeConfig } from "@/lib/types";

/** Small drawings of the header layouts: logo dark, menu lines, icon dots. */
function Drawing({ layout }: { layout: string }) {
  const logo = <span className="h-2 w-5 rounded-sm bg-text-primary dark:bg-white" />;
  const menu = (
    <span className="flex gap-1">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1 w-3 rounded-full bg-text-faint" />
      ))}
    </span>
  );
  const icons = (
    <span className="flex gap-1">
      {[0, 1].map((i) => (
        <span key={i} className="size-1.5 rounded-full bg-accent" />
      ))}
    </span>
  );
  const row = "grid grid-cols-[1fr_auto_1fr] items-center";
  const end = (x: React.ReactNode) => <span className="justify-self-end">{x}</span>;
  return (
    <span className="flex h-12 flex-col justify-center gap-2 rounded-lg bg-page px-3 dark:bg-white/5" aria-hidden>
      {layout === "classic" && (
        <>
          <span className={row}>{logo}<span />{end(icons)}</span>
          {menu}
        </>
      )}
      {layout === "centered" && (
        <>
          <span className={row}><span />{logo}{end(icons)}</span>
          <span className="flex justify-center">{menu}</span>
        </>
      )}
      {layout === "one-line" && <span className={row}>{logo}{menu}{end(icons)}</span>}
      {layout === "split" && <span className={row}>{menu}{logo}{end(icons)}</span>}
      {layout === "contact" && (
        <>
          <span className="h-1 w-10 rounded-full bg-accent-mid" />
          <span className={row}>{logo}{menu}{end(icons)}</span>
        </>
      )}
    </span>
  );
}

export default function HeaderLayoutField({ config, onPick }: { config: ThemeConfig; onPick: (key: string) => void }) {
  const now = currentHeaderLayout(config);
  return (
    <div className="grid grid-cols-2 gap-2">
      {HEADER_LAYOUTS.map((l) => (
        <button
          key={l.key}
          type="button"
          aria-pressed={now === l.key}
          onClick={() => onPick(l.key)}
          className={`cursor-pointer rounded-xl border p-1.5 text-start transition-colors ${now === l.key ? "border-accent ring-1 ring-accent" : "border-border hover:border-accent-mid dark:border-white/15"}`}
        >
          <Drawing layout={l.key} />
          <span className="block px-1 pb-0.5 pt-1.5 text-xs font-medium leading-tight max-md:text-sm">{l.name}</span>
        </button>
      ))}
    </div>
  );
}
