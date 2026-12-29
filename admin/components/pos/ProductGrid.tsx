"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Package, PackageSearch } from "lucide-react";
import Money from "@/components/Money";
import PhotoTile from "@/components/phone/PhotoTile";
import { SOFT, TITLE } from "@/components/phone/look";
import type { PosProduct } from "@/lib/pos-types";

// A cheap tablet draws a screenful at a time; more comes as somebody scrolls.
const PAGE = 60;

export const lowestPrice = (p: PosProduct) => (p.variants.length ? p.variants.reduce((min, v) => (Number(v.price) < Number(min) ? v.price : min), p.variants[0].price) : (p.price ?? "0"));

const Tile = memo(function Tile({ product, count, currency, onPick }: { product: PosProduct; count: number; currency: string; onPick: (p: PosProduct) => void }) {
  const samePrice = new Set(product.variants.map((v) => v.price)).size <= 1;
  const cheapest = product.variants.length ? product.variants.reduce((a, v) => (Number(v.price) < Number(a.price) ? v : a)) : product;
  const left = product.variants.length ? null : product.stock;
  return (
    <button
      type="button"
      onClick={() => onPick(product)}
      aria-label={`${product.name}${count ? `, ${count} on the bill` : ""}`}
      className={`relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-[18px] border bg-white text-start transition-[transform,border-color] duration-100 active:scale-[0.97] dark:bg-zinc-900 ${
        count ? "border-accent dark:border-brand-mint" : "border-border dark:border-white/10"
      }`}
    >
      <PhotoTile width={384} icon={Package} src={product.image} className="aspect-[4/3] w-full" />
      <span className="flex w-full flex-1 flex-col justify-between gap-1 p-2.5">
        <span className={`line-clamp-2 text-[15px] font-semibold leading-[1.25] ${TITLE}`}>{product.name}</span>
        <span className={`text-[15px] font-bold tabular-nums ${TITLE}`}>
          {!samePrice && <span className={`font-medium ${SOFT}`}>From </span>}
          <Money amount={lowestPrice(product)} currency={currency} />
          {cheapest.normal && (
            <s className={`ms-1.5 inline-block text-sm font-medium ${SOFT}`}>
              <Money amount={cheapest.normal} currency={currency} />
            </s>
          )}
        </span>
      </span>
      {count > 0 && <span className="absolute end-2 top-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-accent px-2 text-base font-bold tabular-nums text-white shadow-[0_0_0_3px_#fff] dark:shadow-[0_0_0_3px_#18181b]">{count}</span>}
      {left !== null && left <= 5 && (
        <span className={`absolute start-2 top-2 rounded-full px-2.5 py-1 text-xs font-bold ${left <= 0 ? "bg-danger-bg text-danger-text" : "bg-warning-bg text-warning-text"}`}>{left <= 0 ? "Out of stock" : `${left} left`}</span>
      )}
    </button>
  );
});

export default function ProductGrid({ products, counts, currency, onPick, empty }: { products: PosProduct[]; counts: Map<number, number>; currency: string; onPick: (p: PosProduct) => void; empty: string }) {
  const [shown, setShown] = useState({ list: products, n: PAGE });
  const end = useRef<HTMLDivElement>(null);
  const n = shown.list === products ? shown.n : PAGE;
  useEffect(() => {
    const el = end.current;
    if (!el || n >= products.length) return;
    const see = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown({ list: products, n: n + PAGE }), { rootMargin: "600px" });
    see.observe(el);
    return () => see.disconnect();
  }, [products, n]);

  if (!products.length)
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <PackageSearch className="size-10 text-text-faint" strokeWidth={1.5} aria-hidden="true" />
        <p className={`max-w-xs text-base ${SOFT}`}>{empty}</p>
      </div>
    );
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2.5 max-[400px]:grid-cols-2" data-testid="till-products">
        {products.slice(0, n).map((p) => (
          <Tile key={p.id} product={p} count={counts.get(p.id) ?? 0} currency={currency} onPick={onPick} />
        ))}
      </div>
      <div ref={end} aria-hidden="true" className="h-px" />
    </>
  );
}
