"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarOff, CalendarPlus, ChevronLeft, ChevronRight, Phone, StickyNote, UsersRound } from "lucide-react";
import AppLoading from "@/components/AppLoading";
import { CARD, MAIN, PLAIN, SOFT, TITLE } from "@/components/phone/look";
import { CHOICE, FIELD, RoundButton, chosen } from "@/components/pos/parts";
import { Stepper } from "@/components/pos/sheets";
import { BranchSheet, PosNotReady, usePosStart } from "@/components/pos/TillApp";
import { Page } from "@/components/pos/TillPages";
import Sheet from "@/components/ui/Sheet";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import { whatsappShareUrl } from "@/lib/draft-share";
import type { BookingStatus, PosBooking, PosBookingDay, PosPlan } from "@/lib/pos-types";
import { newKey, noAnswer } from "@/lib/till";

const SAYS: Record<BookingStatus, { label: string; look: string }> = {
  waiting: { label: "Needs an answer", look: "bg-warning-bg text-warning-text dark:bg-amber-950 dark:text-amber-200" },
  confirmed: { label: "Booked", look: "bg-accent-tint text-accent-text dark:bg-accent/25 dark:text-brand-mint" },
  seated: { label: "Here", look: "bg-accent text-white" },
  refused: { label: "Said no", look: "bg-border-light text-text-secondary dark:bg-white/10 dark:text-zinc-300" },
  cancelled: { label: "Cancelled", look: "bg-border-light text-text-secondary dark:bg-white/10 dark:text-zinc-300" },
  no_show: { label: "Did not come", look: "bg-border-light text-text-secondary dark:bg-white/10 dark:text-zinc-300" },
};
const people = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const longDay = (day: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** Who comes when: say yes or no, seat them, or write one down. */
export default function BookingsPage() {
  const router = useRouter();
  const { start, problem, outletId, choose, retry } = usePosStart();
  if (problem) return <PosNotReady problem={problem} onRetry={retry} />;
  if (!start) return <AppLoading />;
  if (!outletId)
    return (
      <main className="min-h-dvh bg-page dark:bg-zinc-950">
        <BranchSheet start={start} now={null} onPick={choose} onClose={() => router.push("/")} />
      </main>
    );
  return <Day key={outletId} outletId={outletId} online={start.bookings} />;
}

function Day({ outletId, online }: { outletId: number; online: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [wanted, setWanted] = useState<string>();
  const [data, setData] = useState<PosBookingDay | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [table, setTable] = useState<{ of: PosBooking; seat: boolean } | null>(null);
  const [plan, setPlan] = useState<PosPlan | null>(null);

  const load = useCallback(
    () =>
      pos
        .bookings(outletId, wanted)
        .then((d) => {
          setData(d);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [outletId, wanted],
  );
  useEffect(() => {
    void load();
    const id = setInterval(() => document.visibilityState === "visible" && void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    let live = true;
    pos.plan(outletId).then((p) => live && setPlan(p), () => {});
    return () => {
      live = false;
    };
  }, [outletId]);

  async function run(work: () => Promise<unknown>, said?: string) {
    setBusy(true);
    try {
      await work();
      if (said) toast(said);
      return true;
    } catch (err) {
      toast(noAnswer(err) ? "No answer. Try again when the internet is back." : (err as Error).message, "error");
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  }
  const seat = (b: PosBooking, tableId: number) =>
    run(async () => {
      await pos.seatBooking(b.id, newKey(), tableId);
      router.push("/pos");
    }, "The table is open");
  async function setStatus(b: PosBooking, status: "confirmed" | "refused" | "cancelled" | "no_show") {
    const ask = { confirmed: null, refused: "Say no", cancelled: "Cancel it", no_show: "They did not come" }[status];
    if (ask && !(await confirmDialog({ title: `${ask}: ${b.name || "this booking"}?`, message: "The table is free again for this time.", confirmLabel: ask, destructive: true }))) return;
    await run(() => pos.bookingStatus(b.id, status), status === "confirmed" ? "Booked. You can tell them on WhatsApp." : "Saved");
  }

  const day = data?.day ?? wanted;
  const time = (at: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: data?.timezone }).format(new Date(at));
  const coming = data?.bookings.filter((b) => b.status === "waiting" || b.status === "confirmed" || b.status === "seated") ?? [];
  const rest = data?.bookings.filter((b) => !coming.includes(b)) ?? [];
  const go = (by: number) => day && setWanted(shift(day, by));

  const card = (b: PosBooking) => {
    const open = b.status === "waiting" || b.status === "confirmed";
    return (
      <li key={b.id} className={`${CARD} p-4`} data-testid="booking">
        <div className="flex items-start gap-3">
          <span className={`w-[4.5rem] shrink-0 text-2xl font-extrabold tabular-nums leading-tight ${TITLE}`}>{time(b.startsAt)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <h3 className={`min-w-0 break-words text-lg font-bold leading-tight ${TITLE}`}>{b.name || "Name removed"}</h3>
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${SAYS[b.status].look}`}>{SAYS[b.status].label}</span>
            </div>
            <p className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[15px] ${SOFT}`}>
              <span className="flex items-center gap-1.5">
                <UsersRound className="size-4" aria-hidden="true" />
                {people(b.guests)}
              </span>
              <span className={b.table ? "" : "font-semibold text-warning-text dark:text-amber-300"}>{b.table ? `Table ${b.table.name}` : "No table yet"}</span>
              {b.phone && (
                <a href={`tel:${b.phone}`} dir="ltr" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-accent-text dark:text-brand-mint">
                  <Phone className="size-4" aria-hidden="true" />
                  {b.phone}
                </a>
              )}
            </p>
            {b.note && (
              <p className={`mt-1 flex items-start gap-1.5 break-words text-[15px] ${TITLE}`}>
                <StickyNote className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {b.note}
              </p>
            )}
          </div>
        </div>
        {(open || b.message) && (
          <div className="mt-3 flex flex-wrap gap-2 [&>*]:min-w-[8.5rem] [&>*]:flex-1">
            {b.status === "waiting" && (
              <>
                <button type="button" disabled={busy} onClick={() => void setStatus(b, "refused")} className={PLAIN}>
                  Say no
                </button>
                <button type="button" disabled={busy} onClick={() => void setStatus(b, "confirmed")} className={`${MAIN} !min-h-[52px] !rounded-[14px] !text-base`}>
                  Say yes
                </button>
              </>
            )}
            {b.status === "confirmed" && (
              <button type="button" disabled={busy} onClick={() => (b.table ? void seat(b, b.table.id) : setTable({ of: b, seat: true }))} className={`${MAIN} !min-h-[52px] !rounded-[14px] !text-base`}>
                They are here
              </button>
            )}
            {b.message && (
              <a href={whatsappShareUrl(b.phone, b.message)} target="_blank" rel="noreferrer" className={PLAIN}>
                Send on WhatsApp
              </a>
            )}
            {open && (
              <button type="button" disabled={busy} onClick={() => setTable({ of: b, seat: false })} className={PLAIN}>
                {b.table ? "Another table" : "Choose a table"}
              </button>
            )}
            {b.status === "confirmed" && (
              <button type="button" disabled={busy} onClick={() => void setStatus(b, new Date(b.startsAt) < new Date() ? "no_show" : "cancelled")} className={PLAIN}>
                {new Date(b.startsAt) < new Date() ? "Did not come" : "Cancel"}
              </button>
            )}
          </div>
        )}
        {b.status === "no_show" && (
          <button type="button" disabled={busy} onClick={() => setTable({ of: b, seat: true })} className={`${PLAIN} mt-3`}>
            They came after all
          </button>
        )}
      </li>
    );
  };

  return (
    <Page title="Table bookings" back={{ label: "Back to the till", href: "/pos" }} action={<RoundButton label="Add a booking" icon={CalendarPlus} tone="tint" disabled={!data} onClick={() => setAdding(true)} className="me-1" />}>
      <div className="space-y-4">
        <div className="flex items-center gap-1">
          <RoundButton label="The day before" icon={ChevronLeft} className="rtl:rotate-180" onClick={() => go(-1)} />
          <label className="min-w-0 flex-1">
            <span className="sr-only">Day</span>
            <input type="date" value={day ?? ""} onChange={(e) => e.target.value && setWanted(e.target.value)} className={`${FIELD} text-center font-semibold`} />
          </label>
          <RoundButton label="The day after" icon={ChevronRight} className="rtl:rotate-180" onClick={() => go(1)} />
        </div>
        {failed && !data ? (
          <div className="space-y-3 py-10 text-center">
            <p className={`text-base ${SOFT}`}>The bookings could not be loaded.</p>
            <button type="button" onClick={() => void load()} className={PLAIN}>
              Try again
            </button>
          </div>
        ) : !data ? (
          <div className="h-72 animate-pulse rounded-[18px] bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the bookings" />
        ) : (
          <>
            {data.waiting.count > 0 && data.waiting.firstDay && data.waiting.firstDay !== data.day && (
              <button type="button" onClick={() => setWanted(data.waiting.firstDay!)} className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-[18px] bg-warning-bg px-4 py-2 text-start text-base font-semibold text-warning-text dark:bg-amber-950 dark:text-amber-200">
                {data.waiting.count === 1 ? "A booking needs an answer" : `${data.waiting.count} bookings need an answer`}
                <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden="true" />
              </button>
            )}
            <div className="flex items-baseline justify-between gap-3">
              <h2 className={`text-xl font-bold ${TITLE}`}>{data.day === data.today ? "Today" : longDay(data.day)}</h2>
              <p className={`text-[15px] ${SOFT}`}>{coming.length ? `${coming.length} ${coming.length === 1 ? "booking" : "bookings"}, ${people(coming.reduce((n, b) => n + b.guests, 0))}` : ""}</p>
            </div>
            {data.closed && <p className="rounded-[18px] bg-warning-bg p-4 text-base font-medium text-warning-text dark:bg-amber-950 dark:text-amber-200">The website takes no bookings for this day. You can still add one yourself.</p>}
            {coming.length ? <ul className="space-y-3">{coming.map(card)}</ul> : <p className={`py-8 text-center text-base ${SOFT}`}>Nobody has booked for this day.</p>}
            {rest.length > 0 && (
              <details>
                <summary className={`flex min-h-12 cursor-pointer items-center text-base font-semibold ${SOFT}`}>Cancelled and the like ({rest.length})</summary>
                <ul className="mt-2 space-y-3">{rest.map(card)}</ul>
              </details>
            )}
            <button type="button" onClick={() => setAdding(true)} className={PLAIN}>
              <CalendarPlus className="size-5" aria-hidden="true" />
              Add a booking
            </button>
            {online && data.day >= data.today && (
              <button type="button" disabled={busy} onClick={() => void run(() => pos.closeBookings(outletId, data.day, !data.closed), data.closed ? "The website takes bookings for this day again" : "The website takes no more bookings for this day")} className={PLAIN}>
                <CalendarOff className="size-5" aria-hidden="true" />
                {data.closed ? "Take bookings for this day again" : "Take no more bookings for this day"}
              </button>
            )}
          </>
        )}
      </div>
      {adding && data && (
        <AddSheet
          day={data.day < data.today ? data.today : data.day}
          today={data.today}
          busy={busy}
          onClose={() => setAdding(false)}
          onSave={async (b) => {
            if (!(await run(() => pos.addBooking({ ...b, outletId }), "Booked"))) return;
            setAdding(false);
            setWanted(b.day);
          }}
        />
      )}
      {table && (
        <Sheet title={table.seat ? "Which table?" : `A table for ${table.of.name || "this booking"}`} subtitle={people(table.of.guests)} onClose={() => setTable(null)}>
          <div className="space-y-4 px-1 pb-4">
            {plan?.floors.filter((f) => f.tables.length).map((f) => (
              <div key={f.id}>
                <h3 className={`mb-2 text-[15px] font-semibold ${SOFT}`}>{f.name}</h3>
                <div className="grid grid-cols-3 gap-2">
                  {f.tables.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      disabled={busy}
                      aria-pressed={t.id === table.of.table?.id}
                      onClick={async () => {
                        const { of, seat: now } = table;
                        if (await (now ? seat(of, t.id!) : run(() => pos.bookingTable(of.id, t.id!), `Table ${t.name}`))) setTable(null);
                      }}
                      className={`${CHOICE} ${chosen(t.id === table.of.table?.id)} py-2 leading-tight`}
                    >
                      {t.name}
                      <span className={`block text-sm font-medium ${t.seats < table.of.guests ? "text-warning-text dark:text-amber-300" : SOFT}`}>{t.seats} seats</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!plan?.floors.some((f) => f.tables.length) && <p className={`py-6 text-center text-base ${SOFT}`}>There are no tables yet. Draw them first.</p>}
          </div>
        </Sheet>
      )}
    </Page>
  );
}

function AddSheet({ day, today, busy, onClose, onSave }: { day: string; today: string; busy: boolean; onClose: () => void; onSave: (b: { key: string; day: string; time: string; guests: number; name: string; phone?: string; note?: string }) => void }) {
  // One key per form: pressed twice, or sent again after no answer, it is one booking.
  const [key] = useState(newKey);
  const [form, setForm] = useState({ day, time: "19:00", guests: 2, name: "", phone: "", note: "" });
  const label = `mb-1.5 block text-[15px] font-semibold ${TITLE}`;
  return (
    <Sheet title="Add a booking" onClose={onClose}>
      <form
        className="space-y-4 px-1 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ key, day: form.day, time: form.time, guests: form.guests, name: form.name.trim(), ...(form.phone.trim() && { phone: form.phone.trim() }), ...(form.note.trim() && { note: form.note.trim() }) });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0">
            <span className={label}>Day</span>
            <input type="date" required min={today} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} className={`${FIELD} !px-3`} />
          </label>
          <label className="min-w-0">
            <span className={label}>Time</span>
            <input type="time" required value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} className={`${FIELD} !px-3`} />
          </label>
        </div>
        <div>
          <span className={label}>How many people?</span>
          <Stepper value={form.guests} onChange={(guests) => setForm({ ...form, guests: Math.min(500, guests) })} />
        </div>
        <label className="block">
          <span className={label}>Name</span>
          <input required maxLength={80} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={FIELD} />
        </label>
        <label className="block">
          <span className={label}>Phone, if you like</span>
          <input type="tel" maxLength={20} autoComplete="off" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={FIELD} />
        </label>
        <label className="block">
          <span className={label}>Note, if you like</span>
          <input maxLength={255} autoComplete="off" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={FIELD} placeholder="For example: birthday, baby chair" />
        </label>
        <button type="submit" disabled={busy || !form.name.trim() || !form.day || !form.time} className={MAIN}>
          Book the table
        </button>
      </form>
    </Sheet>
  );
}
