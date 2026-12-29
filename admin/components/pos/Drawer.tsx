"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, CalendarDays, Check, ChevronRight, GraduationCap, LoaderCircle, LockKeyhole, Plus, Printer } from "lucide-react";
import Money from "@/components/Money";
import RequitalLogo from "@/components/brand/RequitalLogo";
import { CARD, MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, Keypad, RoundingRow, Row, chosen, typedNumber } from "@/components/pos/parts";
import { usePractising } from "@/components/pos/Practice";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { ApiError, pos } from "@/lib/api";
import { addNotes, notesOf } from "@/lib/cash-count";
import { promptDialog } from "@/lib/dialogs";
import { currencyDecimals } from "@/lib/money";
import { shiftHtml } from "@/lib/pos-receipt";
import { METHOD_LABEL, type PosMethod, type PosMethodLine, type PosShiftReport, type PosStart, type PosTill } from "@/lib/pos-types";
import { goPractise } from "@/lib/practice";
import { printHtml } from "@/lib/print-html";
import { newKey, noAnswer } from "@/lib/till";
import type { Drawer } from "@/lib/useDrawer";

export const moment = (at: string, timeZone?: string) => new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone });
const NO_ANSWER = "No answer. Press again: it is never counted twice.";
const said = (err: unknown) => (noAnswer(err) ? NO_ANSWER : (err as Error).message);

