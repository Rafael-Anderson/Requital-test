"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, Printer } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import Money from "@/components/Money";
import { CARD, MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { MethodLines, OpenTill, ShiftView, Totals, diffWord, moment } from "@/components/pos/Drawer";
import { FIELD, RoundingRow, Row, RoundButton } from "@/components/pos/parts";
import { BranchSheet, PosNotReady, usePosStart } from "@/components/pos/TillApp";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { dayHtml } from "@/lib/pos-receipt";
import type { PosDay } from "@/lib/pos-types";
import { printHtml } from "@/lib/print-html";
import { useDrawer } from "@/lib/useDrawer";

export function Page({ title, back, action, children }: { title: string; back: { label: string; href: string }; action?: ReactNode; children: ReactNode }) {
  const router = useRouter();
  return (
    <div className="flex min-h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="sticky top-0 z-10 flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <RoundButton label={back.label} icon={ArrowLeft} onClick={() => router.push(back.href)} />
        <h1 className={`min-w-0 flex-1 truncate text-lg font-bold ${TITLE}`}>{title}</h1>
        {action}
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-10 pt-4">{children}</main>
    </div>
  );
}

/** This device's till, or an older one with ?shift=. */
export function TillPage() {
  const router = useRouter();
  const asked = Number(useSearchParams().get("shift")) || null;
  const { start, problem, outletId, choose, retry } = usePosStart();
  const drawer = useDrawer(outletId);
  // Closed just now: stay on its report instead of asking to open the till again.
  const [closed, setClosed] = useState<number | null>(null);
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  if (!outletId) return <BranchSheet start={start} now={null} onPick={choose} onClose={() => router.push("/")} />;
  if (drawer.failed) return <PosNotReady problem="failed" onRetry={() => void drawer.reload()} />;
  if (!drawer.tills) return <AppLoading />;
  const id = asked ?? closed ?? drawer.shiftId;
  if (!id) return <OpenTill start={start} drawer={drawer} outletId={outletId} onLeave={() => router.push("/")} />;
  return (
    <Page title={asked ? "Till report" : "The till"} back={asked ? { label: "Back to the day", href: "/pos/day" } : { label: "Back to selling", href: closed ? "/" : "/pos" }}>
      <ShiftView
        key={id}
        id={id}
        start={start}
        onClosed={() => {
          setClosed(id);
          void drawer.reload();
        }}
      />
      {closed && !asked && (
        <button type="button" onClick={() => setClosed(null)} className={`${MAIN} mt-4`}>
          Open the till again
        </button>
      )}
    </Page>
  );
}

export function DayPage() {
  const router = useRouter();
  const { start, problem, outletId, choose, retry } = usePosStart();
  const [date, setDate] = useState("");
  const [day, setDay] = useState<PosDay | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const toast = useToast();
  useEffect(() => {
    if (!outletId) return;
    let live = true;
    pos
      .day(outletId, date || undefined)
      .then((d) => live && (setDay(d), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [outletId, date, turn]);
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  const outlet = start.outlets.find((o) => o.id === outletId)?.name ?? "";
  const still = day?.shifts.filter((s) => !s.closedAt).length ?? 0;
  return (
    <Page title="Day report" back={{ label: "Back to the till", href: "/pos/till" }}>
      <div className="space-y-4">
        <label className="block">
          <span className={`mb-1.5 block text-[15px] font-semibold ${TITLE}`}>{outlet ? `Day at ${outlet}` : "Day"}</span>
          <input type="date" value={date || day?.date || ""} max={date ? undefined : day?.date} onChange={(e) => e.target.value && setDate(e.target.value)} className={FIELD} />
        </label>
        {failed ? (
          <div className="space-y-3 py-10 text-center">
            <p className={`text-base ${SOFT}`}>The report could not be loaded.</p>
            <button type="button" onClick={() => setTurn((t) => t + 1)} className={PLAIN}>
              Try again
            </button>
          </div>
        ) : !day ? (
          <div className="h-96 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the day" />
        ) : day.shifts.length === 0 ? (
          <p className={`py-12 text-center text-base ${SOFT}`}>No till was opened on this day.</p>
        ) : (
          <>
            {still > 0 && <p className="rounded-[18px] bg-warning-bg p-4 text-base font-medium text-warning-text dark:bg-amber-950 dark:text-amber-200">{still === 1 ? "One till is still open, so this can change." : `${still} tills are still open, so this can change.`}</p>}
            {day.sums.map((s) => (
              <div key={s.currency} className="space-y-4">
                <section className="rounded-[18px] bg-brand-ink p-5 text-white">
                  <p className="text-base text-white/75">{s.sales.count === 1 ? "1 sale" : `${s.sales.count} sales`}</p>
                  <p className="mt-1 text-4xl font-extrabold tabular-nums">
                    <Money amount={s.sales.total} currency={s.currency} />
                  </p>
                </section>
                <MethodLines lines={s.methods} currency={s.currency} />
                <section className={`${CARD} space-y-1 p-4`}>
                  <Row label="Tills opened with">
                    <Money amount={s.openingCash} currency={s.currency} />
                  </Row>
                  <Row label="Cash put in">
                    <Money amount={s.cashIn} currency={s.currency} />
                  </Row>
                  <Row label="Cash taken out">
                    <Money amount={s.cashOut} currency={s.currency} />
                  </Row>
                  <RoundingRow amount={s.rounding} currency={s.currency} />
                </section>
                <Totals of={s} currency={s.currency} />
              </div>
            ))}
            <ul className={`${CARD} divide-y divide-border-light overflow-hidden dark:divide-white/5`} aria-label="Tills of this day">
              {day.shifts.map((s) => (
                <li key={s.id}>
                  <Link href={`/pos/till?shift=${s.id}`} className="flex min-h-[74px] items-center gap-3 px-4 py-2">
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-base font-bold ${TITLE}`}>{s.till}</span>
                      <span className={`block text-[15px] ${SOFT}`}>
                        {moment(s.openedAt, day.timezone)}
                        {s.openedBy && `, ${s.openedBy}`}
                      </span>
                    </span>
                    <span className={`shrink-0 text-end text-[15px] font-semibold ${s.difference !== null && Number(s.difference) !== 0 ? "text-danger-text dark:text-red-300" : SOFT}`}>
                      {s.difference === null ? (
                        "Open"
                      ) : (
                        <>
                          {diffWord(Number(s.difference))}
                          {Number(s.difference) !== 0 && (
                            <span className="block tabular-nums">
                              <Money amount={Math.abs(Number(s.difference))} currency={s.currency} />
                            </span>
                          )}
                        </>
                      )}
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-text-faint" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => void printHtml(dayHtml(day, start.shopName, outlet)).catch(() => toast("The report could not be opened. Try again.", "error"))} className={PLAIN}>
              <Printer className="size-5" aria-hidden="true" />
              Print this report
            </button>
          </>
        )}
      </div>
      {!outletId && <BranchSheet start={start} now={null} onPick={choose} onClose={() => router.push("/")} />}
    </Page>
  );
}
