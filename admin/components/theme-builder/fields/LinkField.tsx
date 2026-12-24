"use client";

import { useState } from "react";
import { ChevronDown, Link2, Search } from "lucide-react";
import { usePhone } from "@/lib/usePhone";
import { TEXT_INPUT } from "./styles";
import DropdownMenu from "@/components/ui/DropdownMenu";
import { useBrands, useCollections, useProducts } from "@/lib/theme/shop-data";

const PAGES = [
  { url: "/", label: "Home page" },
  { url: "/cart", label: "Cart" },
  { url: "/orders/track", label: "Track an order" },
  { url: "/account", label: "My account" },
  { url: "/account/wishlist", label: "Saved products" },
  { url: "/policies/terms", label: "Terms" },
  { url: "/policies/privacy", label: "Privacy" },
  { url: "/policies/refund", label: "Refunds" },
  { url: "/policies/shipping", label: "Delivery" },
  { url: "/policies/payment", label: "Payment" },
];

/** Where a button or a photo goes: a page of the shop, a collection, a product, or any address. */
export default function LinkField({ value, onChange, label, placeholder }: { value: string | undefined; onChange: (url: string | undefined) => void; label: string; placeholder?: string }) {
  const collections = useCollections();
  const products = useProducts();
  const brands = useBrands();
  const phone = usePhone();
  const [query, setQuery] = useState("");

  const groups = [
    { name: "Pages", items: PAGES },
    { name: "Collections", items: collections.map((c) => ({ url: `/collections/${c.slug}`, label: c.name })) },
    { name: "Products", items: products.map((p) => ({ url: `/products/${p.slug}`, label: p.name })) },
    { name: "Brands", items: brands.map((b) => ({ url: `/brands/${b.id}`, label: b.name })) },
  ];
  const known = groups.flatMap((g) => g.items).find((x) => x.url === value);
  const q = query.trim().toLowerCase();
  const custom = !!q && /[./#:@]/.test(q);

  return (
    <div className="[&>div]:block">
    <DropdownMenu
      align="left"
      title={label}
      panelClassName="w-72 max-h-96 overflow-y-auto p-1"
      trigger={({ toggle }) => (
        <button
          type="button"
          aria-label={`${label}: ${known?.label ?? value ?? placeholder ?? "Choose a page"}`}
          onClick={() => {
            setQuery("");
            toggle();
          }}
          className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] border border-border bg-surface px-3 text-start text-sm max-md:h-12 max-md:text-base dark:border-white/15 dark:bg-zinc-900"
        >
          <Link2 className="size-4 shrink-0 text-text-faint" aria-hidden />
          <span className={`min-w-0 flex-1 truncate ${value ? "" : "text-text-faint"}`}>{known?.label ?? (value || placeholder || "Choose a page")}</span>
          <ChevronDown className="size-4 shrink-0 text-text-faint" aria-hidden />
        </button>
      )}
    >
      {(close) => {
        const pick = (url: string | undefined) => {
          onChange(url);
          close();
        };
        const row = "flex w-full items-center rounded-lg px-3 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer";
        return (
          <div>
            <div className="relative p-1">
              <Search className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-text-faint" aria-hidden />
              <input autoFocus={!phone} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, or type an address" aria-label="Search pages or type an address" className={`${TEXT_INPUT} ps-9`} />
            </div>
            {custom && (
              <button type="button" className={row} onClick={() => pick(query.trim())}>
                <span className="truncate">Use “{query.trim()}”</span>
              </button>
            )}
            {value && !q && (
              <button type="button" className={`${row} text-text-muted`} onClick={() => pick(undefined)}>
                No link
              </button>
            )}
            {groups.map((g) => {
              const items = g.items.filter((x) => !q || x.label.toLowerCase().includes(q)).slice(0, q ? 20 : 8);
              if (!items.length) return null;
              return (
                <div key={g.name}>
                  <p className="px-3 pb-1 pt-3 text-xs font-medium text-text-muted">{g.name}</p>
                  {items.map((x) => (
                    <button key={x.url} type="button" onClick={() => pick(x.url)} className={`${row} ${x.url === value ? "font-semibold text-accent-text" : ""}`}>
                      <span className="truncate">{x.label}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        );
      }}
    </DropdownMenu>
    </div>
  );
}