/** The first screen of the day: which till, and how much cash is in it. */
export function OpenTill({ start, drawer, outletId, onLeave }: { start: PosStart; drawer: Drawer; outletId: number; onLeave: () => void }) {
  const { till, tills } = drawer;
  const [cash, setCash] = useState("");
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const practice = usePractising();
  const { currency } = start;
  const amount = typedNumber(cash);
  const plain = (n: string) => Number(n).toFixed(currencyDecimals(currency));

  async function open(t: PosTill) {
    setBusy(true);
    try {
      drawer.set(await pos.openTill({ key, tillId: t.id, openingCash: amount ?? 0 }));
      drawer.pick(t.id);
    } catch (err) {
      toast(said(err), "error");
      if (!noAnswer(err)) void drawer.reload();
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    const name = await promptDialog({ title: "Add a till", message: "A name staff will know it by", placeholder: "For example: Garden counter", confirmLabel: "Add" });
    if (!name?.trim()) return;
    try {
      const next = await pos.addTill(outletId, name.trim());
      drawer.set(next);
      drawer.pick(next[next.length - 1].id);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center bg-page px-4 pb-8 pt-[max(2rem,env(safe-area-inset-top))] dark:bg-zinc-950" data-testid="open-till">
      <RequitalLogo variant="wordmark-r" className="h-6 w-auto" />
      <div className="my-auto w-full max-w-md space-y-4 pt-6">
        {!till ? (
          <>
            <div className="text-center">
              <h1 className={`text-2xl font-extrabold ${TITLE}`}>Which till is this?</h1>
              <p className={`mt-1 text-base ${SOFT}`}>This device remembers it.</p>
            </div>
            <div className="space-y-2">
              {tills?.map((t) => (
                <button key={t.id} type="button" onClick={() => drawer.pick(t.id)} className={`${CHOICE} ${chosen(false)} flex min-h-[68px] w-full items-center gap-3 px-4 text-start`}>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-lg font-bold ${TITLE}`}>{t.name}</span>
                    <span className={`block text-[15px] font-normal ${SOFT}`}>{t.shift ? `Open${t.shift.by ? `, by ${t.shift.by}` : ""}` : "Closed"}</span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="text-center">
              <h1 className={`text-2xl font-extrabold ${TITLE}`}>Open {till.name}</h1>
              <p className={`mt-1 text-base ${SOFT}`}>Count the cash in the drawer before you start.</p>
            </div>
            <div className="flex min-h-[72px] items-center justify-between gap-3 rounded-[18px] border-2 border-accent bg-white px-5 dark:border-brand-mint dark:bg-zinc-900">
              <span className={`text-base font-semibold ${SOFT}`}>Cash in the drawer</span>
              <span className={`whitespace-nowrap text-3xl font-extrabold tabular-nums ${cash ? TITLE : "text-text-faint"}`}>
                {cash || "0"} <span className="text-base font-semibold">{currency}</span>
              </span>
            </div>
            {till.lastCash !== null && Number(till.lastCash) > 0 && (
              <button type="button" onClick={() => setCash(plain(till.lastCash!))} className={`${CHOICE} ${chosen(cash === plain(till.lastCash))} w-full`}>
                Same as the last count, <Money amount={till.lastCash} currency={currency} />
              </button>
            )}
            <Keypad value={cash} onChange={setCash} currency={currency} />
            <button type="button" disabled={busy} onClick={() => void open(till)} className={MAIN} data-testid="open-till-go">
              {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
              Open the till
            </button>
            {(tills?.length ?? 0) > 1 && (
              <button type="button" onClick={() => drawer.pick(0)} className={PLAIN}>
                Choose another till
              </button>
            )}
          </>
        )}
        <div className="flex justify-center gap-6">
          {start.can.tills && (
            <button type="button" onClick={() => void add()} className="flex min-h-12 cursor-pointer items-center gap-1.5 text-base font-semibold text-accent-text dark:text-brand-mint">
              <Plus className="size-5" aria-hidden="true" />
              Add a till
            </button>
          )}
          {!practice && (
            <button type="button" onClick={() => goPractise(true)} className="flex min-h-12 cursor-pointer items-center gap-1.5 text-base font-semibold text-accent-text dark:text-brand-mint">
              <GraduationCap className="size-5" aria-hidden="true" />
              Practice
            </button>
          )}
          <button type="button" onClick={onLeave} className={`min-h-12 cursor-pointer text-base font-semibold ${SOFT}`}>
            Leave
          </button>
        </div>
      </div>
    </main>
  );
}

const diffTone = (d: number) => (d === 0 ? "text-success dark:text-brand-mint" : "text-danger-text dark:text-red-300");
export const diffWord = (d: number) => (d === 0 ? "Correct" : d > 0 ? "Too much" : "Missing");

/** Expected, counted and the difference, one block per way of paying. */
export function MethodLines({ lines, currency }: { lines: PosMethodLine[]; currency: string }) {
  return (
    <ul className={`${CARD} divide-y divide-border-light overflow-hidden dark:divide-white/5`}>
      {lines.map((m) => {
        const d = m.difference === null ? null : Number(m.difference);
        return (
          <li key={m.method} className="space-y-1 p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className={`text-base font-bold ${TITLE}`}>{METHOD_LABEL[m.method]}</h3>
              {d !== null && (
                <span className={`text-base font-bold tabular-nums ${diffTone(d)}`} data-testid={`difference-${m.method}`}>
                  {diffWord(d)}
                  {d !== 0 && (
                    <>
                      {" "}
                      <Money amount={Math.abs(d)} currency={currency} />
                    </>
                  )}
                </span>
              )}
            </div>
            <Row label="Taken">
              <Money amount={m.taken} currency={currency} />
            </Row>
            {Number(m.refunded) > 0 && (
              <Row label="Given back">
                -<Money amount={m.refunded} currency={currency} />
              </Row>
            )}
            <Row label={m.method === "cash" ? "Should be in the drawer" : "Expected"} strong>
              <Money amount={m.expected} currency={currency} />
            </Row>
            {m.counted !== null && (
              <Row label="Counted" strong>
                <Money amount={m.counted} currency={currency} />
              </Row>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Totals({ of, currency }: { of: Pick<PosShiftReport, "sales" | "discounts" | "tax" | "refunds" | "staff">; currency: string }) {
  return (
    <section className={`${CARD} space-y-1 p-4`}>
      <Row label={`Sales, ${of.sales.count}`} strong>
        <Money amount={of.sales.total} currency={currency} />
      </Row>
      <Row label="Discounts given">
        <Money amount={of.discounts} currency={currency} />
      </Row>
      <Row label="Tax in these sales">
        <Money amount={of.tax} currency={currency} />
      </Row>
      <Row label={`Refunds, ${of.refunds.count}`}>
        <Money amount={of.refunds.total} currency={currency} />
      </Row>
      {of.staff.length > 0 && (
        <div className="!mt-3 space-y-1 border-t border-border-light pt-3 dark:border-white/5">
          <h3 className={`text-[15px] font-bold ${TITLE}`}>Money taken by</h3>
          {of.staff.map((p, i) => (
            <Row key={i} label={p.name ?? "Somebody who left"}>
              <Money amount={p.taken} currency={currency} />
            </Row>
          ))}
        </div>
      )}
    </section>
  );
}

function MoveSheet({ shift, direction, onDone, onClose }: { shift: PosShiftReport; direction: "in" | "out"; onDone: (r: PosShiftReport) => void; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);
  const toast = useToast();
  const n = typedNumber(amount);
  const quick = direction === "in" ? ["Change from the bank", "Change from the safe"] : ["To the safe", "To the bank", "Paid a supplier"];
  async function save() {
    setBusy(true);
    try {
      onDone(await pos.cashMove(shift.id, { key, direction, amount: n!, reason: reason.trim() }));
    } catch (err) {
      toast(said(err), "error");
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={direction === "in" ? "Put cash in" : "Take cash out"}
      onClose={onClose}
      footer={
        <button type="button" disabled={busy || !n || reason.trim().length < 2} onClick={() => void save()} className={MAIN}>
          {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />}
          {direction === "in" ? "Put in" : "Take out"} {!!n && <Money amount={n} currency={shift.currency} />}
        </button>
      }
    >
      <div className="space-y-3 px-1 pb-2">
        <label className="block">
          <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>How much, in {shift.currency}</span>
          <input autoFocus inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FIELD} text-2xl font-bold tabular-nums`} />
        </label>
        <label className="block">
          <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>Why?</span>
          <input value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} className={FIELD} />
        </label>
        <div className="flex flex-wrap gap-2">
          {quick.map((q) => (
            <button key={q} type="button" onClick={() => setReason(q)} className={`${CHOICE} ${chosen(reason === q)} text-[15px]`}>
              {q}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

/** Count first, then see what it should have been, then close. */
function CloseTill({ shift, onClosed, onBack }: { shift: PosShiftReport; onClosed: (r: PosShiftReport) => void; onBack: () => void }) {
  const { currency } = shift;
  const notes = notesOf(currency);
  const [byNote, setByNote] = useState(notes.length > 0);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [total, setTotal] = useState("");
  const [rest, setRest] = useState<Partial<Record<PosMethod, string>>>({});
  const [note, setNote] = useState("");
  const [found, setFound] = useState<PosMethodLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const cash = byNote ? addNotes(counts) : typedNumber(total);
  const others = (["card_terminal", "bank_transfer", "other"] as const).filter((m) => m === "card_terminal" || shift.methods.some((l) => l.method === m));
  const answer = () => [
    { method: "cash" as PosMethod, counted: cash ?? 0 },
    ...others.flatMap((m) => {
      const n = typedNumber(rest[m] ?? "");
      return n === null ? [] : [{ method: m as PosMethod, counted: n }];
    }),
  ];
  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast(err instanceof ApiError || !noAnswer(err) ? (err as Error).message : "No answer. Try again when the internet is back.", "error");
    } finally {
      setBusy(false);
    }
  }
  const spin = busy && <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />;

  if (found)
    return (
      <div className="space-y-4">
        <h2 className={`text-xl font-extrabold ${TITLE}`}>Is this right?</h2>
        <MethodLines lines={found} currency={currency} />
        <label className="block">
          <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>{found.some((m) => m.difference !== null && Number(m.difference) !== 0) ? "Do you know why it is different?" : "A note, if you like"}</span>
          <input value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} className={FIELD} />
        </label>
        <button type="button" disabled={busy} onClick={() => void run(async () => onClosed(await pos.closeTill(shift.id, answer(), note.trim())))} className={MAIN} data-testid="close-till-go">
          {spin || <LockKeyhole className="size-5" aria-hidden="true" />}
          Close the till
        </button>
        <button type="button" disabled={busy} onClick={() => setFound(null)} className={PLAIN}>
          Count again
        </button>
      </div>
    );
  return (
    <div className="space-y-4">
      <div>
        <h2 className={`text-xl font-extrabold ${TITLE}`}>Count the cash</h2>
        <p className={`mt-0.5 text-base ${SOFT}`}>Everything in the drawer, also what was there this morning.</p>
      </div>
      <div className="rounded-[18px] bg-brand-ink p-5 text-white">
        <p className="text-base text-white/75">Counted cash</p>
        <p className="mt-1 text-4xl font-extrabold tabular-nums">
          <Money amount={cash ?? 0} currency={currency} />
        </p>
      </div>
      {byNote ? (
        <ul className={`${CARD} divide-y divide-border-light dark:divide-white/5`}>
          {notes.map((n) => (
            <li key={n} className="flex items-center gap-3 px-4 py-1.5">
              <span className={`w-11 shrink-0 text-lg min-[380px]:w-20 font-bold tabular-nums ${TITLE}`}>{n}</span>
              <span className={`${SOFT} max-[379px]:hidden`} aria-hidden="true">
                x
              </span>
              <input inputMode="numeric" aria-label={`How many of ${n}`} value={counts[n] ?? ""} placeholder="0" onChange={(e) => setCounts({ ...counts, [n]: e.target.value.replace(/\D/g, "").slice(0, 5) })} className={`${FIELD} !w-20 shrink-0 text-center min-[380px]:!w-24 text-lg font-bold tabular-nums`} />
              <span className={`ms-auto text-base font-semibold tabular-nums ${Number(counts[n]) ? TITLE : "text-text-faint"}`}>
                <Money amount={addNotes({ [n]: counts[n] ?? "" })} currency={currency} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Keypad value={total} onChange={setTotal} currency={currency} />
      )}
      {notes.length > 0 && (
        <button type="button" onClick={() => setByNote(!byNote)} className={PLAIN}>
          {byNote ? "Type the total instead" : "Count the notes instead"}
        </button>
      )}
      <div className={`${CARD} space-y-3 p-4`}>
        {others.map((m) => (
          <label key={m} className="block">
            <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>{m === "card_terminal" ? "Total on the card machine's own report" : METHOD_LABEL[m]}</span>
            <input inputMode="decimal" autoComplete="off" value={rest[m] ?? ""} placeholder="Leave empty if you do not check it" onChange={(e) => setRest({ ...rest, [m]: e.target.value })} className={`${FIELD} tabular-nums`} />
          </label>
        ))}
      </div>
      <button type="button" disabled={busy || cash === null} onClick={() => void run(async () => setFound((await pos.checkCount(shift.id, answer())).methods))} className={MAIN} data-testid="count-next">
        {spin}
        Compare
      </button>
      <button type="button" onClick={onBack} className={PLAIN}>
        Not now
      </button>
    </div>
  );
}

/** One till, open or closed: what went through it, cash in and out, and closing it. */
export function ShiftView({ id, start, onClosed }: { id: number; start: PosStart; onClosed?: () => void }) {
  const [shift, setShift] = useState<PosShiftReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [moving, setMoving] = useState<"in" | "out" | null>(null);
  const [closing, setClosing] = useState(false);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    pos
      .shift(id)
      .then((s) => live && setShift(s))
      .catch((err) => live && setFailed(err instanceof ApiError && err.status === 404 ? "This till report was not found." : "The till could not be loaded."));
    return () => {
      live = false;
    };
  }, [id, turn]);
  if (failed)
    return (
      <div className="space-y-3 py-16 text-center">
        <p className={`text-base ${SOFT}`}>{failed}</p>
        <button type="button" onClick={() => { setFailed(null); setTurn((t) => t + 1); }} className={PLAIN}>
          Try again
        </button>
      </div>
    );
  if (!shift) return <div className="h-96 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the till" />;
  if (closing)
    return (
      <CloseTill
        shift={shift}
        onBack={() => setClosing(false)}
        onClosed={(r) => {
          setShift(r);
          setClosing(false);
          toast("The till is closed");
          onClosed?.();
        }}
      />
    );
  const { currency } = shift;
  const cash = shift.methods.find((m) => m.method === "cash");
  const open = !shift.closedAt;
  return (
    <div className="space-y-4" data-testid="shift">
      <section className="rounded-[18px] bg-brand-ink p-5 text-white">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 truncate text-lg font-bold">{shift.till}</h2>
          <span className={`flex shrink-0 items-center gap-1.5 text-[15px] font-semibold ${open ? "text-brand-mint" : "text-white/75"}`}>
            {open ? <span className="size-2.5 rounded-full bg-brand-mint" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
            {open ? "Open" : "Closed"}
          </span>
        </div>
        <p className="mt-4 text-base text-white/75">{cash ? (open ? "Should be in the drawer" : "Counted cash") : "Opened with"}</p>
        <p className="mt-1 text-4xl font-extrabold tabular-nums">
          <Money amount={cash ? (open ? cash.expected : (cash.counted ?? cash.expected)) : shift.openingCash} currency={currency} />
        </p>
        <p className="mt-3 text-[15px] leading-relaxed text-white/75">
          Opened {moment(shift.openedAt, shift.timezone)}
          {shift.openedBy && ` by ${shift.openedBy}`}
          {shift.closedAt && (
            <>
              <br />
              Closed {moment(shift.closedAt, shift.timezone)}
              {shift.closedBy && ` by ${shift.closedBy}`}
            </>
          )}
        </p>
      </section>
      {open && (
        <div className="space-y-2">
          <div className="grid gap-2 min-[340px]:grid-cols-2">
            <button type="button" onClick={() => setMoving("in")} className={PLAIN}>
              <ArrowDownToLine className="size-5" aria-hidden="true" />
              Put cash in
            </button>
            <button type="button" onClick={() => setMoving("out")} className={PLAIN}>
              <ArrowUpFromLine className="size-5" aria-hidden="true" />
              Take cash out
            </button>
          </div>
          <button type="button" onClick={() => setClosing(true)} className={MAIN} data-testid="close-till">
            <LockKeyhole className="size-5" aria-hidden="true" />
            Count and close
          </button>
          {shift.hidden && <p className={`text-center text-[15px] ${SOFT}`}>You see what should be in the drawer after you count it.</p>}
        </div>
      )}
      {shift.methods.length > 0 && <MethodLines lines={shift.methods} currency={currency} />}
      {shift.note && (
        <p className={`${CARD} p-4 text-base ${TITLE}`}>
          <span className={`block text-[15px] ${SOFT}`}>Note</span>
          {shift.note}
        </p>
      )}
      <section className={`${CARD} p-4`}>
        <h3 className={`mb-1 text-base font-bold ${TITLE}`}>Cash in and out</h3>
        <Row label="Opened with">
          <Money amount={shift.openingCash} currency={currency} />
        </Row>
        <RoundingRow amount={shift.rounding} currency={currency} />
        {shift.moves.map((m, i) => (
          <div key={i} className="mt-2 flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className={`block break-words text-base font-medium ${TITLE}`}>{m.reason}</span>
              <span className={`block text-[15px] ${SOFT}`}>{[moment(m.at, shift.timezone), m.by].filter(Boolean).join(", ")}</span>
            </span>
            <span className={`shrink-0 text-base font-semibold tabular-nums ${TITLE}`}>
              {m.direction === "out" && "-"}
              <Money amount={m.amount} currency={currency} />
            </span>
          </div>
        ))}
      </section>
      {!shift.hidden && <Totals of={shift} currency={currency} />}
      {!shift.hidden && (
        <button type="button" onClick={() => void printHtml(shiftHtml(shift)).catch(() => toast("The report could not be opened. Try again.", "error"))} className={PLAIN}>
          <Printer className="size-5" aria-hidden="true" />
          Print this report
        </button>
      )}
      {start.can.dayReport && (
        <Link href="/pos/day" className={PLAIN}>
          <CalendarDays className="size-5" aria-hidden="true" />
          Report of the whole day
        </Link>
      )}
      {moving && (
        <MoveSheet
          shift={shift}
          direction={moving}
          onClose={() => setMoving(null)}
          onDone={(r) => {
            setShift(r);
            setMoving(null);
            toast("Saved");
          }}
        />
      )}
    </div>
  );
}
