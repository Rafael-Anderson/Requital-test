"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Search } from "lucide-react";
import { listProductsPage } from "@/lib/api";
import { meaningfulVariantLabel } from "@/lib/variant-label";
import type { Product } from "@/lib/types";
import Money from "@/components/Money";
import Thumbnail from "@/components/ui/Thumbnail";

export interface Picked {
  productId: number;
  variantId: number | null;
  name: string;
  variantLabel: string | null;
  photo: string | null;
  taxable: boolean;
}
interface Choice extends Picked {
  price: string;
}

const choicesOf = (p: Product): Choice[] => {
  const base = { productId: p.id, name: p.name, photo: p.thumbnail ?? null, taxable: p.chargeTax !== false };
  return p.hasVariants
    ? p.variants.map((v) => ({ ...base, variantId: v.id, variantLabel: meaningfulVariantLabel(p.name, v.label), photo: v.imageUrl ?? base.photo, price: v.price ?? p.price }))
    : [{ ...base, variantId: null, variantLabel: null, price: p.price }];
};

// Type, arrows and Enter: a product goes on the list without leaving the keyboard. Every
// option of a product is its own row, so there is no second question.
export default function ProductSearch({ onPick, outletId, currency }: { onPick: (p: Picked) => void; outletId?: number; currency: string | null }) {
  const id = useId();
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ q: string; list: Choice[]; failed?: boolean }>({ q: "", list: [] });
  const [at, setAt] = useState(0);
  const q = text.trim();
  useEffect(() => {
    if (!q) return;
    let live = true;
    const t = setTimeout(() => {
      listProductsPage({ page: 1, pageSize: 10, search: q, outletId })
        .then((r) => {
          if (!live) return;
          setFound({ q, list: r.data.filter((p) => !p.isGiftCard).flatMap(choicesOf).slice(0, 24) });
          setAt(0);
        })
        .catch(() => live && setFound({ q, list: [], failed: true }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, outletId]);
  const open = !!q && found.q === q;

  function take(c: Choice | undefined) {
    if (!c) return;
    onPick({ productId: c.productId, variantId: c.variantId, name: c.name, variantLabel: c.variantLabel, photo: c.photo, taxable: c.taxable });
    setText("");
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => Math.max(0, Math.min(found.list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (open) take(found.list[at]);
    } else if (e.key === "Escape") setText("");
  }
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
        Add one of your products
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}l`}
          aria-autocomplete="list"
          aria-activedescendant={open && found.list[at] ? `${id}-${at}` : undefined}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Type a name or code"
          className="h-10 w-full rounded-[10px] border border-border bg-surface ps-9 pe-3 text-sm outline-none placeholder:text-text-faint focus:border-accent focus:ring-[3px] focus:ring-accent/20 max-md:h-12 max-md:text-base dark:border-white/15 dark:bg-zinc-900"
        />
      </div>
      {open && (
        <ul id={`${id}l`} role="listbox" aria-label="Products" className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-lg dark:border-white/15 dark:bg-zinc-900">
          {found.list.length === 0 && <li className="px-3 py-3 text-sm text-text-muted">{found.failed ? "The search did not answer. Try again." : "No product found. You can type it in below."}</li>}
          {found.list.map((c, i) => (
            <li
              key={`${c.productId}-${c.variantId}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerEnter={() => setAt(i)}
              onClick={() => take(c)}
              className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm ${i === at ? "bg-accent-tint dark:bg-accent/20" : ""}`}
            >
              <Thumbnail src={c.photo} size="size-9" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">{c.name}</span>
                {c.variantLabel && <span className="block truncate text-text-muted dark:text-zinc-400">{c.variantLabel}</span>}
              </span>
              <span className="shrink-0 tabular-nums">
                <Money amount={c.price} currency={currency} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
