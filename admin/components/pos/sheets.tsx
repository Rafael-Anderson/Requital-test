"use client";

import { useEffect, useState } from "react";
import { Minus, Plus, Search, UserPlus, UserRound } from "lucide-react";
import Money from "@/components/Money";
import Sheet from "@/components/ui/Sheet";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, chosen, typedNumber } from "@/components/pos/parts";
import { pos } from "@/lib/api";
import type { Bill } from "@/lib/till";
import type { PosPerson, PosProduct, PosStart, PosVariant } from "@/lib/pos-types";

export function Stepper({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  const key = "flex size-14 cursor-pointer items-center justify-center rounded-[14px] bg-accent-tint text-accent-text transition-transform active:scale-95 disabled:opacity-40 dark:bg-accent/20 dark:text-brand-mint";
  return (
    <div className="flex items-center justify-between gap-3">
      <button type="button" aria-label="One less" disabled={value <= min} onClick={() => onChange(value - 1)} className={key}>
        <Minus className="size-6" aria-hidden="true" />
      </button>
      <span className={`min-w-16 text-center text-3xl font-extrabold tabular-nums ${TITLE}`} aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label="One more" onClick={() => onChange(value + 1)} className={key}>
        <Plus className="size-6" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Size or colour, how many, and a note, before it goes on the bill. */
export function OptionsSheet({ product, currency, onAdd, onClose }: { product: PosProduct; currency: string; onAdd: (variant: PosVariant | null, quantity: number, note: string) => void; onClose: () => void }) {
  const [variant, setVariant] = useState<PosVariant | null>(product.variants.length === 1 ? product.variants[0] : null);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const price = variant?.price ?? (product.variants.length ? null : product.price);
  const ready = !product.variants.length || variant;
  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      footer={
        <button type="button" disabled={!ready} onClick={() => onAdd(variant, quantity, note.trim())} className={MAIN}>
          {ready ? (
            <>
              Add {price !== null && <Money amount={Number(price) * quantity} currency={currency} />}
            </>
          ) : (
            "Choose an option"
          )}
        </button>
      }
    >
      <div className="space-y-4 px-1">
        {product.variants.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {product.variants.map((v) => (
              <button key={v.id} type="button" aria-pressed={variant?.id === v.id} onClick={() => setVariant(v)} className={`${CHOICE} ${chosen(variant?.id === v.id)} py-2.5 text-start`}>
                <span className="block leading-tight">{v.label}</span>
                <span className="mt-0.5 block text-[15px] font-medium tabular-nums opacity-80">
                  <Money amount={v.price} currency={currency} />
                  {v.stock !== null && v.stock <= 5 && <span className="ms-2">{v.stock <= 0 ? "Out of stock" : `${v.stock} left`}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
        <Stepper value={quantity} onChange={setQuantity} />
        <label className="block">
          <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>Note</span>
          <input value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} placeholder="For example: red ribbon" className={FIELD} />
        </label>
      </div>
    </Sheet>
  );
}

export function CustomItemSheet({ currency, onAdd, onClose }: { currency: string; onAdd: (name: string, price: number) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const n = typedNumber(price);
  return (
    <Sheet
      title="Something else"
      subtitle="An item that is not in your products. Stock is not counted for it."
      onClose={onClose}
      footer={
        <button type="button" disabled={!name.trim() || n === null} onClick={() => onAdd(name.trim(), n!)} className={MAIN}>
          Add to the bill
        </button>
      }
    >
      <div className="space-y-3 px-1">
        <input aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Name on the receipt" className={FIELD} />
        <input aria-label={`Price in ${currency}`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={`Price in ${currency}`} className={FIELD} />
      </div>
    </Sheet>
  );
}

const WAIT_MS = 250;
export function CustomerSheet({ now, offline, onPick, onClose }: { now: PosPerson | null; offline: boolean; onPick: (p: PosPerson | null) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; list: PosPerson[]; failed?: boolean }>({ q: "", list: [] });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      pos
        .customers(q)
        .then((list) => live && setFound({ q, list }))
        .catch(() => live && setFound({ q, list: [], failed: true }));
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  const startNew = () => {
    if (/^[+\d][\d\s-]*$/.test(q)) setPhone(q);
    else setName(q);
    setAdding(true);
  };
  if (adding)
    return (
      <Sheet
        title="New customer"
        onClose={onClose}
        footer={
          <button type="button" disabled={!name.trim() || !/^\+?\d[\d\s-]{5,19}$/.test(phone.trim())} onClick={() => onPick({ id: 0, name: name.trim(), phone: phone.trim() })} className={MAIN}>
            Add to the bill
          </button>
        }
      >
        <div className="space-y-3 px-1">
          <input aria-label="Name" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Name" className={FIELD} />
          <input aria-label="Phone number" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone, for example 050 123 4567" className={FIELD} />
          <p className={`text-[15px] ${SOFT}`}>Somebody with this phone number is not added twice. This does not sign them up for marketing.</p>
        </div>
      </Sheet>
    );
  const list = found.q === q ? found.list : [];
  return (
    <Sheet title="Customer" onClose={onClose}>
      <div className="space-y-3 px-1 pb-4">
        {now && (
          <div className="flex items-center gap-3 rounded-[14px] bg-accent-tint px-4 py-3 dark:bg-accent/20">
            <UserRound className="size-6 shrink-0 text-accent-text dark:text-brand-mint" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className={`truncate text-base font-bold ${TITLE}`}>{now.name}</p>
              <p className={`text-[15px] ${SOFT}`}>{now.phone}</p>
            </div>
            <button type="button" onClick={() => onPick(null)} className="min-h-11 cursor-pointer px-2 text-[15px] font-semibold text-accent-text dark:text-brand-mint">
              Remove
            </button>
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input type="search" aria-label="Find a customer" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone" className={`${FIELD} ps-12`} />
        </div>
        {offline && <p className={`text-[15px] ${SOFT}`}>No internet: you can add a new customer, but not look one up.</p>}
        {found.q === q && found.failed && !offline && <p className={`text-[15px] ${SOFT}`}>The search did not answer. Try again in a moment.</p>}
        {list.length > 0 && (
          <ul className="divide-y divide-border dark:divide-white/10">
            {list.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onPick(c)} className="flex min-h-[60px] w-full cursor-pointer flex-col justify-center px-1 text-start">
                  <span className={`truncate text-base font-semibold ${TITLE}`}>{c.name}</span>
                  <span className={`text-[15px] tabular-nums ${SOFT}`}>{c.phone}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.length >= 2 && found.q === q && !found.failed && list.length === 0 && <p className={`text-[15px] ${SOFT}`}>Nobody found.</p>}
        <button type="button" onClick={startNew} className={PLAIN}>
          <UserPlus className="size-5" aria-hidden="true" />
          New customer
        </button>
      </div>
    </Sheet>
  );
}

type Given = Parameters<import("@/lib/till").Till["discount"]>[0];
export function DiscountSheet({ bill, can, currency, onGive, onClose }: { bill: Bill; can: PosStart["can"]; currency: string; onGive: (d: Given) => void; onClose: () => void }) {
  const max = can.discountMaxPercent;
  const staff = max !== 0;
  const [kind, setKind] = useState<"percent" | "fixed" | "code">(bill.discount?.kind ?? (staff ? "percent" : "code"));
  const [value, setValue] = useState(bill.discount?.value ?? "");
  const [reason, setReason] = useState(bill.discount?.reason ?? "");
  const [code, setCode] = useState(bill.discount?.code ?? "");
  const n = typedNumber(value);
  const kinds = [...(staff ? ([["percent", "Percent"], ["fixed", "Amount"]] as const) : []), ["code", "Code"] as const];
  const ready = kind === "code" ? !!code.trim() : !!n && !!reason.trim() && (kind === "fixed" || n <= (max ?? 100));
  return (
    <Sheet
      title="Discount"
      subtitle={max ? `You can give up to ${max}%.` : staff ? undefined : "A manager can give other discounts."}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          <button type="button" disabled={!ready} onClick={() => onGive(kind === "code" ? { kind, code: code.trim() } : { kind, value: n!, reason: reason.trim() })} className={MAIN}>
            Use this discount
          </button>
          {bill.discount && (
            <button type="button" onClick={() => onGive(null)} className={PLAIN}>
              Take the discount off
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-3 px-1">
        {kinds.length > 1 && (
          <div className="grid grid-cols-3 gap-2">
            {kinds.map(([k, label]) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`${CHOICE} ${chosen(kind === k)}`}>
                {label}
              </button>
            ))}
          </div>
        )}
        {kind === "code" ? (
          <input aria-label="Discount code" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Discount code" className={FIELD} />
        ) : (
          <>
            {kind === "percent" && (
              <div className="grid grid-cols-4 gap-2">
                {[5, 10, 15, 20].map((p) => (
                  <button key={p} type="button" disabled={max !== null && p > max} aria-pressed={n === p} onClick={() => setValue(String(p))} className={`${CHOICE} ${chosen(n === p)} px-1 tabular-nums disabled:opacity-35`}>
                    {p}%
                  </button>
                ))}
              </div>
            )}
            <input aria-label={kind === "percent" ? "Percent" : `Amount in ${currency}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "percent" ? "Percent" : `Amount in ${currency}`} className={FIELD} />
            <input aria-label="Reason" value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} placeholder="Reason, for example: regular customer" className={FIELD} />
          </>
        )}
      </div>
    </Sheet>
  );
}

export function NoteSheet({ name, note, onSave, onClose }: { name: string; note: string; onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(note);
  return (
    <Sheet
      title="Note"
      subtitle={name}
      onClose={onClose}
      footer={
        <button type="button" onClick={() => onSave(text.trim())} className={MAIN}>
          Save
        </button>
      }
    >
      <div className="px-1">
        <textarea aria-label="Note" rows={3} maxLength={255} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: no nuts, red ribbon" className={`${FIELD} h-auto py-3`} />
      </div>
    </Sheet>
  );
}
