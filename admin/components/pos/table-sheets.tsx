"use client";

import { useState, type ReactNode } from "react";
import { ArrowRightLeft, ChevronRight, Combine, Minus, Percent, Plus, Split, Trash2, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import Money from "@/components/Money";
import Sheet from "@/components/ui/Sheet";
import { MAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, chosen } from "@/components/pos/parts";
import { Stepper } from "@/components/pos/sheets";
import type { PosPlan } from "@/lib/pos-types";
import type { Bill } from "@/lib/till";

export const tableNames = (b: Pick<Bill, "tables">) => (b.tables.length ? `Table ${b.tables.map((t) => t.name).join(" + ")}` : "");

export function GuestsSheet({ title, start, action, busy, booked, onSave, onClose }: { title: string; booked?: ReactNode; start: number; action: string; busy: boolean; onSave: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState(start);
  return (
    <Sheet
      title={title}
      subtitle={booked ? "Who is here?" : "How many people?"}
      onClose={onClose}
      footer={
        <button type="button" disabled={busy} onClick={() => onSave(n)} className={MAIN}>
          {action}
        </button>
      }
    >
      <div className="space-y-4 px-1 pb-2">
        {booked}
        {booked && <p className={`text-[15px] font-semibold ${SOFT}`}>Or somebody without a booking</p>}
        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((k) => (
            <button key={k} type="button" aria-pressed={n === k} onClick={() => setN(k)} className={`${CHOICE} ${chosen(n === k)} min-h-[58px] text-xl tabular-nums`}>
              {k}
            </button>
          ))}
        </div>
        <Stepper value={n} onChange={(v) => setN(Math.min(500, v))} />
      </div>
    </Sheet>
  );
}

/** Two or more bills share a table after a split: which one? */
export function PickBillSheet({ title, bills, currency, onPick, onClose }: { title: string; bills: Bill[]; currency: string; onPick: (b: Bill) => void; onClose: () => void }) {
  return (
    <Sheet title={title} subtitle="This table has more than one bill." onClose={onClose}>
      <div className="space-y-2 px-1 pb-4">
        {bills.map((b, i) => (
          <button key={b.key} type="button" onClick={() => onPick(b)} className={`${CHOICE} ${chosen(false)} flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-2 text-start`}>
            <span className="min-w-0">
              <span className={`block ${TITLE}`}>Bill {i + 1}</span>
              <span className={`block truncate text-[15px] font-medium ${SOFT}`}>{b.lines.filter((l) => !l.parent).map((l) => l.name).join(", ") || "Nothing on it yet"}</span>
            </span>
            <span className={`shrink-0 text-lg tabular-nums ${TITLE}`}>
              <Money amount={b.paid > 0 ? b.due : b.total} currency={currency} />
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function Act({ icon: Icon, title, hint, danger, onClick, disabled }: { icon: LucideIcon; title: string; hint?: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex min-h-[64px] w-full cursor-pointer items-center gap-3.5 rounded-[14px] px-3 py-2 text-start transition-colors active:bg-border-light disabled:opacity-40 dark:active:bg-white/10">
      <Icon className={`size-6 shrink-0 ${danger ? "text-danger-text dark:text-red-400" : "text-accent-text dark:text-brand-mint"}`} strokeWidth={1.8} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={`block text-base font-semibold ${danger ? "text-danger-text dark:text-red-400" : TITLE}`}>{title}</span>
        {hint && <span className={`block text-[15px] ${SOFT}`}>{hint}</span>}
      </span>
      <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />
    </button>
  );
}

export type TableAct = "customer" | "guests" | "move" | "join" | "split" | "service" | "clear";
/** Everything one can do with a table besides ordering and paying. */
export function TableSheet({ bill, percent, canService, canCustomer, canClear, canJoin, onAct, onClose }: { bill: Bill; percent: number; canService: boolean; canCustomer: boolean; canClear: boolean; canJoin: boolean; onAct: (a: TableAct) => void; onClose: () => void }) {
  const locked = bill.payments.length > 0 || bill.status !== "open";
  const main = bill.lines.filter((l) => !l.parent);
  return (
    <Sheet title={tableNames(bill)} subtitle={bill.guests ? `${bill.guests} ${bill.guests === 1 ? "guest" : "guests"}` : undefined} onClose={onClose}>
      <div className="px-1 pb-4">
        {canCustomer && <Act icon={UserRound} title={bill.customer ? bill.customer.name : "Add a customer"} hint={bill.customer ? "Change or take off the customer" : undefined} disabled={locked} onClick={() => onAct("customer")} />}
        <Act icon={UsersRound} title="Change the number of guests" disabled={locked} onClick={() => onAct("guests")} />
        <Act icon={ArrowRightLeft} title="Move, or add a table" hint="The bill goes with them." onClick={() => onAct("move")} />
        <Act icon={Combine} title="Join with another table" hint={canJoin ? "Two bills become one." : "No other table has an open bill."} disabled={locked || !canJoin} onClick={() => onAct("join")} />
        <Act icon={Split} title="Split by item" hint="Some items go on a bill of their own. By person or by amount: press Pay." disabled={locked || main.reduce((n, l) => n + l.quantity, 0) < 2} onClick={() => onAct("split")} />
        {percent > 0 && canService && <Act icon={Percent} title={bill.serviceOff ? `Put the ${percent}% service charge back` : `Take the ${percent}% service charge off`} disabled={locked} onClick={() => onAct("service")} />}
        {canClear && <Act icon={Trash2} title={main.length ? "Clear the bill and free the table" : "Free the table"} danger disabled={locked} onClick={() => onAct("clear")} />}
      </div>
    </Sheet>
  );
}

/** One table to move, more than one when tables are pushed together. */
export function TablesSheet({ plan, bill, taken, busy, onSave, onClose }: { plan: PosPlan; bill: Bill; taken: Set<number>; busy: boolean; onSave: (ids: number[]) => void; onClose: () => void }) {
  const [ids, setIds] = useState<number[]>(bill.tables.map((t) => t.id));
  const [several, setSeveral] = useState(bill.tables.length > 1);
  const names = plan.floors.flatMap((f) => f.tables).filter((t) => ids.includes(t.id!)).map((t) => t.name);
  const same = ids.length === bill.tables.length && bill.tables.every((t) => ids.includes(t.id));
  return (
    <Sheet
      title="Which table?"
      subtitle={tableNames(bill)}
      onClose={onClose}
      footer={
        <button type="button" disabled={busy || !ids.length || same} onClick={() => onSave(ids)} className={MAIN}>
          {!ids.length ? "Choose a table" : same ? "Choose another table" : ids.length > 1 ? `Sit at ${names.join(" + ")}` : `Move to ${names[0]}`}
        </button>
      }
    >
      <div className="space-y-4 px-1 pb-2">
        <button type="button" role="switch" aria-checked={several} onClick={() => { setSeveral(!several); if (several) setIds(ids.slice(0, 1)); }} className={`${CHOICE} ${chosen(several)} w-full px-4 text-start`}>
          {several ? "Several tables together" : "Put tables together"}
        </button>
        {plan.floors.map((f) => (
          <section key={f.id}>
            <h3 className={`mb-2 text-[15px] font-semibold ${SOFT}`}>{f.name}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
              {f.tables.map((t) => {
                const on = ids.includes(t.id!);
                const full = taken.has(t.id!);
                return (
                  <button key={t.id} type="button" aria-pressed={on} disabled={full} onClick={() => setIds(several ? (on ? ids.filter((x) => x !== t.id) : [...ids, t.id!]) : [t.id!])} className={`${CHOICE} ${chosen(on)} min-h-[60px] leading-tight disabled:cursor-default disabled:opacity-45`}>
                    <span className="block truncate text-lg font-bold">{t.name}</span>
                    <span className="block text-sm font-medium">{full ? "Busy" : `${t.seats} seats`}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </Sheet>
  );
}

export function JoinSheet({ bill, others, currency, busy, onJoin, onClose }: { bill: Bill; others: Bill[]; currency: string; busy: boolean; onJoin: (b: Bill) => void; onClose: () => void }) {
  return (
    <Sheet title="Join with which table?" subtitle={`Everything comes on the bill of ${tableNames(bill)}.`} onClose={onClose}>
      <div className="space-y-2 px-1 pb-4">
        {others.map((b) => (
          <button key={b.key} type="button" disabled={busy} onClick={() => onJoin(b)} className={`${CHOICE} ${chosen(false)} flex min-h-[60px] w-full items-center justify-between gap-3 px-4 text-start`}>
            <span className={TITLE}>{tableNames(b)}</span>
            <span className={`tabular-nums ${TITLE}`}>
              <Money amount={b.total} currency={currency} />
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** Tap what one guest pays for. What is tapped goes on a new bill at the same table. */
export function SplitSheet({ bill, currency, busy, onSplit, onClose }: { bill: Bill; currency: string; busy: boolean; onSplit: (lines: { line: string; quantity: number }[]) => void; onClose: () => void }) {
  const [take, setTake] = useState<Record<string, number>>({});
  const main = bill.lines.filter((l) => !l.parent);
  const sumOf = (key: string, quantity: number, of: number) => bill.lines.filter((l) => l.key === key || l.parent === key).reduce((n, l) => n + (Number(l.lineTotal) * quantity) / of, 0);
  const wanted = main.flatMap((l) => (take[l.key] ? [{ line: l.key, quantity: Math.min(take[l.key], l.quantity) }] : []));
  const sum = wanted.reduce((n, w) => n + sumOf(w.line, w.quantity, main.find((l) => l.key === w.line)!.quantity), 0);
  const everything = main.every((l) => (take[l.key] ?? 0) >= l.quantity);
  const set = (key: string, n: number) => setTake({ ...take, [key]: n });
  return (
    <Sheet
      title="Split by item"
      subtitle="Tap what goes on the new bill."
      onClose={onClose}
      footer={
        <button type="button" disabled={busy || !wanted.length || everything} onClick={() => onSplit(wanted)} className={MAIN}>
          {everything ? "Leave something on the first bill" : wanted.length ? <>New bill: <Money amount={sum} currency={currency} /></> : "Choose the items"}
        </button>
      }
    >
      <ul className="space-y-2 px-1 pb-2">
        {main.map((l) => {
          const n = Math.min(take[l.key] ?? 0, l.quantity);
          const chosenFor = bill.lines.filter((c) => c.parent === l.key).map((c) => c.name);
          return (
            <li key={l.key} className={`flex items-center gap-1 rounded-[14px] border ${n ? "border-accent bg-accent-tint dark:border-brand-mint dark:bg-accent/25" : "border-border bg-white dark:border-white/15 dark:bg-zinc-900"}`}>
              <button type="button" aria-pressed={n > 0} onClick={() => set(l.key, n ? 0 : l.quantity)} className="min-h-[60px] min-w-0 flex-1 cursor-pointer px-3.5 py-2 text-start">
                <span className={`block text-base font-semibold ${TITLE}`}>
                  {l.name}
                  {l.variantLabel && `, ${l.variantLabel}`}
                </span>
                <span className={`block text-[15px] tabular-nums ${SOFT}`}>
                  <Money amount={sumOf(l.key, 1, 1)} currency={currency} />
                  {chosenFor.length > 0 && ` ${chosenFor.join(", ")}`}
                </span>
              </button>
              {l.quantity > 1 && (
                <div className="flex shrink-0 items-center pe-1.5">
                  <button type="button" aria-label={`One less ${l.name}`} disabled={!n} onClick={() => set(l.key, n - 1)} className="flex size-12 cursor-pointer items-center justify-center rounded-xl disabled:opacity-30">
                    <Minus className="size-5" aria-hidden="true" />
                  </button>
                  <span className={`min-w-14 text-center text-base font-bold tabular-nums ${TITLE}`}>
                    {n} of {l.quantity}
                  </span>
                  <button type="button" aria-label={`One more ${l.name}`} disabled={n >= l.quantity} onClick={() => set(l.key, n + 1)} className="flex size-12 cursor-pointer items-center justify-center rounded-xl disabled:opacity-30">
                    <Plus className="size-5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
