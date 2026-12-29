"use client";

import { useId, useState, type FormEvent } from "react";
import { HttpError, acceptQuote, askAboutQuote, declineQuote, payQuote } from "@/lib/api";
import type { QuoteBill, QuotePage, Strokes } from "@/lib/company-sales";
import { BUTTON_PRIMARY_CLASS, FIELD_CLASS, TEXTAREA_CLASS } from "@/lib/form-styles";
import { localeFor, rich, useLanguage, useT } from "@/lib/i18n";
import { Money, QUIET_BUTTON_CLASS, SHEET_CLASS } from "./Parts";
import SignaturePad from "./SignaturePad";

const MIN_POINTS = 5;
interface Link {
  shopSlug: string;
  token: string;
}

// One request at a time, and its message when it fails. A changed or expired quote is
// not a mistake of the person: the page shows the new one.
function useSend(onMoved?: (message: string) => void) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof HttpError && err.code?.startsWith("quote_") && onMoved) onMoved(err.message);
      else setError(err instanceof Error ? err.message : t("Something went wrong. Please try again."));
    }
    setBusy(false);
  }
  return { busy, error, setError, send };
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-red-600">
      {text}
    </p>
  ) : null;
}

export function AcceptQuote({
  shopSlug,
  token,
  version,
  person,
  extras,
  bill,
  currency,
  onDone,
  onMoved,
}: Link & {
  version: number;
  person: string | null;
  extras: string[];
  bill: QuoteBill | null;
  currency: string;
  onDone: (page: QuotePage) => void;
  onMoved: (message: string) => void;
}) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(person ?? "");
  const [draw, setDraw] = useState(false);
  const [strokes, setStrokes] = useState<Strokes>([]);
  const { busy, error, setError, send } = useSend(onMoved);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!bill) return;
    const said = name.trim();
    if (!said) return setError(t("Enter your name"));
    if (draw && strokes.reduce((n, l) => n + l.length, 0) < MIN_POINTS) return setError(t("Sign in the box first"));
    void send(async () => {
      onDone(await acceptQuote(shopSlug, token, { version, extras, total: bill.total, name: said, ...(draw ? { drawn: strokes } : { typed: said }) }));
    });
  }

  return (
    <form onSubmit={submit} className={`${SHEET_CLASS} space-y-4`} noValidate>
      <h2 className="text-xl font-semibold">{t("Accept and sign")}</h2>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium">
          {t("Your full name")}
        </label>
        <input id={`${id}-name`} value={name} maxLength={191} autoComplete="name" onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} />
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t("Your signature")}</legend>
        <div className="mb-3 inline-grid grid-cols-2 rounded-lg border border-stroke p-1">
          {[false, true].map((d) => (
            <label key={String(d)} className={`flex min-h-10 cursor-pointer items-center justify-center rounded-md px-4 text-sm font-medium has-focus-visible:outline-2 ${draw === d ? "bg-accent text-accent-foreground" : ""}`}>
              <input type="radio" name={`${id}-how`} checked={draw === d} onChange={() => setDraw(d)} className="sr-only" />
              {d ? t("Draw it") : t("Type it")}
            </label>
          ))}
        </div>
        {draw ? (
          <SignaturePad value={strokes} onChange={setStrokes} />
        ) : (
          <p className="flex h-28 items-center justify-center overflow-hidden rounded-lg border border-stroke px-4 text-center font-serif text-3xl italic">
            {name.trim() || <span className="font-sans text-sm not-italic text-zinc-500">{t("Your name above is your signature")}</span>}
          </p>
        )}
      </fieldset>
      <p className="text-sm text-zinc-500">{t("By signing you accept version {version} of this quote, with its terms. We keep your name, the time and what you signed.", { version })}</p>
      <Problem text={error} />
      <button type="submit" disabled={busy || !bill} className={`${BUTTON_PRIMARY_CLASS} h-12 w-full max-md:h-12`}>
        {busy ? (
          t("Sending…")
        ) : (
          rich(t("Accept for {amount}"), { amount: bill ? <Money amount={bill.total} currency={currency} /> : "…" })
        )}
      </button>
    </form>
  );
}

export function DeclineQuote({ shopSlug, token, version, person, onDone, onMoved }: Link & { version: number; person: string | null; onDone: (page: QuotePage) => void; onMoved: (message: string) => void }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { busy, error, send } = useSend(onMoved);

  if (!open)
    return (
      <p className="text-center">
        <button type="button" onClick={() => setOpen(true)} className="tap cursor-pointer text-sm text-zinc-600 underline">
          {t("Decline this quote")}
        </button>
      </p>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send(async () => onDone(await declineQuote(shopSlug, token, { version, name: person ?? undefined, reason: reason.trim() || undefined })));
      }}
      className={`${SHEET_CLASS} space-y-4`}
    >
      <h2 className="text-xl font-semibold">{t("Decline this quote")}</h2>
      <div>
        <label htmlFor={`${id}-why`} className="mb-1 block text-sm font-medium">
          {t("Why? This helps the shop make a better offer (optional)")}
        </label>
        <textarea id={`${id}-why`} rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={TEXTAREA_CLASS} />
      </div>
      <Problem text={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="h-10 max-md:h-11 cursor-pointer rounded-lg border border-red-300 px-4 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50">
          {busy ? t("Sending…") : t("Decline")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={QUIET_BUTTON_CLASS}>
          {t("Go back")}
        </button>
      </div>
    </form>
  );
}

