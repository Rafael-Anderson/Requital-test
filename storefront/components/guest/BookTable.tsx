"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { bookTable, cancelMyTable, getBookingTimes, getMyTable, HttpError } from "@/lib/api";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import { guestKey, type BookingInfo, type MyTable } from "@/lib/guest";
import { localeFor, tn, useLanguage, useT } from "@/lib/i18n";
import { useShop } from "@/lib/shop-context";
import { BIG, Count, FAINT, INPUT, PANEL, QUIET, TINT } from "./parts";

const later = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

export default function BookTable({ info }: { info: BookingInfo | null }) {
  const token = useSearchParams().get("token");
  return (
    <StorefrontPageShell variant="medium">
      {token ? <Mine key={token} token={token} canBook={!!info} /> : info?.outlets.length ? <Form info={info} /> : <Closed />}
    </StorefrontPageShell>
  );
}

function Closed() {
  const t = useT();
  return (
    <div className="space-y-2 py-10 text-center">
      <h1 className="text-2xl font-bold">{t("Book a table")}</h1>
      <p className={`text-base ${FAINT}`}>{t("Tables cannot be booked online at the moment. Please call us.")}</p>
    </div>
  );
}

function Form({ info }: { info: BookingInfo }) {
  const t = useT();
  const language = useLanguage();
  const { shopSlug, shopBasePath } = useShop();
  const [key, setKey] = useState(guestKey);
  const [outletId, setOutletId] = useState(info.outlets[0].id);
  const [guests, setGuests] = useState(2);
  const [day, setDay] = useState(info.today);
  const [asked, setAsked] = useState<{ of: string; times: string[] | null } | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [who, setWho] = useState({ name: "", phone: "", note: "" });
  const [sending, setSending] = useState(false);
  const [says, setSays] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const outlet = info.outlets.find((o) => o.id === outletId)!;
  const wanted = `${outletId}|${day}|${guests}|${turn}`;
  const times = asked?.of === wanted ? asked.times : undefined;

  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      getBookingTimes(shopSlug, outletId, day, guests).then(
        (r) => live && setAsked({ of: wanted, times: r.times }),
        () => live && setAsked({ of: wanted, times: null }),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [shopSlug, outletId, day, guests, wanted]);
  const chosen = at && times?.includes(at) ? at : null;

  const locale = localeFor(language);
  const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: info.timezone, ...(language === "en" && { hour12: true }) });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const days = Array.from({ length: 7 }, (_, i) => later(info.today, i)).filter((d) => d <= info.lastDay);
  const choice = (on: boolean) => `min-h-14 cursor-pointer rounded-2xl border-2 px-2 py-2 text-base font-semibold leading-tight tabular-nums ${on ? "border-foreground bg-foreground text-background" : "border-stroke bg-background"}`;
  const head = "mb-2 block text-lg font-bold";

  async function book(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen) return;
    setSending(true);
    setSays(null);
    try {
      const { token } = await bookTable(shopSlug, { key, outletId, startsAt: chosen, guests, name: who.name.trim(), phone: who.phone.trim(), ...(who.note.trim() && { note: who.note.trim() }) });
      // A page of its own, so it can be saved and opened again.
      window.location.assign(`${shopBasePath}/book-a-table?token=${token}`);
    } catch (err) {
      if (err instanceof HttpError) {
        setKey(guestKey());
        if (err.code === "booking_taken") {
          setAt(null);
          setTurn((n) => n + 1);
        }
      }
      setSays(err instanceof HttpError ? err.message : t("No answer. Check the internet on your phone and try again."));
      setSending(false);
    }
  }

  return (
    <form onSubmit={book} className="space-y-8 pb-6">
      <h1 className="text-3xl font-bold">{t("Book a table")}</h1>
      {info.outlets.length > 1 && (
        <fieldset>
          <legend className={head}>{t("Where")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {info.outlets.map((o) => (
              <button
                key={o.id}
                type="button"
                aria-pressed={o.id === outletId}
                onClick={() => {
                  setOutletId(o.id);
                  setGuests(Math.min(guests, o.maxGuests));
                }}
                className={choice(o.id === outletId)}
              >
                {o.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div>
        <span className={head}>{t("How many people?")}</span>
        <Count value={guests} max={outlet.maxGuests} onChange={setGuests} label={t("How many people?")} />
        {guests >= outlet.maxGuests && (
          <p className={`mt-2 text-[15px] ${FAINT}`}>
            {t("More people? Please call us.")}{" "}
            {outlet.phone && (
              <a href={`tel:${outlet.phone}`} dir="ltr" className="tap font-semibold underline">
                {outlet.phone}
              </a>
            )}
          </p>
        )}
      </div>
      <fieldset>
        <legend className={head}>{t("Which day?")}</legend>
        <div className="grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
          {days.map((d, i) => (
            <button key={d} type="button" aria-pressed={d === day} onClick={() => setDay(d)} className={choice(d === day)}>
              {i === 0 ? t("Today") : weekday.format(new Date(`${d}T00:00:00Z`))}
              <span className="block text-sm font-medium">{date.format(new Date(`${d}T00:00:00Z`))}</span>
            </button>
          ))}
        </div>
        {info.lastDay > days[days.length - 1] && (
          <label className="mt-3 block">
            <span className={`mb-1 block text-[15px] ${FAINT}`}>{t("Or another day")}</span>
            <input type="date" min={info.today} max={info.lastDay} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={INPUT} />
          </label>
        )}
      </fieldset>
      <fieldset aria-busy={times === undefined}>
        <legend className={head}>{t("What time?")}</legend>
        {times === undefined ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className={`h-14 animate-pulse rounded-2xl motion-reduce:animate-none ${TINT}`} />
            ))}
          </div>
        ) : times === null ? (
          <button type="button" onClick={() => setTurn((n) => n + 1)} className={QUIET}>
            {t("The times could not be loaded. Try again")}
          </button>
        ) : times.length ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-testid="booking-times">
            {times.map((x) => (
              <button key={x} type="button" aria-pressed={x === chosen} onClick={() => setAt(x)} className={choice(x === chosen)}>
                {clock.format(new Date(x))}
              </button>
            ))}
          </div>
        ) : (
          <p className={`rounded-2xl p-4 text-base ${TINT}`}>{t("No table is free on this day. Try another day or fewer people.")}</p>
        )}
      </fieldset>
      {chosen && (
        <div className="space-y-4">
          <label className="block">
            <span className={head}>{t("Your name")}</span>
            <input required minLength={2} maxLength={80} autoComplete="name" value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} className={INPUT} />
          </label>
          <label className="block">
            <span className={head}>{t("Your phone number")}</span>
            <input required type="tel" maxLength={20} autoComplete="tel" value={who.phone} onChange={(e) => setWho({ ...who, phone: e.target.value })} className={INPUT} />
          </label>
          <label className="block">
            <span className={head}>{t("Anything we should know?")}</span>
            <input maxLength={255} value={who.note} onChange={(e) => setWho({ ...who, note: e.target.value })} className={INPUT} placeholder={t("For example: a birthday, a baby chair")} />
          </label>
        </div>
      )}
      {says && (
        <p role="alert" className={`rounded-2xl p-4 text-base font-semibold ${TINT}`}>
          {says}
        </p>
      )}
      <div className="space-y-2">
        <button type="submit" disabled={!chosen || sending} className={BIG}>
          {sending ? t("Sending…") : info.asks ? t("Ask for this table") : t("Book this table")}
        </button>
        <p className={`text-[15px] ${FAINT}`}>
          {info.asks ? `${t("The restaurant answers you.")} ` : ""}
          {t("The table is yours for {n} minutes. We use your name and number for this booking only.", { n: info.minutes })}
        </p>
      </div>
    </form>
  );
}

