"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BellRing, CalendarClock, ChefHat, Clock, ConciergeBell, Map as MapIcon, ShoppingBag, UsersRound } from "lucide-react";
import Money from "@/components/Money";
import { MAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, chosen } from "@/components/pos/parts";
import { PlanMap, placeOf, planRows } from "@/components/pos/PlanMap";
import { PLAN_WIDTH, type PosPlan, type PosTable, type SoonBooking } from "@/lib/pos-types";
import { hasUnsent, type Bill } from "@/lib/till";

export type TableState = "free" | "seated" | "ordered" | "part";
const STATE: Record<TableState, { label: string; look: string }> = {
  free: { label: "Free", look: "border-border bg-white text-text-primary dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50" },
  seated: { label: "Seated", look: "border-accent bg-accent-tint text-accent-text dark:border-brand-mint/60 dark:bg-accent/25 dark:text-brand-mint" },
  ordered: { label: "Ordered", look: "border-accent bg-accent text-white" },
  part: { label: "Part paid", look: "border-warning-text/40 bg-warning-bg text-warning-text dark:border-amber-400/40 dark:bg-amber-950 dark:text-amber-200" },
};

/** Every table with the bills that are open at it. */
export function tableState(bills: Bill[]): TableState {
  if (!bills.length) return "free";
  if (bills.some((b) => b.paid > 0)) return "part";
  return bills.some((b) => b.lines.length) ? "ordered" : "seated";
}

