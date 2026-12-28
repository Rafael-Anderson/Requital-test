"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { getShopNames, type ShopAddress } from "@/lib/platform-api";

// Two shops can have the same name, so wherever a platform admin meets a shop its web
// address stands beside the name. Asked for once per shop, all names of a screen together.
const known = new Map<number, ShopAddress | null>();
const waiting = new Map<number, ((shop: ShopAddress | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

function ask(id: number, tell: (shop: ShopAddress | null) => void) {
  waiting.set(id, [...(waiting.get(id) ?? []), tell]);
  timer ??= setTimeout(() => {
    timer = null;
    const asked = new Map(waiting);
    waiting.clear();
    const ids = [...asked.keys()];
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      getShopNames({ ids: part })
        .then((shops) => {
          for (const one of part) known.set(one, shops.find((s) => s.id === one) ?? null);
        })
        .catch(() => undefined)
        .finally(() => part.forEach((one) => asked.get(one)?.forEach((t) => t(known.get(one) ?? null))));
    }
  }, 20);
}

export function useShopAddress(id: number | null | undefined): ShopAddress | null {
  const [shop, setShop] = useState<ShopAddress | null>(null);
  useEffect(() => {
    if (id == null) return;
    let live = true;
    const show = (s: ShopAddress | null) => {
      if (live) setShop(s);
    };
    const have = known.get(id);
    if (have !== undefined) queueMicrotask(() => show(have));
    else ask(id, show);
    return () => {
      live = false;
    };
  }, [id]);
  return id != null && shop?.id === id ? shop : null;
}

export default function ShopName({
  id,
  name,
  address,
  link = true,
  className = "font-semibold text-slate-100",
}: {
  id: number | null | undefined;
  // What the screen knows already; the rest is looked up.
  name?: string | null;
  address?: string | null;
  link?: boolean;
  className?: string;
}) {
  const shop = useShopAddress(name && address ? null : id);
  if (id == null) return <>-</>;
  const label = name ?? shop?.name ?? `Shop ${id}`;
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {link ? (
        <Link href={`/platform/shops/${id}`} className={`${className} hover:text-platform-accent`}>
          {label}
        </Link>
      ) : (
        <span className={className}>{label}</span>
      )}
      <span className="block text-xs text-slate-400" data-testid="shop-address">
        {address ?? shop?.address ?? " "}
      </span>
    </span>
  );
}

// Choose one shop by its name or web address.
export function ShopPicker({ value, onChange }: { value: number | null; onChange: (shopId: number | null) => void }) {
  const list = useId();
  const [text, setText] = useState("");
  const [found, setFound] = useState<ShopAddress[]>([]);
  const words = (s: ShopAddress) => `${s.name}, ${s.address}`;

  useEffect(() => {
    if (text.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      getShopNames({ q: text.trim() })
        .then((shops) => live && setFound(shops))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text]);

  const matches = value === null && text.trim().length >= 2 ? found : [];
  return (
    <div className="relative w-72 max-md:w-full">
      <input
        role="combobox"
        aria-label="Shop"
        aria-expanded={matches.length > 0}
        aria-controls={list}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (value !== null) onChange(null);
        }}
        placeholder="Shop name or web address"
        className="w-full rounded-lg border border-slate-700 bg-platform-surface px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-platform-accent focus:outline-none"
      />
      {matches.length > 0 && (
        <ul id={list} className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-slate-700 bg-platform-surface shadow-lg">
          {matches.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => {
                  setText(words(s));
                  onChange(s.id);
                }}
                className="block w-full px-3 py-2 text-start text-sm text-slate-100 hover:bg-slate-800"
              >
                {s.name}
                <span className="block text-xs text-slate-400">{s.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
