"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { books } from "@/lib/books";
import { newKey, sumMoney } from "@/lib/buying";
import { formatMoney } from "@/lib/money";
import { useAccounts, useBooks } from "@/lib/useBooks";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Picker from "@/components/ui/Picker";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import Words from "@/components/money/Words";
import Frame, { BranchSelect, FormError, Hint, idOf, LabelSelect } from "@/components/money/parts";

// Mirrors FROM_PAPERS in backend/src/books/ledger.service.ts.
const FROM_PAPERS = ["cash", "rider_cash", "stock", "gift_cards", "store_credit", "unbilled"];
interface Line {
  key: number;
  accountId: string;
  debit: string;
  credit: string;
}
let made = 0;
const line = (): Line => ({ key: ++made, accountId: "", debit: "", credit: "" });

// Typed from the keyboard: letters find the account, Tab goes to the amount, Enter in the
// last amount opens the next line with what is still missing.
export default function NewEntryPage() {
  const router = useRouter();
  const toast = useToast();
  const { state } = useBooks();
  const c = state.currency;
  const accounts = useAccounts();
  const [clientKey] = useState(newKey);
  const [day, setDay] = useState(state.today);
  const [text, setText] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [line(), line()]);
  const [outletId, setOutletId] = useState("");
  const [labelId, setLabelId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const total = (k: "debit" | "credit") => sumMoney(lines.map((l) => Number(l[k]) || 0), c);
  const off = sumMoney([total("debit"), -total("credit")], c);
  const set = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const options = (accounts ?? []).filter((a) => !a.archived && !FROM_PAPERS.includes(a.role ?? "")).map((a) => ({ value: String(a.id), label: `${a.code} ${a.name}` }));

  function next(at: number) {
    if (at === lines.length - 1) setLines((ls) => [...ls, { ...line(), ...(off > 0 ? { credit: String(off) } : off < 0 ? { debit: String(-off) } : {}) }]);
    setTimeout(() => grid.current?.querySelectorAll<HTMLElement>("[data-line]")[at + 1]?.querySelector<HTMLElement>("input, button")?.focus(), 30);
  }
  async function save() {
    const used = lines.filter((l) => l.accountId || l.debit || l.credit);
    if (!text.trim()) return setError("Say what this entry is for.");
    if (used.length < 2) return setError("An entry needs two lines or more.");
    if (used.some((l) => !l.accountId || Number(l.debit) > 0 === Number(l.credit) > 0)) return setError("Each line needs an account and one amount.");
    if (off) return setError(`Debit and credit are ${formatMoney(Math.abs(off), c)} apart.`);
    setBusy(true);
    setError(null);
    try {
      await books.addEntry({ clientKey, day, text: text.trim(), lines: used.map((l) => ({ accountId: Number(l.accountId), ...(Number(l.debit) ? { debit: Number(l.debit) } : { credit: Number(l.credit) }), outletId: idOf(outletId), labelId: idOf(labelId) })) });
      toast("Entry saved");
      router.push("/money/entries");
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not save the entry");
    }
  }

  return (
    <Frame title="New entry" back="/money/entries">
      <Hint>For your accountant: what no order, bill or cost says. A saved entry cannot be changed, only turned round.</Hint>
      <form
        className="max-w-4xl space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Card className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="What is it for" value={text} maxLength={255} onChange={(e) => setText(e.target.value)} />
          <Input label="Day" type="date" value={day} min={state.startDate ?? undefined} max={state.today} onChange={(e) => setDay(e.target.value)} />
          <BranchSelect value={outletId} onChange={setOutletId} />
          <LabelSelect value={labelId} onChange={setLabelId} />
        </Card>
        <Card>
          <div ref={grid} className="space-y-3">
            {lines.map((l, i) => (
              <div key={l.key} data-line className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 max-md:border-b max-md:border-border-light max-md:pb-3 md:grid-cols-[minmax(0,1fr)_9rem_9rem_auto] dark:max-md:border-white/10">
                <div className="max-md:col-span-3">
                  <Picker label="Account" value={l.accountId} onChange={(accountId) => set(l.key, { accountId })} options={options} placeholder="Name or code" />
                </div>
                {(["debit", "credit"] as const).map((side) => (
                  <Input
                    key={side}
                    label={side === "debit" ? `Debit (${c})` : `Credit (${c})`}
                    type="number"
                    min={0}
                    step="any"
                    value={l[side]}
                    onChange={(e) => set(l.key, { [side]: e.target.value, ...(e.target.value ? { [side === "debit" ? "credit" : "debit"]: "" } : {}) })}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
                      e.preventDefault();
                      next(i);
                    }}
                  />
                ))}
                <button type="button" aria-label={`Remove line ${i + 1}`} disabled={lines.length < 3} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page disabled:opacity-30 max-md:size-11 dark:hover:bg-white/10">
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Button type="button" size="sm" className="max-md:min-h-11" onClick={() => next(lines.length - 1)}>
              <Plus className="size-3.5" />
              Add a line
            </Button>
            <p role="status" className={`text-sm font-semibold tabular-nums ${off ? "text-warning-text dark:text-amber-300" : total("debit") ? "text-accent-text dark:text-brand-mint" : "text-text-muted dark:text-zinc-400"}`}>
              {off ? `${formatMoney(Math.abs(off), c)} ${off > 0 ? "missing in credit" : "missing in debit"}` : total("debit") ? `Both sides are ${formatMoney(total("debit"), c)}` : "Both sides have to be the same"}
            </p>
          </div>
        </Card>
        <FormError>{error}</FormError>
        <ActionBar desktop="md:flex md:justify-end md:gap-2">
          <Button type="submit" variant="primary" loading={busy}>
            Save the entry
          </Button>
        </ActionBar>
      </form>
      <Words />
    </Frame>
  );
}
