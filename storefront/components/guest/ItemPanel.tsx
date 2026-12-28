"use client";

import { useState } from "react";
import { Check, Minus } from "lucide-react";
import StoreImage from "@/components/StoreImage";
import { addUp, guestKey, type GuestLine, type GuestMenuData, type GuestProduct } from "@/lib/guest";
import { tn, useT } from "@/lib/i18n";
import { BIG, Count, FAINT, INPUT, Panel, Price } from "./parts";

/** One dish: its sizes, its questions, a note, how many. */
export default function ItemPanel({ product: p, menu, ordering, onAdd, onClose }: { product: GuestProduct; menu: GuestMenuData; ordering: boolean; onAdd: (line: GuestLine) => void; onClose: () => void }) {
  const t = useT();
  const groups = p.choices.flatMap((id) => menu.choices.find((g) => g.id === id) ?? []);
  const [variant, setVariant] = useState(() => (p.variants.length === 1 && !p.variants[0].soldOut ? p.variants[0].id : null));
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [note, setNote] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [broken, setBroken] = useState(false);
  const v = p.variants.find((x) => x.id === variant);
  const count = (g: (typeof groups)[number]) => g.choices.reduce((n, c) => n + (picked[c.id] ?? 0), 0);
  const open = groups.find((g) => count(g) < g.min);
  const missing = (p.variants.length > 0 && !v) || !!open;
  const picks = groups.flatMap((g) => g.choices.filter((c) => picked[c.id]).map((c) => ({ ...c, quantity: picked[c.id] })));
  const base = v?.price ?? p.price;
  const each = base === null ? null : addUp([{ price: base, quantity: 1 }, ...picks], menu.currency);

  function tap(g: (typeof groups)[number], id: number) {
    if (g.max === 1) return setPicked({ ...picked, ...Object.fromEntries(g.choices.map((c) => [c.id, 0])), [id]: picked[id] && !g.min ? 0 : 1 });
    if (count(g) < g.max) setPicked({ ...picked, [id]: (picked[id] ?? 0) + 1 });
  }
  const row = (on: boolean) => `flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-2 text-start text-base font-semibold disabled:opacity-45 ${on ? "border-foreground" : "border-stroke"}`;
  const mark = (on: boolean) => (
    <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-foreground bg-foreground text-background" : "border-stroke"}`}>
      {on && <Check className="size-4" strokeWidth={3} />}
    </span>
  );

  return (
    <Panel
      title={p.name}
      onClose={onClose}
      footer={
        ordering && !p.soldOut ? (
          <div className="flex items-center gap-3 max-[374px]:flex-col">
            <Count value={quantity} onChange={setQuantity} label={t("How many?")} />
            <button
              type="button"
              disabled={missing || each === null}
              onClick={() =>
                onAdd({
                  key: guestKey(),
                  productId: p.id,
                  ...(v && { variantId: v.id }),
                  name: p.name,
                  about: [v?.label, ...picks.map((c) => (c.quantity > 1 ? `${c.quantity} x ${c.name}` : c.name))].filter((x): x is string => !!x),
                  picks: picks.map(({ id, quantity: n }) => ({ id, quantity: n })),
                  ...(note.trim() && { note: note.trim() }),
                  each: each!,
                  quantity,
                })
              }
              className={`${BIG} min-w-0 flex-1 !px-3`}
            >
              <span>{t("Add")}</span>
              {each !== null && <Price amount={addUp([{ price: each, quantity }], menu.currency)} currency={menu.currency} />}
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {p.image && !broken && <StoreImage src={p.image} alt="" sizes="(min-width: 768px) 536px, 100vw" maxWidth={536} onError={() => setBroken(true)} className="aspect-[16/10] w-full rounded-2xl object-cover" />}
        {p.about && <p className={`text-base ${FAINT}`}>{p.about}</p>}
        {p.soldOut && <p className="text-base font-bold">{t("Sold out")}</p>}
        {!p.variants.length && p.price !== null && (
          <p className="text-lg font-bold">
            <Price amount={p.price} currency={menu.currency} />
          </p>
        )}
        {p.variants.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-base font-bold">{t("Choose one")}</legend>
            <div className="space-y-2">
              {p.variants.map((x) => (
                <button key={x.id} type="button" aria-pressed={variant === x.id} disabled={x.soldOut} onClick={() => setVariant(x.id)} className={row(variant === x.id)}>
                  {mark(variant === x.id)}
                  <span className="min-w-0 flex-1">{x.label}</span>
                  {x.soldOut ? <span className="text-sm">{t("Sold out")}</span> : <Price amount={x.price} currency={menu.currency} />}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="text-base font-bold">{g.name}</legend>
            <p className={`mb-2 text-[15px] ${FAINT}`}>
              {g.min === 0 ? tn(g.max, "Choose 1 if you like", "Choose up to {n} if you like", t) : g.min === g.max ? g.min === 1 ? t("Choose one") : t("Choose {n}", { n: g.min }) : t("Choose {min} to {max}", { min: g.min, max: g.max })}
            </p>
            <div className="space-y-2">
              {g.choices.map((c) => {
                const n = picked[c.id] ?? 0;
                return (
                  <div key={c.id} className="flex items-center gap-2">
                    <button type="button" aria-pressed={n > 0} disabled={!n && g.max > 1 && count(g) >= g.max} onClick={() => tap(g, c.id)} className={row(n > 0)}>
                      {n > 1 ? <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-bold tabular-nums text-background">{n}</span> : mark(n > 0)}
                      <span className="min-w-0 flex-1">{c.name}</span>
                      {Number(c.price) > 0 && (
                        <span className="flex items-center gap-0.5" dir="ltr">
                          +<Price amount={c.price} currency={menu.currency} />
                        </span>
                      )}
                    </button>
                    {g.max > 1 && n > 0 && (
                      <button type="button" aria-label={t("One less {name}", { name: c.name })} onClick={() => setPicked({ ...picked, [c.id]: n - 1 })} className="flex size-13 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-stroke">
                        <Minus className="size-5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
        {ordering && !p.soldOut && (
          <label className="block">
            <span className="mb-2 block text-base font-bold">{t("A note for the kitchen, if you like")}</span>
            <input value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} className={INPUT} placeholder={t("For example: no onions")} />
          </label>
        )}
      </div>
    </Panel>
  );
}
