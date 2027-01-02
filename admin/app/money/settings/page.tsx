"use client";

import { useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { books, OPENING, type Opening } from "@/lib/books";
import { dayText, plural, plusDays } from "@/lib/buying";
import { useAuth } from "@/lib/auth-context";
import { confirmDialog } from "@/lib/dialogs";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import { useAccountantView, useBooks } from "@/lib/useBooks";
import { useAct, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Toggle from "@/components/ui/Toggle";
import FormModal, { need } from "@/components/money/FormModal";
import OpeningFields, { readOpening } from "@/components/money/OpeningFields";
import Frame, { Fact, HEADING, smallText } from "@/components/money/parts";

export default function MoneySettingsPage() {
  const { state, reload } = useBooks();
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const [accountant, setAccountant] = useAccountantView();
  const [open, setOpen] = useState<"opening" | "rate" | null>(null);
  const rates = useLoad(books.rates, "rates");
  const keys = (Object.keys(state.opening ?? {}) as (keyof Opening)[]).filter((k) => k !== "tills" || state.hasTill);
  return (
    <Frame title="Money settings">
      <div className="max-w-3xl space-y-4">
        <Card className="flex items-center justify-between gap-4">
          <div>
            <h2 className={HEADING}>Accountant view</h2>
            <p className={smallText}>Shows account codes, debit and credit, and the pages Accounts and Entries. Only on this device.</p>
          </div>
          <Toggle label="Accountant view" checked={accountant} onChange={setAccountant} />
        </Card>

        <Card>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className={HEADING}>The first day: {dayText(state.startDate)}</h2>
            {admin && <Button onClick={() => setOpen("opening")}>Correct the figures</Button>}
          </div>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {keys.map((k) => (
              <Fact key={k} label={OPENING[k].label}>
                <Money amount={state.opening![k]} currency={state.currency} />
              </Fact>
            ))}
          </dl>
        </Card>

        <Card className="space-y-5">
          <div>
            <h2 className={HEADING}>Locked days</h2>
            <p className={smallText}>After you sent your VAT return, or your accountant closed a month, lock those days. A later correction then goes into the first open day, and says which day it belongs to.</p>
          </div>
          <LockRow what="tax" title="VAT" why="When locked, nothing with VAT on it changes up to that day." until={state.taxLockedUntil} admin={admin} />
          <LockRow what="all" title="Everything" why="When locked, nothing at all changes up to that day." until={state.lockedUntil} admin={admin} />
        </Card>

        <Card>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h2 className={HEADING}>Other currencies</h2>
            {admin && <Button onClick={() => setOpen("rate")}>Add a rate</Button>}
          </div>
          <p className={smallText}>Your books are in {state.currency}. A bill or an order in another currency is counted with the rate of its day. Without your own rate, Requital uses the one it has.</p>
          {rates.data && rates.data.items.length > 0 && (
            <ul className="mt-3 divide-y divide-border-light text-sm dark:divide-white/10">
              {rates.data.items.map((r) => (
                <li key={`${r.currency}${r.day}`} className="flex min-h-11 items-center justify-between gap-3">
                  <span>From {dayText(r.day)}</span>
                  <span className="font-semibold tabular-nums">
                    1 {r.currency} = {Number(r.rate)} {state.currency}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {open === "opening" && <OpeningModal onClose={() => setOpen(null)} onDone={reload} />}
      {open === "rate" && <RateModal onClose={() => setOpen(null)} onDone={rates.reload} />}
    </Frame>
  );
}

function LockRow({ what, title, why, until, admin }: { what: "tax" | "all"; title: string; why: string; until: string | null; admin: boolean }) {
  const { state, reload } = useBooks();
  const { act, busy, toast } = useAct();
  const [day, setDay] = useState("");
  const yesterday = plusDays(state.today, -1);
  async function save(to: string | null) {
    const shut = to && (!until || to > until);
    const yes = await confirmDialog(
      shut
        ? { title: `Lock up to ${dayText(to)}?`, message: "Only the owner can open these days again.", confirmLabel: "Lock" }
        : { title: to ? `Open the days after ${dayText(to)}?` : "Open all days?", message: "Figures that were reported already can then change. This is written in the activity log.", confirmLabel: "Open" },
    );
    if (!yes) return;
    const done = await act(() => books.lock({ what, until: to }));
    if (!done) return;
    toast(done.open ? `Saved. ${plural(done.open, "thing")} of those days ${done.open === 1 ? "goes" : "go"} into the first open day.` : "Saved");
    setDay("");
    reload();
  }
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border-light pt-4 dark:border-white/10">
      <div className="min-w-48 flex-1">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-text-primary dark:text-zinc-100">
          {until ? <Lock className="size-4 text-accent dark:text-brand-mint" aria-hidden="true" /> : <LockOpen className="size-4 text-text-muted" aria-hidden="true" />}
          {title}: {until ? `locked up to ${dayText(until)}` : "open"}
        </p>
        <p className={smallText}>{why}</p>
      </div>
      {admin && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40">
            <Input label={`${title}: lock up to`} type="date" value={day} min={state.startDate ?? undefined} max={yesterday} onChange={(e) => setDay(e.target.value)} />
          </div>
          <Button className="max-md:min-h-11" disabled={!day || busy || (!state.canUnlock && Boolean(until) && day < until!)} onClick={() => void save(day)}>
            Save
          </Button>
          {until && state.canUnlock && (
            <Button className="max-md:min-h-11" disabled={busy} onClick={() => void save(null)}>
              Open all
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function OpeningModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { state } = useBooks();
  const [v, setV] = useState(() => Object.fromEntries(Object.entries(state.opening!).map(([k, n]) => [k, String(Number(n))])) as Record<keyof Opening, string>);
  return (
    <FormModal
      title={`What was there on ${dayText(state.startDate)}`}
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        const read = readOpening(v);
        if (typeof read === "string") throw new Error(read);
        await books.saveOpening({ startDate: state.startDate!, ...read });
        return "Saved";
      }}
    >
      <OpeningFields value={v} onChange={setV} currency={state.currency} hasTill={state.hasTill} />
      <p className={smallText}>What came from Requital on that day, such as your stock and open bills, stays as it was.</p>
    </FormModal>
  );
}

function RateModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { state } = useBooks();
  const [currency, setCurrency] = useState("");
  const [day, setDay] = useState(state.today);
  const [rate, setRate] = useState("");
  return (
    <FormModal
      size="sm"
      title="Add a rate"
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(currency, "Choose the currency.");
        need(Number(rate) > 0, "Enter the rate.");
        await books.saveRate({ currency, day, rate: Number(rate) });
        return "Rate saved";
      }}
    >
      <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
        <option value="">Choose</option>
        {SUPPLIER_CURRENCIES.filter((c) => c !== state.currency).map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
      <Input label={`1 ${currency || "of it"} is how many ${state.currency}`} type="number" min={0} step="any" value={rate} onChange={(e) => setRate(e.target.value)} />
      <Input label="From this day on" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <p className={smallText}>What is in your books already keeps the rate it came in with.</p>
    </FormModal>
  );
}