export function minutesSince(at: string | null, now: number) {
  if (!at) return null;
  const m = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

export function useNow(every = 20_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

export const clock = (at: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// The room as it is now: which tables are free, who has been sitting how long, and what
// each table owes.
export default function FloorView({ plan, failed, bills, canPlan, kitchen, asking, soon, currency, onTable, onTakeaway, onRetry }: { plan: PosPlan | null; failed: boolean; bills: Bill[]; canPlan: boolean; kitchen: boolean; asking: Set<number>; soon: SoonBooking[]; currency: string; onTable: (t: PosTable & { id: number }, bills: Bill[]) => void; onTakeaway: () => void; onRetry: () => void }) {
  const [picked, setPicked] = useState(0);
  const now = useNow();
  const at = useMemo(() => {
    const map = new Map<number, Bill[]>();
    bills.forEach((b) => b.tables.forEach((t) => map.set(t.id, [...(map.get(t.id) ?? []), b])));
    return map;
  }, [bills]);

  if (!plan)
    return failed ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <p className={`text-base ${SOFT}`}>The floor plan could not be loaded.</p>
        <button type="button" onClick={onRetry} className={`${MAIN} max-w-52`}>
          Try again
        </button>
      </div>
    ) : (
      <div className="grid flex-1 grid-cols-4 content-start gap-3 p-4" role="status" aria-label="Loading the tables">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="aspect-square animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" />
        ))}
      </div>
    );
  const floors = plan.floors.filter((f) => f.tables.length);
  const floor = floors[Math.min(picked, floors.length - 1)];
  if (!floor)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <MapIcon className="size-11 text-text-faint" strokeWidth={1.4} aria-hidden="true" />
        <div className="max-w-sm space-y-1.5">
          <h2 className={`text-xl font-bold ${TITLE}`}>No tables yet</h2>
          <p className={`text-base ${SOFT}`}>{canPlan ? "Draw your room once. After that you tap a table to take its order." : "Ask a manager to draw the tables of this branch."}</p>
        </div>
        <div className="w-full max-w-xs space-y-2">
          {canPlan && (
            <Link href="/pos/floor" className={MAIN}>
              Draw the tables
            </Link>
          )}
          <button type="button" onClick={onTakeaway} className={`${CHOICE} ${chosen(false)} w-full`}>
            Sell without a table
          </button>
        </div>
      </div>
    );
  const rows = planRows(floor.tables);
  const stateOf = (id: number) => tableState(at.get(id) ?? []);
  const all = floors.flatMap((f) => f.tables);
  const free = all.filter((t) => stateOf(t.id!) === "free").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="floor">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 md:px-5">
        {floors.length > 1 &&
          floors.map((f, i) => (
            <button key={f.id} type="button" aria-pressed={f === floor} onClick={() => setPicked(i)} className={`${CHOICE} ${chosen(f === floor)} shrink-0 px-4`}>
              {f.name}
            </button>
          ))}
        <p className={`shrink-0 px-1 text-[15px] ${SOFT} ${floors.length > 1 ? "ms-auto max-md:hidden" : ""}`}>
          {free} of {all.length} free
        </p>
        <button type="button" onClick={onTakeaway} className={`${CHOICE} ${chosen(false)} ms-auto flex shrink-0 items-center gap-2 px-4 ${floors.length > 1 ? "md:ms-0" : ""}`}>
          <ShoppingBag className="size-5" aria-hidden="true" />
          Takeaway
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [container-type:size] md:p-4">
        {/* As big as the screen allows, and never so small that a finger misses a table. */}
        <PlanMap rows={rows} className="mx-auto" style={{ width: `max(min(100cqw, 100cqh * ${PLAN_WIDTH / rows}), min(100cqw, 640px))` }}>
          {floor.tables.map((t) => {
            const mine = at.get(t.id!) ?? [];
            const state = tableState(mine);
            const owed = mine.reduce((n, b) => n + (b.paid > 0 ? b.due : b.total), 0);
            const guests = mine.reduce((n, b) => n + (b.guests ?? 0), 0);
            // The most urgent thing about it: food that gets cold, then an order nobody sent.
            const mark = asking.has(t.id!) ? "asks for you" : !kitchen ? null : mine.some((b) => b.lines.some((l) => l.ready > 0)) ? "ready to bring" : mine.some(hasUnsent) ? "not sent yet" : null;
            const next = soon.find((b) => b.tableId === t.id);
            const since = minutesSince(mine.map((b) => b.createdAt).filter(Boolean).sort()[0] ?? null, now);
            return (
              <div key={t.id} className="absolute p-[3px] md:p-1.5" style={placeOf(t, rows)}>
                <button
                  type="button"
                  data-state={state}
                  aria-label={`Table ${t.name}, ${STATE[state].label.toLowerCase()}, ${guests ? `${guests} guests` : `${t.seats} seats`}${since ? `, ${since}` : ""}${next ? `, booked at ${clock(next.at)}${next.name ? ` for ${next.name}` : ""}` : ""}${mark ? `, ${mark}` : ""}`}
                  onClick={() => onTable(t as PosTable & { id: number }, mine)}
                  className={`flex size-full cursor-pointer flex-col items-center justify-center overflow-hidden border-2 text-center transition-transform duration-100 active:scale-[0.97] ${t.shape === "round" ? "rounded-full" : "rounded-[14px] md:rounded-[18px]"} ${STATE[state].look}`}
                >
                  <span className="max-w-full truncate px-1 text-lg font-extrabold leading-tight md:text-2xl">{t.name}</span>
                  {since ? (
                    <span className="flex items-center gap-1 whitespace-nowrap text-xs font-semibold tabular-nums md:text-[15px]">
                      <Clock className="size-3.5 max-md:hidden" aria-hidden="true" />
                      {since}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-xs font-medium tabular-nums opacity-75 md:text-[15px]">
                      <UsersRound className="size-3.5" aria-hidden="true" />
                      {t.seats}
                    </span>
                  )}
                  {next && (
                    <span className="flex max-w-full items-center gap-1 px-1 text-xs font-bold tabular-nums md:text-[15px]">
                      <CalendarClock className="size-3.5 shrink-0 md:size-4" aria-hidden="true" />
                      <span className="truncate">
                        {clock(next.at)}
                        <span className="max-md:hidden"> {next.name}</span>
                      </span>
                    </span>
                  )}
                  {owed > 0 && (
                    <span className="text-[15px] font-bold tabular-nums max-md:hidden">
                      <Money amount={owed} currency={currency} />
                    </span>
                  )}
                </button>
                {mark && (
                  <span aria-hidden="true" className={`pointer-events-none absolute -end-1 -top-1.5 flex size-6 items-center justify-center rounded-full border-2 border-white md:end-0 md:top-0 md:size-9 dark:border-zinc-950 ${mark === "asks for you" ? "bg-danger-text text-white dark:bg-red-500" : mark === "ready to bring" ? "bg-brand-mint text-brand-ink" : "bg-amber-400 text-brand-ink"}`}>
                    {mark === "asks for you" ? <ConciergeBell className="size-3.5 md:size-5" /> : mark === "ready to bring" ? <BellRing className="size-3.5 md:size-5" /> : <ChefHat className="size-3.5 md:size-5" />}
                  </span>
                )}
              </div>
            );
          })}
        </PlanMap>
      </div>
      <ul className="flex shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1" aria-label="What the colours mean">
        {(Object.keys(STATE) as TableState[]).map((k) => (
          <li key={k} className={`flex items-center gap-2 text-sm ${SOFT}`}>
            <span className={`size-4 rounded-[5px] border-2 ${STATE[k].look}`} aria-hidden="true" />
            {STATE[k].label}
          </li>
        ))}
        {kitchen && (
          <>
            <li className={`flex items-center gap-1.5 text-sm ${SOFT}`}>
              <BellRing className="size-4" aria-hidden="true" />
              Ready to bring
            </li>
            <li className={`flex items-center gap-1.5 text-sm ${SOFT}`}>
              <ChefHat className="size-4" aria-hidden="true" />
              Not sent yet
            </li>
          </>
        )}
      </ul>
    </div>
  );
}
