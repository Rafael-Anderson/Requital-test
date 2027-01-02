"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Landmark, ListChecks, TrendingUp } from "lucide-react";
import { ApiError } from "@/lib/api";
import { books, OPENING, type BookState, type OpeningInput, type Preview } from "@/lib/books";
import { dayText, plural } from "@/lib/buying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import { TITLE_CLASS } from "@/components/buying/parts";
import { FormError, HEADING, InkCard, InkLine, smallText } from "@/components/money/parts";
import OpeningFields, { AmountList, emptyOpening, newRow, readOpening, readRows, type ListRow, type OpeningDraft } from "@/components/money/OpeningFields";

const STEPS = ["First day", "What you had", "Check and start"];

// The first time somebody opens Money: one day, what was there on that day, and a look at
// all of it before it counts.
export default function StartBooks({ state, onStarted }: { state: BookState; onStarted: () => void }) {
  const toast = useToast();
  const c = state.currency;
  const [step, setStep] = useState(0);
  const [day, setDay] = useState(`${state.today.slice(0, 7)}-01`);
  const [typed, setTyped] = useState<OpeningDraft>(emptyOpening);
  const [owed, setOwed] = useState<ListRow[]>([]);
  const [owe, setOwe] = useState<ListRow[]>([]);
  const [way, setWay] = useState<ListRow[]>([newRow()]);
  const [input, setInput] = useState<OpeningInput | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const toFigures = () =>
    run(async () => {
      const s = await books.suggest(day);
      if (state.hasTill && !typed.tills && Number(s.tills)) setTyped((t) => ({ ...t, tills: s.tills }));
      setStep(1);
    });
  const look = async (d: OpeningInput) => {
    setInput(d);
    setPreview(await books.preview(d));
    setStep(2);
  };
  function toCheck() {
    const figures = readOpening(typed);
    if (typeof figures === "string") return setError(figures);
    const lists = { alsoOwedToYou: readRows(owed, "Who owed you"), alsoYouOwe: readRows(owe, "Whom you owed"), onTheWay: readRows(way, "On its way to you") };
    const bad = Object.values(lists).find((l) => typeof l === "string");
    if (typeof bad === "string") return setError(bad);
    void run(() => look({ startDate: day, ...figures, ...(lists as Pick<OpeningInput, "alsoOwedToYou" | "alsoYouOwe" | "onTheWay">) }));
  }
  const start = () =>
    run(async () => {
      try {
        await books.start({ ...input!, seen: preview!.seen });
        toast("Your books have started");
        onStarted();
      } catch (e) {
        // Somebody sold something in between: show the new figures, then ask again.
        if (e instanceof ApiError && e.code === "books_changed") await look(input!);
        throw e;
      }
    });

  return (
    <PageShell variant="form">
      <PageTitle className={`mb-2 ${TITLE_CLASS}`}>Money</PageTitle>
      {step === 0 && (
        <ul className="mb-5 grid gap-3 text-sm sm:grid-cols-3">
          {[
            { icon: Landmark, text: "See what you have, who owes you and what you owe." },
            { icon: TrendingUp, text: "See what you earned this month, after all costs." },
            { icon: ListChecks, text: "Orders, the till and supplier bills are filled in for you." },
          ].map((x) => (
            <li key={x.text} className="flex gap-3 rounded-[18px] border border-border bg-surface p-4 dark:border-white/10 dark:bg-zinc-900">
              <x.icon className="size-5 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
              {x.text}
            </li>
          ))}
        </ul>
      )}
      <ol className="mb-4 flex gap-1.5" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined} className={`min-w-0 flex-1 border-t-4 pt-2 text-sm font-semibold ${i <= step ? "border-accent text-text-primary dark:text-zinc-50" : "border-border text-text-muted dark:border-white/15 dark:text-zinc-400"}`}>
            {s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Card>
          <h2 className={HEADING}>From which day?</h2>
          <p className={`mb-4 mt-1 max-w-xl ${smallText}`}>Everything from this day on goes into your books. Nothing before it does. The first day of a month is the easiest, because your bank statement shows the balance of that day.</p>
          <div className="max-w-56">
            <Input label="First day" type="date" value={day} max={state.today} onChange={(e) => setDay(e.target.value)} />
          </div>
        </Card>
      )}
      {step === 1 && (
        <Card className="space-y-7">
          <p className={smallText}>At the start of {dayText(day)}. Leave a field empty for zero. You can correct these figures later. Your stock, open orders and supplier bills come from Requital.</p>
          <OpeningFields value={typed} onChange={setTyped} currency={c} hasTill={state.hasTill} />
          <AmountList title="On its way to you" why="Sold before that day, and the money arrived later: card payments, online payments, delivery apps." rows={way} onChange={setWay} kind="place" currency={c} />
          <AmountList title="Also owed to you" why="Only what is not in Requital: customers from before you used it." rows={owed} onChange={setOwed} kind="name" currency={c} />
          <AmountList title="Also owed to suppliers" why="Only bills that are not in Requital." rows={owe} onChange={setOwe} kind="supplier" currency={c} />
        </Card>
      )}
      {step === 2 && preview && <PreviewCard p={preview} />}

      <div className="mt-4">
        <FormError>{error}</FormError>
      </div>
      <ActionBar desktop="mt-4 md:flex md:justify-end md:gap-2">
        {step > 0 && (
          <Button type="button" disabled={busy} onClick={() => setStep(step - 1)}>
            Back
          </Button>
        )}
        {step === 0 && (
          <Button variant="primary" loading={busy} onClick={() => void toFigures()}>
            Next
          </Button>
        )}
        {step === 1 && (
          <Button variant="primary" loading={busy} onClick={toCheck}>
            Look at it
          </Button>
        )}
        {step === 2 && (
          <Button variant="primary" loading={busy} onClick={() => void start()}>
            Start the books
          </Button>
        )}
      </ActionBar>
    </PageShell>
  );
}

