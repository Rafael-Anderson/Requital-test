"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import Checkbox from "@/components/ui/Checkbox";
import Select from "@/components/ui/Select";
import {
  ORDER_SOURCES,
  udoraShopTag,
  type OrderListSort,
  type OrderSource,
} from "@/lib/order-sources";
import type { UdoraFilterShop } from "@/lib/types";

export interface SourceFilterChange {
  sources: OrderSource[];
  sort: OrderListSort;
  udoraShops: number[];
}

// Source filter (All, or any set of registry sources; every source is listed
// even with no orders yet), with the shop's linked Udora shops as sub-options
// of Udora, and the Sort choice, for the orders board and the order history.
// The pages keep all of it in the URL (lib/order-sources.ts).
export default function OrderSourceControls({
  sources,
  sort,
  onChange,
  udoraShopOptions = [],
  udoraShops = [],
  tillOn = false,
}: {
  sources: readonly OrderSource[];
  sort: OrderListSort;
  onChange: (next: SourceFilterChange) => void;
  udoraShopOptions?: readonly UdoraFilterShop[];
  udoraShops?: readonly number[];
  tillOn?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const all = sources.length === 0;
  // A shop without the till has no till sales to look for.
  const offered = ORDER_SOURCES.filter((s) => s.key !== "pos" || tillOn || sources.includes("pos"));

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const shops = [...udoraShops];
  function toggle(key: OrderSource) {
    const next = sources.includes(key) ? sources.filter((k) => k !== key) : [...sources, key];
    // Unticking Udora also drops its shop sub-filter.
    const nextShops = key === "udora" && sources.includes(key) ? [] : shops;
    // Every source ticked is the same as All.
    onChange({ sources: next.length === offered.length ? [] : next, sort, udoraShops: nextShops });
  }

  function toggleShop(id: number) {
    const nextShops = shops.includes(id) ? shops.filter((x) => x !== id) : [...shops, id];
    // A Udora shop picked while other sources are filtered keeps Udora in.
    const nextSources = sources.length && !sources.includes("udora") ? [...sources, "udora" as OrderSource] : [...sources];
    onChange({ sources: nextSources.length === offered.length ? [] : nextSources, sort, udoraShops: nextShops });
  }

  const shopLabel = (id: number) => udoraShopOptions.find((s) => s.udoraShopId === id)?.name ?? `Udora shop ${id}`;
  const summary =
    all && shops.length === 0
      ? "All"
      : shops.length > 0 && (all || (sources.length === 1 && sources[0] === "udora"))
        ? shops.length === 1
          ? udoraShopTag(shopLabel(shops[0]))
          : `${shops.length} Udora shops`
        : sources.length === 1
          ? ORDER_SOURCES.find((s) => s.key === sources[0])?.label
          : `${sources.length} selected`;

  return (
    <div className="flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch" data-testid="order-source-controls">
      <div className="relative" ref={rootRef}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={listId}
          className="inline-flex max-md:w-full h-9 items-center gap-1.5 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 text-sm outline-none cursor-pointer focus:border-accent focus:ring-[3px] focus:ring-accent/20"
        >
          <span className="text-text-muted">Source:</span>
          <span className="font-medium text-text-primary dark:text-zinc-100">{summary}</span>
          <ChevronDown className="size-4 text-text-faint max-md:ms-auto" aria-hidden="true" />
        </button>
        {open && (
          <div
            id={listId}
            role="group"
            aria-label="Filter by source"
            className="popover-in max-md:static max-md:w-full max-md:shadow-none absolute start-0 top-full z-50 mt-1.5 min-w-48 rounded-[10px] border border-border dark:border-white/10 bg-surface dark:bg-zinc-900 py-1 shadow-lg shadow-black/10"
          >
            <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-black/5 dark:hover:bg-white/10">
              <Checkbox
                aria-label="All"
                checked={all && shops.length === 0}
                onChange={() => onChange({ sources: [], sort, udoraShops: [] })}
              />
              <span>All</span>
            </label>
            <div className="my-1 border-t border-border dark:border-white/10" />
            {offered.map((s) => (
              <div key={s.key}>
                <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-black/5 dark:hover:bg-white/10">
                  <Checkbox aria-label={s.label} checked={sources.includes(s.key)} onChange={() => toggle(s.key)} />
                  <span>{s.label}</span>
                </label>
                {s.key === "udora" &&
                  udoraShopOptions.map((u) => (
                    <label
                      key={u.udoraShopId}
                      data-testid="udora-shop-option"
                      className="flex items-center gap-2 py-1.5 ps-9 pe-3 text-sm cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Checkbox
                        aria-label={udoraShopTag(u.name)}
                        checked={shops.includes(u.udoraShopId)}
                        onChange={() => toggleShop(u.udoraShopId)}
                      />
                      <span className="max-w-[14rem] truncate" title={u.name}>
                        {u.name}
                      </span>
                    </label>
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="w-44 max-md:w-full">
        <Select
          aria-label="Sort orders"
          value={sort}
          onChange={(e) => onChange({ sources: [...sources], sort: e.target.value as OrderListSort, udoraShops: shops })}
        >
          <option value="newest">Sort: Newest first</option>
          <option value="source">Sort: Source</option>
        </Select>
      </div>
    </div>
  );
}
