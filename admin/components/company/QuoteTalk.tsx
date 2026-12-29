"use client";

import { useState } from "react";
import { QUOTE_LABELS, sales, type Quote, type QuoteEvent } from "@/lib/company-sales";
import { useAct } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Textarea from "@/components/ui/Textarea";
import Signature from "@/components/company/Signature";
import { Section, smallText } from "@/components/company/parts";

export const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// What was asked and answered. The customer reads the answers on the page of the quote.
export function QuoteTalk({ quote, onChange }: { quote: Quote; onChange: (q: Quote) => void }) {
  const { act, busy } = useAct();
  const [text, setText] = useState("");
  const talk = quote.events.filter((e) => e.kind === "question" || e.kind === "answer").reverse();
  if (!talk.length) return null;
  const canAnswer = quote.link !== null;
  return (
    <Section title="Questions">
      <ul className="space-y-3">
        {talk.map((e) => {
          const ours = e.kind === "answer";
          return (
            <li key={e.id} className={`flex flex-col ${ours ? "items-end" : "items-start"}`}>
              <p className={`max-w-[85%] whitespace-pre-line break-words rounded-2xl px-4 py-2.5 text-[15px] ${ours ? "rounded-ee-md bg-accent-tint text-text-primary dark:bg-accent/25 dark:text-zinc-50" : "rounded-es-md bg-page text-text-primary dark:bg-white/10 dark:text-zinc-100"}`}>{e.text}</p>
              <span className={`mt-1 ${smallText}`}>
                {e.by ?? (ours ? "Your shop" : quote.company.name)}, {when(e.createdAt)}
              </span>
            </li>
          );
        })}
      </ul>
      {canAnswer && (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim())
              void act(() => sales.answer(quote.id, text.trim()), "Answer sent").then((q) => {
                if (!q) return;
                setText("");
                onChange(q);
              });
          }}
        >
          <Textarea label="Your answer" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex items-center justify-between gap-3">
            <p className={smallText}>It shows on the customer&apos;s page{quote.person?.email || quote.company.email ? ", and goes to them by email" : ""}.</p>
            <Button type="submit" loading={busy} disabled={!text.trim()}>
              Answer
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

function said(e: QuoteEvent): string {
  const who = e.by ?? "The customer";
  switch (e.kind) {
    case "sent":
      return e.text ? `Sent to ${e.text}` : "Link made, to share by hand";
    case "seen":
      return "Opened by the customer";
    case "accepted":
      return e.byStaff ? `Accepted for the customer by ${who}` : `Accepted by ${who}`;
    case "declined":
      return e.by ? `Declined by ${who}` : "Declined";
    case "reminded":
      return "Reminder sent";
    case "paid":
      return "Paid";
    case "expired":
      return QUOTE_LABELS.expired;
    case "cancelled":
      return QUOTE_LABELS.cancelled;
    default:
      return e.kind;
  }
}

// Who did what and when, with the signature under the version it belongs to.
export function QuoteHistory({ quote }: { quote: Quote }) {
  const steps = quote.events.filter((e) => e.kind !== "question" && e.kind !== "answer");
  return (
    <Section title="What happened">
      {steps.length === 0 ? (
        <p className={smallText}>Nothing yet. The customer sees this quote after you send it.</p>
      ) : (
        <ol className="space-y-4 border-s-2 border-border-light ps-4 dark:border-white/10">
          {steps.map((e) => (
            <li key={e.id} className="relative">
              <span className={`absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full ${e.kind === "accepted" ? "bg-accent" : e.kind === "declined" ? "bg-danger-text dark:bg-red-400" : "bg-text-faint"}`} aria-hidden="true" />
              <p className="break-words text-sm font-semibold text-text-primary dark:text-zinc-100">{said(e)}</p>
              <p className={smallText}>
                {when(e.createdAt)}
                {e.version ? `, version ${e.version}` : ""}
              </p>
              {e.text && e.kind !== "sent" && <p className="mt-1 whitespace-pre-line break-words text-sm text-text-secondary dark:text-zinc-300">{e.text}</p>}
              {e.signature?.typed && <p className="mt-2 text-2xl italic text-text-primary dark:text-zinc-100">{e.signature.typed}</p>}
              {e.signature?.drawn && (
                <div className="mt-2">
                  <Signature strokes={e.signature.drawn} label={`Signature of ${e.by ?? "the customer"}`} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