function Mine({ token, canBook }: { token: string; canBook: boolean }) {
  const t = useT();
  const language = useLanguage();
  const { shopSlug, shopBasePath } = useShop();
  const [mine, setMine] = useState<MyTable | "gone" | "failed" | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const waiting = typeof mine === "object" && mine?.status === "waiting";
  useEffect(() => {
    let live = true;
    const ask = () => getMyTable(shopSlug, token).then((m) => live && setMine(m), (err) => live && setMine((now) => (now && typeof now === "object" ? now : err instanceof HttpError && err.status === 404 ? "gone" : "failed")));
    void ask();
    const id = waiting ? setInterval(() => document.visibilityState === "visible" && ask(), 20_000) : undefined;
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [shopSlug, token, waiting, turn]);

  if (!mine) return <p className={`py-16 text-center text-base ${FAINT}`}>{t("Loading…")}</p>;
  const again = canBook && (
    <a href={`${shopBasePath}/book-a-table`} className={QUIET}>
      {t("Book another table")}
    </a>
  );
  if (mine === "gone" || mine === "failed")
    return (
      <div className="space-y-4 py-10 text-center">
        <h1 className="text-2xl font-bold">{mine === "gone" ? t("This booking was not found") : t("Your booking could not be loaded")}</h1>
        {mine === "gone" ? again : <button type="button" onClick={() => setTurn((n) => n + 1)} className={BIG}>{t("Try again")}</button>}
      </div>
    );
  const when = new Date(mine.startsAt);
  const locale = localeFor(language);
  const title = {
    waiting: t("The restaurant has your request"),
    confirmed: t("Your table is booked"),
    seated: t("Your table is booked"),
    refused: t("Sorry, there is no table for this time"),
    cancelled: t("This booking is cancelled"),
    no_show: t("This booking is over"),
  }[mine.status];
  const canCancel = !mine.over && when > new Date() && (mine.status === "waiting" || mine.status === "confirmed");
  async function cancel() {
    setBusy(true);
    setFailed(false);
    try {
      setMine(await cancelMyTable(shopSlug, token));
      setAsking(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6 pb-6" data-testid="my-booking">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold leading-tight">{title}</h1>
        {mine.status === "waiting" && <p className={`text-base ${FAINT}`}>{t("It is not booked yet. This page changes when they answer. Keep it open, or save the link.")}</p>}
        {mine.status === "confirmed" && !mine.over && <p className={`text-base ${FAINT}`}>{t("Save this page: you can cancel here.")}</p>}
      </div>
      <dl className={`${PANEL} divide-y divide-stroke px-5 text-lg [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:py-3.5 [&_dd]:text-end [&_dd]:font-bold`}>
        <div>
          <dt className={FAINT}>{t("Day")}</dt>
          <dd>{new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: mine.timezone }).format(when)}</dd>
        </div>
        <div>
          <dt className={FAINT}>{t("Time")}</dt>
          <dd>{new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: mine.timezone, ...(language === "en" && { hour12: true }) }).format(when)}</dd>
        </div>
        <div>
          <dt className={FAINT}>{t("People")}</dt>
          <dd>{tn(mine.guests, "1 person", "{n} people", t)}</dd>
        </div>
        <div>
          <dt className={FAINT}>{t("Where")}</dt>
          <dd>{mine.outlet}</dd>
        </div>
        {mine.phone && (
          <div>
            <dt className={FAINT}>{t("Phone")}</dt>
            <dd>
              <a href={`tel:${mine.phone}`} dir="ltr" className="tap underline">
                {mine.phone}
              </a>
            </dd>
          </div>
        )}
      </dl>
      {canCancel &&
        (asking ? (
          <div className={`space-y-3 rounded-2xl p-5 ${TINT}`}>
            <p className="text-lg font-bold">{t("Cancel this booking?")}</p>
            <button type="button" disabled={busy} onClick={() => void cancel()} className={BIG}>
              {t("Yes, cancel it")}
            </button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)} className={QUIET}>
              {t("Keep the table")}
            </button>
            {failed && <p role="alert">{t("No answer. Check the internet on your phone and try again.")}</p>}
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className={QUIET}>
            {t("Cancel the booking")}
          </button>
        ))}
      {!canCancel && again}
    </div>
  );
}
