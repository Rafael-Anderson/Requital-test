"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, ArrowLeft, Check, CheckCheck, ChefHat, CloudOff, GraduationCap, History, LogOut, Moon, Printer, SlidersHorizontal, Sun, Undo2, UserRound, VolumeX } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import { MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, RoundButton, chosen } from "@/components/pos/parts";
import { BranchSheet, PosNotReady, usePosStart } from "@/components/pos/TillApp";
import { usePractising } from "@/components/pos/Practice";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import Toggle from "@/components/ui/Toggle";
import { useAuth } from "@/lib/auth-context";
import { inOrder, Kitchen, lateness, minutesFrom, ticketAbout, ticketTitle, toMake, waitingSince, withMarks, type Lateness } from "@/lib/kitchen";
import { kitchenHtml } from "@/lib/pos-receipt";
import { courseName, type KitchenItem, type KitchenTicket, type PosStart } from "@/lib/pos-types";
import { goPractise, practising } from "@/lib/practice";
import { printHtml } from "@/lib/print-html";
import { useTheme } from "@/lib/theme";

// This screen's own choices: they belong to the device on the wall, not to the shop.
const CHOICES = () => (practising() ? "requital-till-practice-screen" : "requital_kitchen_screen");
interface Choices {
  station: number | null;
  sound: boolean;
  print: boolean;
}
const readChoices = (): Choices => {
  const start = { station: null, sound: true, print: false };
  try {
    return { ...start, ...(JSON.parse(localStorage.getItem(CHOICES()) ?? "{}") as Partial<Choices>) };
  } catch {
    return start;
  }
};

export default function KitchenScreen() {
  const { user } = useAuth();
  const { start, problem, outletId, choose, retry } = usePosStart();
  const [choices, setChoices] = useState(readChoices);
  const change = (next: Partial<Choices>) => {
    const all = { ...choices, ...next };
    setChoices(all);
    try {
      localStorage.setItem(CHOICES(), JSON.stringify(all));
    } catch {
      // Chosen again next time.
    }
  };
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start || !user) return <AppLoading />;
  if (!outletId)
    return (
      <main className="min-h-dvh bg-page dark:bg-zinc-950">
        <BranchSheet start={start} now={null} onPick={choose} onClose={() => {}} />
      </main>
    );
  const station = start.stations.some((s) => s.id === choices.station) ? choices.station : null;
  return <Board key={`${outletId}:${station}`} start={start} outletId={outletId} userId={user.id} choices={{ ...choices, station }} onChange={change} onBranch={choose} />;
}