function PreviewCard({ p }: { p: Preview }) {
  const side = (s: "have" | "owe", title: string, total: string) => (
    <Card>
      <h2 className={`mb-2 ${HEADING}`}>{title}</h2>
      <dl className="text-sm">
        {p.items
          .filter((i) => i.side === s)
          .map((i) => (
            <div key={i.key} className="flex justify-between gap-3 border-t border-border-light py-2.5 first:border-0 dark:border-white/10">
              <dt>
                {OPENING[i.key]?.label ?? i.key}
                <span className={`block ${smallText}`}>
                  {i.from === "you" ? "You typed this" : "From Requital"}
                  {i.count ? `, ${plural(i.count, "line")}` : ""}
                </span>
              </dt>
              <dd className="shrink-0 font-semibold tabular-nums">
                <Money amount={i.amount} currency={p.currency} />
              </dd>
            </div>
          ))}
        <div className="flex justify-between gap-3 border-t-2 border-border pt-2.5 text-base font-bold dark:border-white/15">
          <dt>Together</dt>
          <dd className="tabular-nums">
            <Money amount={total} currency={p.currency} />
          </dd>
        </div>
      </dl>
    </Card>
  );
  return (
    <div className="space-y-4">
      <InkCard title={`What is the owner's on ${dayText(p.startDate)}`} amount={Number(p.capital) + Number(p.earlier)} currency={p.currency}>
        <dl className="mt-2 space-y-1 text-sm text-white/80">
          <InkLine label="Put in by the owner">
            <Money amount={p.capital} currency={p.currency} />
          </InkLine>
          <InkLine label={Number(p.earlier) < 0 ? "Lost before that day" : "Earned before that day"}>
            <Money amount={p.earlier} currency={p.currency} />
          </InkLine>
        </dl>
      </InkCard>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {side("have", "You had", p.have)}
        {side("owe", "You owed", p.owe)}
      </div>
      {p.unknownCost > 0 && (
        <p className="flex gap-2.5 rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {plural(p.unknownCost, "item")} in stock {p.unknownCost === 1 ? "has" : "have"} no cost, so {p.unknownCost === 1 ? "it is" : "they are"} not in the stock figure. After the start you find {p.unknownCost === 1 ? "it" : "them"} under Needs a look.
        </p>
      )}
      {p.notes.map((n) => (
        <p key={n} className={smallText}>
          {n}
        </p>
      ))}
      <p className="flex gap-2.5 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent dark:text-brand-mint" aria-hidden="true" />
        Nothing is saved yet. After you start, the first day cannot be changed. The figures you typed can.
      </p>
    </div>
  );
}