export function QuoteTalk({ shopSlug, token, page, onPage }: Link & { page: QuotePage; onPage: (page: QuotePage) => void }) {
  const t = useT();
  const id = useId();
  const language = useLanguage();
  const [name, setName] = useState(page.quote.person ?? "");
  const [text, setText] = useState("");
  const { busy, error, setError, send } = useSend();
  const when = new Intl.DateTimeFormat(localeFor(language), { dateStyle: "medium", timeStyle: "short" });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError(t("Enter your name"));
    if (!text.trim()) return setError(t("Enter your question"));
    void send(async () => {
      onPage(await askAboutQuote(shopSlug, token, { name: name.trim(), text: text.trim() }));
      setText("");
    });
  }

  return (
    <section className={`${SHEET_CLASS} space-y-4`}>
      <h2 className="text-xl font-semibold">{t("Ask a question")}</h2>
      {page.talk.length > 0 && (
        <ul className="space-y-3" aria-live="polite">
          {page.talk.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${m.fromShop ? "bg-accent/10" : "ms-auto border border-stroke"}`}>
              <p className="font-medium"><bdi>{m.fromShop ? page.shop.name : m.name}</bdi></p>
              <p dir="auto" className="mt-0.5 break-words whitespace-pre-line">{m.text}</p>
              <p className="mt-1 text-xs text-zinc-500">{when.format(new Date(m.at))}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="space-y-3" noValidate>
        <div>
          <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium">
            {t("Your name")}
          </label>
          <input id={`${id}-name`} value={name} maxLength={191} autoComplete="name" onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} />
        </div>
        <div>
          <label htmlFor={`${id}-text`} className="mb-1 block text-sm font-medium">
            {t("Your question")}
          </label>
          <textarea id={`${id}-text`} rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={TEXTAREA_CLASS} />
        </div>
        <p className="text-sm text-zinc-500">{t("The shop's answer appears on this page.")}</p>
        <Problem text={error} />
        <button type="submit" disabled={busy} className={QUIET_BUTTON_CLASS}>
          {busy ? t("Sending…") : t("Send question")}
        </button>
      </form>
    </section>
  );
}

export function PayQuote({ shopSlug, token, page, checking, onPage }: Link & { page: QuotePage; checking: boolean; onPage: (page: QuotePage) => void }) {
  const t = useT();
  const pay = page.pay!;
  const { busy, error, send } = useSend();

  const start = (what: "deposit" | "all") =>
    void send(async () => {
      const { checkoutUrl } = await payQuote(shopSlug, token, what);
      if (checkoutUrl) window.location.href = checkoutUrl;
      else onPage({ ...page, pay: { ...pay, open: 0, deposit: null } });
    });

  return (
    <section className={`${SHEET_CLASS} space-y-4`} data-testid="quote-pay">
      <h2 className="text-xl font-semibold">{t("Payment")}</h2>
      {checking ? (
        <p role="status" className="text-sm text-zinc-500">
          {t("Checking your payment…")}
        </p>
      ) : pay.open <= 0 ? (
        <p role="status" className="text-sm font-medium text-green-700">
          {t("Paid. Thank you.")}
        </p>
      ) : (
        <>
          <p>
            {t("Still to pay:")}{" "}
            <strong>
              <Money amount={pay.open} currency={pay.currency} />
            </strong>
          </p>
          {pay.card ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              {pay.deposit !== null && (
                <button type="button" disabled={busy} onClick={() => start("deposit")} className={`${BUTTON_PRIMARY_CLASS} h-12 max-md:h-12`}>
                  <span>{rich(t("Pay the deposit, {amount}"), { amount: <Money amount={pay.deposit} currency={pay.currency} /> })}</span>
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => start("all")} className={pay.deposit !== null ? `${QUIET_BUTTON_CLASS} h-12 max-md:h-12` : `${BUTTON_PRIMARY_CLASS} h-12 max-md:h-12`}>
                <span>{rich(t("Pay everything, {amount}"), { amount: <Money amount={pay.open} currency={pay.currency} /> })}</span>
              </button>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">{t("The shop will tell you how to pay.")}</p>
          )}
          <Problem text={error} />
        </>
      )}
    </section>
  );
}
