"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { GraduationCap, LoaderCircle, Package, Store, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { CARD, MAIN, PLAIN, SOFT, TILE, TITLE } from "@/components/phone/look";
import { CHOICE, chosen } from "@/components/pos/parts";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import type { PracticeKind, PracticeState } from "@/lib/pos-types";
import { goPractise, practising } from "@/lib/practice";
import { forgetTill } from "@/lib/till";

const never = () => () => {};
export const usePractising = () => useSyncExternalStore(never, practising, () => false);

export const PRACTICE_NAMES: Record<PracticeKind, string> = { own: "Your own products", restaurant: "Sample restaurant", counter: "Sample counter" };

/** Asks first, then takes away everything that was done in practice. Answers whether it did. */
export async function clearPractice(): Promise<boolean> {
  if (!(await confirmDialog({ title: "Clear practice mode?", message: "Every practice bill, table and product goes, on every device. Your real shop is not touched.", confirmLabel: "Clear practice", destructive: true }))) return false;
  await pos.practice.clear();
  return true;
}

/** Around every page of the point of sale. In practice it says so, on top of everything. */
export function PracticeFrame({ children }: { children: ReactNode }) {
  const on = usePractising();
  useEffect(() => {
    if (!on) return;
    document.documentElement.dataset.practice = "on";
    return () => {
      delete document.documentElement.dataset.practice;
    };
  }, [on]);
  return (
    <>
      {on && <PracticeBar />}
      <div className={on ? "practice-page" : "contents"}>{children}</div>
    </>
  );
}

function PracticeBar() {
  const toast = useToast();
  const [may, setMay] = useState(false);
  useEffect(() => {
    pos.practice
      .state()
      .then((s) => setMay(s.mayManage && !!s.kind))
      .catch(() => {});
  }, []);
  async function clear() {
    try {
      if (!(await clearPractice())) return;
      forgetTill("practice");
      goPractise(true);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }
  const button = "min-h-11 shrink-0 cursor-pointer rounded-[12px] px-3 text-[15px] font-bold";
  return (
    <div role="region" aria-label="Practice mode" className="practice-bar flex items-center gap-2 bg-amber-400 px-3 text-brand-ink" data-testid="practice-bar">
      <GraduationCap className="size-6 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate text-base font-bold">
        Practice<span className="font-semibold max-md:hidden">. Nothing here is real: no stock, no sale, no money.</span>
      </p>
      {may && (
        <button type="button" onClick={() => void clear()} className={`${button} underline`}>
          Clear
        </button>
      )}
      <button type="button" onClick={() => goPractise(false)} className={`${button} bg-brand-ink !text-white`}>
        Stop<span className="max-md:hidden"> practising</span>
      </button>
    </div>
  );
}

const KINDS: { kind: PracticeKind; icon: LucideIcon; title: string; text: string }[] = [
  { kind: "own", icon: Package, title: "Our own products", text: "A copy of your products, prices, stock and tables." },
  { kind: "restaurant", icon: UtensilsCrossed, title: "Set up a sample restaurant", text: "16 tables, dishes, drinks, set menus, a kitchen and a bar." },
  { kind: "counter", icon: Store, title: "Set up a sample counter", text: "A small shop with gifts, clothes and snacks." },
];

/** Practice mode before anything is in it. */
export function PracticeSetup() {
  const toast = useToast();
  const [state, setState] = useState<PracticeState | null>(null);
  const [branches, setBranches] = useState<{ id: number; name: string }[]>([]);
  const [branch, setBranch] = useState<number | null>(null);
  const [busy, setBusy] = useState<PracticeKind | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([pos.practice.state(), pos.practice.real()])
      .then(([s, real]) => {
        if (!live) return;
        setState(s);
        setBranches(real.outlets);
        setBranch(real.outlets[0]?.id ?? null);
      })
      .catch((err) => live && toast((err as Error).message, "error"));
    return () => {
      live = false;
    };
  }, [toast]);
  async function set(kind: PracticeKind) {
    if (!branch) return;
    setBusy(kind);
    try {
      await pos.practice.start(kind, branch);
      goPractise(true, location.pathname);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(null);
    }
  }
  return (
    <main className="flex min-h-dvh flex-col items-center bg-page px-4 py-8 dark:bg-zinc-950" data-testid="practice-setup">
      <div className="my-auto w-full max-w-lg space-y-5">
        <div className="text-center">
          <h1 className={`text-2xl font-extrabold ${TITLE}`}>Learn on the real screens</h1>
          <p className={`mx-auto mt-2 max-w-md text-base ${SOFT}`}>Open a till, seat a table, take a payment. Nothing you do here changes your stock, orders, reports or cash.</p>
        </div>
        {!state ? (
          <div className="h-80 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading" />
        ) : !state.mayManage ? (
          <p className={`${CARD} p-5 text-center text-base ${TITLE}`}>Practice mode is not set up yet. Ask a manager to start it.</p>
        ) : (
          <>
            <ul className="space-y-2.5">
              {KINDS.map((k) => (
                <li key={k.kind}>
                  <button type="button" disabled={!!busy || !branch} onClick={() => void set(k.kind)} className={`${CARD} flex min-h-[84px] w-full cursor-pointer items-center gap-4 p-4 text-start transition-transform active:scale-[0.985] disabled:opacity-60`}>
                    <span className={`${TILE} size-12 rounded-[14px]`}>{busy === k.kind ? <LoaderCircle className="size-6 animate-spin" aria-hidden="true" /> : <k.icon className="size-6" aria-hidden="true" />}</span>
                    <span className="min-w-0">
                      <span className={`block text-lg font-bold ${TITLE}`}>{k.title}</span>
                      <span className={`block text-[15px] ${SOFT}`}>{k.text}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {branches.length > 1 && (
              <fieldset>
                <legend className={`mb-2 text-[15px] font-semibold ${TITLE}`}>Stock and tables from</legend>
                <div className="flex flex-wrap gap-2">
                  {branches.map((b) => (
                    <button key={b.id} type="button" aria-pressed={b.id === branch} onClick={() => setBranch(b.id)} className={`${CHOICE} ${chosen(b.id === branch)}`}>
                      {b.name}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
        <button type="button" onClick={() => goPractise(false)} className={state && !state.mayManage ? MAIN : PLAIN}>
          Back to the real till
        </button>
      </div>
    </main>
  );
}
