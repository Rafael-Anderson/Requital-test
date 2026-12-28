"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, ShoppingBag, Trash2, Utensils } from "lucide-react";
import StoreImage from "@/components/StoreImage";
import { addLine, fromPrice, totalOf, type GuestLine, type GuestMenuData, type GuestProduct } from "@/lib/guest";
import { tn, useT } from "@/lib/i18n";
import ItemPanel from "./ItemPanel";
import { BIG, Count, FAINT, Panel, Price, TINT } from "./parts";

const NO_CATEGORY = 0;

function Photo({ src, food, className, sizes, eager }: { src: string | null; food: boolean; className: string; sizes: string; eager: boolean }) {
  const [broken, setBroken] = useState(false);
  return src && !broken ? (
    <StoreImage src={src} alt="" sizes={sizes} maxWidth={360} eager={eager} onError={() => setBroken(true)} className={`${className} object-cover`} />
  ) : (
    <span className={`flex items-center justify-center ${className} ${TINT}`} aria-hidden="true">
      {food ? <Utensils className="size-8 opacity-40" strokeWidth={1.5} /> : <ShoppingBag className="size-8 opacity-40" strokeWidth={1.5} />}
    </span>
  );
}

/** The menu as a guest sees it: rows on a phone at the table, big tiles at the kiosk. */
export default function GuestMenu({ menu, kiosk = false, ordering, header, lines, onLines, onSend, sending, sendLabel }: { menu: GuestMenuData; kiosk?: boolean; ordering: boolean; header: ReactNode; lines: GuestLine[]; onLines: (l: GuestLine[]) => void; onSend: () => void; sending: boolean; sendLabel: string }) {
  const t = useT();
  const [item, setItem] = useState<GuestProduct | null>(null);
  const [basket, setBasket] = useState(false);
  const sections = [...menu.categories.map((c) => ({ ...c, products: menu.products.filter((p) => p.categories.includes(c.id)) })), { id: NO_CATEGORY, name: t("More"), products: menu.products.filter((p) => !menu.categories.some((c) => p.categories.includes(c.id))) }].filter((s) => s.products.length);
  const [at, setAt] = useState<number | null>(null);
  const now = sections.find((s) => s.id === at) ?? sections[0];
  const [jump, setJump] = useState(false);
  const units = lines.reduce((n, l) => n + l.quantity, 0);
  const total = totalOf(lines, menu.currency);

  // On a phone the bar names the section in view.
  useEffect(() => {
    if (kiosk) return;
    const seen = new IntersectionObserver(
      (all) => {
        const top = all.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setAt(Number((top.target as HTMLElement).dataset.section));
      },
      { rootMargin: "-150px 0px -60% 0px" },
    );
    document.querySelectorAll("[data-section]").forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, [kiosk, menu]);

  function add(line: GuestLine) {
    onLines(addLine(lines, line));
    setItem(null);
  }
  const notes = [!menu.taxInclusive && t("Tax is added to these prices."), !kiosk && menu.serviceChargePercent > 0 && t("A service charge of {n}% is added.", { n: menu.serviceChargePercent })].filter(Boolean).join(" ");
  const price = (p: GuestProduct) => {
    const { price: low, more } = fromPrice(p);
    if (p.soldOut || low === null) return <span className={FAINT}>{t("Sold out")}</span>;
    return (
      <span className="font-bold">
        {more && <span className={`font-medium ${FAINT}`}>{t("from")} </span>}
        <Price amount={low} currency={menu.currency} />
        {!p.variants.length && p.wasPrice && (
          <s className={`ms-2 text-sm font-normal ${FAINT}`}>
            <Price amount={p.wasPrice} currency={menu.currency} />
          </s>
        )}
      </span>
    );
  };
  const picture = (p: GuestProduct, box: string, sizes: string, eager: boolean) => <Photo src={p.image} food={!kiosk || !!menu.eatHere} className={`${box} ${p.soldOut ? "opacity-45" : ""}`} sizes={sizes} eager={eager} />;
  const inBasket = (p: GuestProduct) => lines.filter((l) => l.productId === p.id).reduce((n, l) => n + l.quantity, 0);
  const badge = (p: GuestProduct) =>
    inBasket(p) > 0 && <span className="absolute end-2 top-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-button px-2 text-base font-bold tabular-nums text-button-foreground">{inBasket(p)}</span>;

  const bar = ordering && units > 0 && (
    <button type="button" onClick={() => setBasket(true)} className={`${BIG} justify-between`} data-testid="guest-basket">
      <span>
        {t("Your order")} ({units})
      </span>
      <Price amount={total} currency={menu.currency} />
    </button>
  );

  return (
    <div className={kiosk ? "flex h-dvh flex-col overflow-hidden" : "mx-auto flex min-h-dvh max-w-2xl flex-col"}>
      {header}
      {!sections.length && <p className={`px-6 py-16 text-center text-lg ${FAINT}`}>{t("There is nothing on the menu now. Please ask the staff.")}</p>}
      {kiosk ? (
        <div className="flex min-h-0 flex-1">
          <nav aria-label={t("Categories")} className="w-28 shrink-0 space-y-1 overflow-y-auto border-e border-stroke p-2 md:w-52 md:p-3">
            {sections.map((s) => (
              <button key={s.id} type="button" aria-current={s === now} onClick={() => setAt(s.id)} className={`flex min-h-16 w-full cursor-pointer items-center rounded-2xl px-3 py-2 text-start text-base font-bold leading-tight md:text-lg ${s === now ? "bg-button text-button-foreground" : ""}`}>
                <span className="min-w-0 break-words">{s.name}</span>
              </button>
            ))}
          </nav>
          <section key={now?.id} aria-label={now?.name} className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-5">
            <h2 className="mb-3 text-2xl font-bold md:mb-4 md:text-3xl">{now?.name}</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3 md:gap-4">
              {now?.products.map((p, i) => (
                <button key={p.id} type="button" onClick={() => setItem(p)} className="relative flex cursor-pointer flex-col overflow-hidden rounded-3xl border border-stroke bg-background text-start transition-transform active:scale-[0.98]" data-testid="guest-item">
                  {picture(p, "aspect-[4/3] w-full", "(min-width: 768px) 260px, 60vw", i < 6)}
                  {badge(p)}
                  <span className="flex flex-1 flex-col justify-between gap-1 p-3.5">
                    <span className="line-clamp-2 text-lg font-bold leading-tight">{p.name}</span>
                    <span className="text-lg">{price(p)}</span>
                  </span>
                </button>
              ))}
            </div>
            {notes && <p className={`py-6 text-[15px] ${FAINT}`}>{notes}</p>}
          </section>
        </div>
      ) : (
        <>
          {sections.length > 1 && (
            <div className="sticky top-0 z-10 border-b border-stroke bg-background px-4 py-2">
              <button type="button" onClick={() => setJump(true)} aria-haspopup="dialog" className={`flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-2xl px-4 text-start text-lg font-bold ${TINT}`}>
                <span className="truncate">{now?.name}</span>
                <span className="flex shrink-0 items-center gap-1 text-base font-semibold">
                  {t("Categories")}
                  <ChevronDown className="size-5" aria-hidden="true" />
                </span>
              </button>
            </div>
          )}
          <div className="flex-1 px-4">
            {sections.map((s, k) => (
              <section key={s.id} data-section={s.id} aria-labelledby={`menu-${s.id}`} className="scroll-mt-14 pt-6">
                <h2 id={`menu-${s.id}`} className="mb-1 text-xl font-bold">
                  {s.name}
                </h2>
                <ul className="divide-y divide-stroke">
                  {s.products.map((p, i) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => setItem(p)} className="flex w-full cursor-pointer items-center gap-4 py-4 text-start" data-testid="guest-item">
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="block text-lg font-bold leading-tight">{p.name}</span>
                          {p.about && <span className={`line-clamp-2 text-[15px] leading-snug ${FAINT}`}>{p.about}</span>}
                          <span className="block text-base">{price(p)}</span>
                        </span>
                        <span className="relative shrink-0">
                          {picture(p, "size-24 rounded-2xl", "96px", k === 0 && i < 6)}
                          {badge(p)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {notes && <p className={`py-6 text-[15px] ${FAINT}`}>{notes}</p>}
          </div>
        </>
      )}
      {bar && <div className={`shrink-0 border-t border-stroke bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 ${kiosk ? "md:px-5" : "sticky bottom-0 z-10"}`}>{bar}</div>}

      {item && <ItemPanel key={item.id} product={item} menu={menu} ordering={ordering} onAdd={add} onClose={() => setItem(null)} />}
      {basket && units > 0 && (
        <Panel
          title={t("Your order")}
          onClose={() => setBasket(false)}
          footer={
            <div className="space-y-3">
              <p className="flex items-baseline justify-between text-lg font-bold">
                <span>{t("Total")}</span>
                <Price amount={total} currency={menu.currency} />
              </p>
              {notes && <p className={`text-[15px] ${FAINT}`}>{notes}</p>}
              <button type="button" disabled={sending} onClick={onSend} className={BIG}>
                {sendLabel}
              </button>
            </div>
          }
        >
          <ul className="divide-y divide-stroke" aria-label={tn(units, "1 item", "{n} items", t)}>
            {lines.map((l) => (
              <li key={l.key} className="space-y-3 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold leading-tight">{l.name}</p>
                    {l.about.map((a) => (
                      <p key={a} className={`text-[15px] ${FAINT}`}>
                        {a}
                      </p>
                    ))}
                    {l.note && <p className="text-[15px] italic">{l.note}</p>}
                  </div>
                  <span className="shrink-0 text-lg font-bold">
                    <Price amount={totalOf([l], menu.currency)} currency={menu.currency} />
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <Count value={l.quantity} label={l.name} onChange={(quantity) => onLines(lines.map((x) => (x === l ? { ...l, quantity } : x)))} />
                  <button
                    type="button"
                    aria-label={t("Remove {name}", { name: l.name })}
                    onClick={() => {
                      const left = lines.filter((x) => x !== l);
                      onLines(left);
                      if (!left.length) setBasket(false);
                    }}
                    className="flex size-13 cursor-pointer items-center justify-center rounded-2xl"
                  >
                    <Trash2 className="size-6" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {jump && (
        <Panel title={t("Categories")} onClose={() => setJump(false)}>
          <ul className="divide-y divide-stroke">
            {sections.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s === now}
                  onClick={() => {
                    setJump(false);
                    setAt(s.id);
                    // After the panel has given the page its scrolling back.
                    setTimeout(() => document.querySelector(`[data-section="${s.id}"]`)?.scrollIntoView({ block: "start" }), 50);
                  }}
                  className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 text-start text-lg font-semibold"
                >
                  {s.name}
                  {s === now && <Check className="size-5 shrink-0" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