function Board({ start, outletId, userId, choices, onChange, onBranch }: { start: PosStart; outletId: number; userId: number; choices: Choices; onChange: (c: Partial<Choices>) => void; onBranch: (id: number) => void }) {
  const [kitchen] = useState(() => new Kitchen(outletId, choices.station, userId));
  const state = useSyncExternalStore(kitchen.subscribe, kitchen.read, kitchen.read);
  const { user, logout } = useAuth();
  const { isDark, setTheme } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<"done" | "screen" | "branch" | null>(null);
  const [fresh, setFresh] = useState<number[]>([]);
  const { ring, silent, unlock } = useBell(choices.sound);
  const screen = start.stations.find((s) => s.id === choices.station)?.name ?? "Kitchen";
  const { print } = choices;
  const practice = usePractising();
  useAwake();

  const news = useCallback(
    (tickets: KitchenTicket[]) => {
      setFresh(tickets.map((t) => t.id));
      ring();
      if (print) void printHtml(kitchenHtml(tickets, screen)).catch(() => toast("The ticket could not be printed.", "error"));
    },
    [ring, print, screen, toast],
  );
  useEffect(() => {
    kitchen.start(news);
    return () => kitchen.stop();
  }, [kitchen, news]);
  useEffect(() => {
    if (!fresh.length) return;
    const id = setTimeout(() => setFresh([]), 8_000);
    return () => clearTimeout(id);
  }, [fresh]);

  const now = useTick() + state.ahead;
  const board = state.board && withMarks(state.board, state.marks);
  const tickets = board ? inOrder(board.tickets) : [];
  const branch = start.outlets.find((o) => o.id === outletId)?.name ?? "";
  const alone = user?.role === "kitchen";
  const stationName = (id: number) => (choices.station === null && start.stations.length > 1 ? (start.stations.find((s) => s.id === id)?.name ?? null) : null);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page text-text-primary dark:bg-zinc-950 dark:text-zinc-50" data-testid="kitchen" onPointerDown={unlock}>
      <header className="flex min-h-16 shrink-0 items-center gap-1 border-b border-border bg-white px-2 pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        {alone ? <RoundButton label="My account" icon={UserRound} onClick={() => setOpen("screen")} /> : <RoundButton label="Back to the till" icon={ArrowLeft} onClick={() => router.push("/pos")} />}
        <h1 className={`min-w-0 flex-1 truncate px-1 text-lg font-bold ${TITLE}`}>
          {screen}
          {start.outlets.length > 1 && <span className={`font-medium max-md:hidden ${SOFT}`}>, {branch}</span>}
        </h1>
        {silent && choices.sound && (
          <button type="button" onClick={unlock} className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[14px] bg-warning-bg px-3 text-[15px] font-semibold text-warning-text dark:bg-amber-950 dark:text-amber-200">
            <VolumeX className="size-5" aria-hidden="true" />
            <span className="max-md:hidden">Tap to turn the sound on</span>
            <span className="md:hidden">Sound</span>
          </button>
        )}
        <RoundButton label="Finished" icon={History} badge={board?.recent.length} onClick={() => setOpen("done")} />
        <RoundButton label="This screen" icon={SlidersHorizontal} onClick={() => setOpen("screen")} />
      </header>
      {start.stations.length > 1 && (
        <nav aria-label="Screens" className="flex shrink-0 flex-wrap gap-2 px-3 pt-3 md:px-4">
          {[{ id: null, name: "Everything" }, ...start.stations].map((s) => (
            <button key={s.id ?? 0} type="button" aria-pressed={choices.station === s.id} onClick={() => onChange({ station: s.id })} className={`${CHOICE} ${chosen(choices.station === s.id)} max-w-full truncate px-4`}>
              {s.name}
            </button>
          ))}
        </nav>
      )}
      {state.offline && (
        <div role="status" className="mt-0 flex shrink-0 items-center gap-3 bg-warning-bg px-4 py-2.5 text-[15px] font-semibold text-warning-text max-md:mt-2 md:mt-3 dark:bg-amber-950 dark:text-amber-200">
          <CloudOff className="size-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">No internet. New orders do not arrive. What you mark is kept here and sent later.</span>
          <button type="button" onClick={kitchen.wake} className="min-h-11 shrink-0 cursor-pointer px-1 underline">
            Try now
          </button>
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-4">
        {!start.stations.length ? (
          <Empty title="No kitchen screen yet" text={start.can.settings ? "Say which screens you have and what each of them makes." : "Ask a manager to add the kitchen screens."}>
            {start.can.settings && (
              <Link href="/settings/selling/point-of-sale" className={MAIN}>
                Add a screen
              </Link>
            )}
          </Empty>
        ) : !board ? (
          state.offline || state.failed ? (
            <Empty title="The orders could not be loaded" text={state.failed ?? "Check the internet on this device."}>
              <button type="button" onClick={kitchen.wake} className={MAIN}>
                Try again
              </button>
            </Empty>
          ) : (
            <div className={GRID} role="status" aria-label="Loading the orders">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-56 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" />
              ))}
            </div>
          )
        ) : tickets.length === 0 ? (
          <Empty title="Nothing to make" text="New orders show up here by themselves." />
        ) : (
          <ul className={GRID}>
            {tickets.map((t) => (
              <TicketCard
                key={t.id}
                ticket={t}
                now={now}
                late={board.lateMinutes}
                isNew={fresh.includes(t.id)}
                stationName={stationName}
                onReady={(ids) => kitchen.mark("ready", ids)}
                onBack={(ids) => kitchen.mark("back", ids)}
                onSeen={(ids) => kitchen.mark("seen", ids)}
                onPrint={() => void printHtml(kitchenHtml([t], screen)).catch(() => toast("The ticket could not be printed.", "error"))}
              />
            ))}
          </ul>
        )}
      </main>

      {open === "done" && (
        <Sheet title="Finished" subtitle="The last hour. Bring one back if it was marked by mistake." onClose={() => setOpen(null)}>
          <ul className="space-y-2 px-1 pb-4">
            {!board?.recent.length && <li className={`py-6 text-center text-base ${SOFT}`}>Nothing finished in the last hour.</li>}
            {board?.recent.map((t) => {
              const back = t.items.filter((i) => i.readyAt && !i.servedAt);
              return (
                <li key={t.id} className="flex items-center gap-3 rounded-[18px] border border-border bg-white p-3 ps-4 dark:border-white/10 dark:bg-zinc-900">
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-base font-bold ${TITLE}`}>{ticketTitle(t)}</span>
                    <span className={`line-clamp-2 text-[15px] ${SOFT}`}>{t.items.filter((i) => i.parent === null && i.quantity > 0).map((i) => `${i.quantity} x ${i.name}`).join(", ")}</span>
                  </span>
                  {back.length ? (
                    <button type="button" onClick={() => { kitchen.mark("back", back.map((i) => i.id)); setOpen(null); }} className={`${CHOICE} ${chosen(false)} flex shrink-0 items-center gap-2`}>
                      <Undo2 className="size-5" aria-hidden="true" />
                      Bring back
                    </button>
                  ) : (
                    <span className={`shrink-0 px-2 text-[15px] ${SOFT}`}>Brought</span>
                  )}
                </li>
              );
            })}
          </ul>
        </Sheet>
      )}
      {open === "screen" && (
        <Sheet title="This screen" subtitle={alone ? user?.name : "These choices stay on this device."} onClose={() => setOpen(null)}>
          <div className="space-y-3 px-1 pb-4">
            <Choice text="Ring when something new comes in" on={choices.sound} set={(sound) => { onChange({ sound }); if (sound) unlock(); }} />
            <Choice text="Print new tickets by itself" about="On 80 mm paper, with the printer of this device. The browser may ask each time." on={choices.print} set={(p) => onChange({ print: p })} />
            <button type="button" onClick={() => setTheme(!isDark)} className={PLAIN}>
              {isDark ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
              {isDark ? "Light colours" : "Dark colours"}
            </button>
            {start.outlets.length > 1 && (
              <button type="button" onClick={() => setOpen("branch")} className={PLAIN}>
                Another branch
              </button>
            )}
            <button type="button" onClick={() => router.push("/pos/guide")} className={PLAIN}>
              <BookOpen className="size-5" aria-hidden="true" />
              How it works
            </button>
            {!practice && (
              <button type="button" onClick={() => goPractise(true, "/pos/kitchen")} className={PLAIN}>
                <GraduationCap className="size-5" aria-hidden="true" />
                Practice mode
              </button>
            )}
            {alone && (
              <button type="button" onClick={() => void logout()} className={PLAIN}>
                <LogOut className="size-5" aria-hidden="true" />
                Sign out
              </button>
            )}
          </div>
        </Sheet>
      )}
      {open === "branch" && <BranchSheet start={start} now={outletId} onPick={onBranch} onClose={() => setOpen(null)} />}
    </div>
  );
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] items-start gap-3";
const HEAD: Record<Lateness | "waits", string> = {
  ok: "bg-accent-tint text-accent-text dark:bg-accent/25 dark:text-brand-mint",
  late: "bg-warning-bg text-warning-text dark:bg-amber-950 dark:text-amber-200",
  very: "bg-danger-text text-white dark:bg-red-700",
  waits: "bg-border-light text-text-secondary dark:bg-white/5 dark:text-zinc-300",
};

export function TicketCard({ ticket: t, now, late, isNew = false, stationName, onReady, onBack, onSeen, onPrint }: { ticket: KitchenTicket; now: number; late: number; isNew?: boolean; stationName: (id: number) => string | null; onReady: (ids: number[]) => void; onBack: (ids: number[]) => void; onSeen: (ids: number[]) => void; onPrint: () => void }) {
  const since = waitingSince(t);
  const minutes = since ? minutesFrom(since, now) : 0;
  const look = since ? lateness(minutes, late) : "waits";
  const make = toMake(t);
  const changed = t.items.filter((i) => i.changed);
  // What was chosen with something hangs under it.
  const top = t.items.filter((i) => !i.servedAt && !t.items.some((x) => x.id === i.parent));
  const courses = [...new Set(top.map((i) => i.course))].sort((a, b) => (a ?? 0) - (b ?? 0));
  const about = ticketAbout(t);
  return (
    <li className={`overflow-hidden rounded-[18px] border bg-white transition-shadow dark:bg-zinc-900 ${isNew ? "border-accent ring-4 ring-accent/30 dark:border-brand-mint" : "border-border dark:border-white/10"}`} data-testid="ticket" data-late={look}>
      <div className={`flex items-start gap-2 py-2.5 pe-1.5 ps-4 ${HEAD[look]}`}>
        <div className="min-w-0 flex-1 py-1">
          <h2 className="truncate text-xl font-extrabold leading-6">{ticketTitle(t)}</h2>
          {about && <p className="mt-0.5 text-[15px] leading-5">{about}</p>}
        </div>
        {since && (
          <p className="shrink-0 py-1 text-xl font-extrabold leading-6 tabular-nums" aria-label={`Waiting ${minutes} minutes`}>
            {minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`}
          </p>
        )}
        <button type="button" aria-label={`Print ${ticketTitle(t)}`} onClick={onPrint} className="-mb-1 -mt-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl active:bg-black/10">
          <Printer className="size-5" aria-hidden="true" />
        </button>
      </div>
      {changed.length > 0 && (
        <div className="flex items-center gap-2 border-b border-warning-text/20 bg-warning-bg py-1.5 pe-2 ps-4 text-warning-text dark:bg-amber-950 dark:text-amber-200">
          <p className="min-w-0 flex-1 text-base font-bold">Changed</p>
          <button type="button" onClick={() => onSeen(changed.map((i) => i.id))} className="min-h-11 cursor-pointer rounded-xl bg-white px-5 text-base font-bold text-warning-text dark:bg-white/15 dark:text-amber-100">
            Seen
          </button>
        </div>
      )}
      {t.note && <p className={`border-b border-border-light px-4 py-2.5 text-base font-medium dark:border-white/5 ${TITLE}`}>{t.note}</p>}
      <ul className="py-1">
        {courses.map((c) => {
          const items = top.filter((i) => i.course === c);
          const waits = items.every((i) => !i.calledAt);
          return [
            c !== null && (
              <li key={`c${c}`} className={`px-4 pt-2 text-sm font-bold ${SOFT}`}>
                {courseName(c)}
                {waits && ", not yet"}
              </li>
            ),
            ...items.map((i) => <Item key={i.id} item={i} under={t.items.filter((x) => x.parent === i.id)} station={stationName(i.stationId)} onReady={onReady} onBack={onBack} />),
          ];
        })}
      </ul>
      {make.length > 0 && (
        <div className="p-2 pt-1">
          <button type="button" onClick={() => onReady(make.map((i) => i.id))} className={`${MAIN} !min-h-14 !rounded-[14px]`}>
            <CheckCheck className="size-6" aria-hidden="true" />
            {t.items.some((i) => !i.calledAt && i.quantity > 0) ? "These are ready" : "All ready"}
          </button>
        </div>
      )}
    </li>
  );
}

function Item({ item: i, under, station, onReady, onBack }: { item: KitchenItem; under: KitchenItem[]; station: string | null; onReady: (ids: number[]) => void; onBack: (ids: number[]) => void }) {
  const off = i.quantity === 0;
  const done = !off && !!i.readyAt;
  const note = "block text-base font-bold text-warning-text dark:text-amber-300";
  return (
    <li>
      <button type="button" disabled={off} aria-pressed={done} onClick={() => (done ? onBack([i.id]) : onReady([i.id]))} className={`flex min-h-[56px] w-full items-start gap-3 px-4 py-2.5 text-start transition-colors enabled:cursor-pointer enabled:active:bg-accent-tint dark:enabled:active:bg-accent/20 ${!i.calledAt || done ? "opacity-55" : ""}`}>
        <span className={`flex h-8 min-w-8 shrink-0 items-center justify-center rounded-lg px-1.5 text-lg font-extrabold tabular-nums ${done ? "bg-accent text-white" : off ? "bg-warning-bg text-warning-text dark:bg-amber-950 dark:text-amber-200" : "bg-text-primary text-white dark:bg-white dark:text-zinc-900"}`}>
          {done ? <Check className="size-5" strokeWidth={3} aria-label="Ready" /> : off ? i.cancelled : i.quantity}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-lg font-bold leading-8 ${off || done ? "line-through" : ""} ${TITLE}`}>
            {done && i.quantity > 1 && `${i.quantity} x `}
            {i.name}
          </span>
          {i.variantLabel && <span className={`block text-base ${SOFT}`}>{i.variantLabel}</span>}
          {under.map((u) => (
            <span key={u.id} className={`block text-base ${u.quantity === 0 ? "line-through" : ""} ${TITLE}`}>
              {u.quantity !== i.quantity && u.quantity > 0 && `${u.quantity} x `}
              {[u.name, u.variantLabel].filter(Boolean).join(", ")}
              {u.note && <span className={note}>{u.note}</span>}
            </span>
          ))}
          {i.with && <span className={`block text-base ${SOFT}`}>With {i.with}</span>}
          {i.note && <span className={note}>{i.note}</span>}
          {off ? <span className={note}>Taken off, do not make it</span> : i.changed && i.cancelled > 0 && <span className={note}>{i.cancelled} taken off</span>}
          {station && <span className={`block text-sm ${SOFT}`}>{station}</span>}
        </span>
      </button>
    </li>
  );
}

function Empty({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <ChefHat className="size-12 text-text-faint" strokeWidth={1.4} aria-hidden="true" />
      <div className="max-w-sm space-y-1.5">
        <h2 className={`text-xl font-bold ${TITLE}`}>{title}</h2>
        <p className={`text-base ${SOFT}`}>{text}</p>
      </div>
      {children && <div className="w-full max-w-xs">{children}</div>}
    </div>
  );
}

function Choice({ text, about, on, set }: { text: string; about?: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <div className="flex min-h-[56px] items-center gap-3 rounded-[14px] border border-border px-4 py-2.5 dark:border-white/10">
      <span className="min-w-0 flex-1">
        <span className={`block text-base font-semibold ${TITLE}`}>{text}</span>
        {about && <span className={`block text-[15px] ${SOFT}`}>{about}</span>}
      </span>
      <Toggle checked={on} onChange={set} label={text} />
    </div>
  );
}

function useTick() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

// A browser stays silent until somebody has touched the page once.
function useBell(on: boolean) {
  const [silent, setSilent] = useState(() => typeof navigator !== "undefined" && !(navigator.userActivation?.hasBeenActive ?? true));
  const ring = useCallback(() => {
    if (!on) return;
    try {
      new Audio("/new-order.wav").play().then(
        () => setSilent(false),
        () => setSilent(true),
      );
    } catch {
      setSilent(true);
    }
  }, [on]);
  const unlock = useCallback(() => setSilent(false), []);
  return { ring, silent, unlock };
}

// A screen on the wall must not go to sleep.
function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let live = true;
    const ask = () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      navigator.wakeLock.request("screen").then(
        (l) => {
          if (live) lock = l;
          else void l.release();
        },
        // Battery saver: the device decides.
        () => {},
      );
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, []);
}
