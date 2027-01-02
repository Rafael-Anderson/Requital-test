"use client";

import { Plus, Trash2 } from "lucide-react";
import { OPENING, pastedAmounts, placeText, type NamedAmount, type Opening, type OpeningInput } from "@/lib/books";
import { useSuppliers } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Picker from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { HEADING, smallText } from "@/components/money/parts";

export type OpeningDraft = Record<keyof Opening, string>;
export const emptyOpening: OpeningDraft = { bank: "", tills: "", safe: "", card: "", tax: "", staff: "", loans: "", capital: "" };
const HAVE: (keyof Opening)[] = ["bank", "tills", "safe"];
const OWE: (keyof Opening)[] = ["card", "tax", "staff", "loans", "capital"];

// Only a debt of VAT can be below zero: then the shop gets money back. A bank can be too.
const MINUS: (keyof Opening)[] = ["bank", "tax"];

export function readOpening(d: OpeningDraft): Record<keyof Opening, number> | string {
  const out = {} as Record<keyof Opening, number>;
  for (const k of [...HAVE, ...OWE]) {
    const n = d[k].trim() === "" ? 0 : Number(d[k]);
    if (!Number.isFinite(n) || (n < 0 && !MINUS.includes(k))) return `"${OPENING[k].label}" has to be a number${MINUS.includes(k) ? "" : " of 0 or more"}.`;
    out[k] = n;
  }
  return out;
}

export default function OpeningFields({ value, onChange, currency, hasTill }: { value: OpeningDraft; onChange: (d: OpeningDraft) => void; currency: string; hasTill: boolean }) {
  const field = (k: keyof Opening) => (
    <div key={k}>
      <Input label={`${OPENING[k].label} (${currency})`} type="number" min={MINUS.includes(k) ? undefined : 0} step="any" placeholder="0" value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
      <p className="mt-1 text-xs text-text-muted dark:text-zinc-400">{OPENING[k].why}</p>
    </div>
  );
  return (
    <div className="space-y-6">
      <section>
        <h3 className={`mb-3 ${HEADING}`}>What you had</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{HAVE.filter((k) => hasTill || k !== "tills").map(field)}</div>
      </section>
      <section>
        <h3 className={`mb-3 ${HEADING}`}>What you owed, and what the owner put in</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{OWE.map(field)}</div>
      </section>
    </div>
  );
}

// ---- lists: who owed you, whom you owed, who still had your money ----

export interface ListRow {
  key: number;
  who: string;
  amount: string;
}
let made = 0;
export const newRow = (who = "", amount = ""): ListRow => ({ key: ++made, who, amount });

export function readRows(rows: ListRow[], what: string): NamedAmount[] | string {
  const out: NamedAmount[] = [];
  for (const r of rows) {
    if (!r.who && !r.amount.trim()) continue;
    const amount = Number(r.amount);
    if (!r.who || !r.amount.trim() || !Number.isFinite(amount) || amount <= 0) return `${what}: each line needs a name and an amount.`;
    out.push(/^\d+$/.test(r.who) ? { id: Number(r.who), amount } : { name: r.who, amount });
  }
  return out;
}
export const extras = (d: { owed: NamedAmount[]; owe: NamedAmount[]; way: NamedAmount[] }): Pick<OpeningInput, "alsoOwedToYou" | "alsoYouOwe" | "onTheWay"> => ({ alsoOwedToYou: d.owed, alsoYouOwe: d.owe, onTheWay: d.way });

export function AmountList({ title, why, rows, onChange, kind, currency }: { title: string; why: string; rows: ListRow[]; onChange: (r: ListRow[]) => void; kind: "name" | "supplier" | "place"; currency: string }) {
  const suppliers = useSuppliers();
  const set = (key: number, p: Partial<ListRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const places = ["card machine", "stripe", "nomod", "tabby", "tamara", "paypal", "deliveroo", "talabat", "careem", "noon", "udora"];
  return (
    <section>
      <h3 className={HEADING}>{title}</h3>
      <p className={`mb-3 ${smallText}`}>{why}</p>
      <div className="space-y-2.5">
        {rows.map((r) => (
          <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_7.5rem_auto] items-end gap-2">
            {kind === "supplier" ? (
              <Picker label="Supplier" value={r.who} onChange={(who) => set(r.key, { who })} options={(suppliers ?? []).map((s) => ({ value: String(s.id), label: s.name }))} placeholder="Type a name" />
            ) : kind === "place" ? (
              <Select label="Who" value={r.who} onChange={(e) => set(r.key, { who: e.target.value })}>
                <option value="">Choose</option>
                {places.map((p) => (
                  <option key={p} value={p}>
                    {placeText(p)}
                  </option>
                ))}
              </Select>
            ) : (
              <Input label="Name" value={r.who} maxLength={120} onChange={(e) => set(r.key, { who: e.target.value })} />
            )}
            <Input label={`Amount (${currency})`} type="number" min={0} step="any" value={r.amount} onChange={(e) => set(r.key, { amount: e.target.value })} />
            <button type="button" aria-label="Remove this line" onClick={() => onChange(rows.filter((x) => x.key !== r.key))} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page max-md:size-11 dark:hover:bg-white/10">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button type="button" size="sm" className="max-md:min-h-11" onClick={() => onChange([...rows, newRow()])}>
          <Plus className="size-3.5" />
          Add a line
        </Button>
      </div>
      {kind !== "place" && (
        <details className="mt-3 text-sm">
          <summary className="flex min-h-11 w-fit cursor-pointer items-center font-semibold text-accent-text dark:text-brand-mint">Paste a list from Excel</summary>
          <PasteList
            onRows={(found) => {
              const bad: string[] = [];
              const more = found.flatMap((f) => {
                if (kind === "name") return [newRow(f.name, String(f.amount))];
                const s = suppliers?.find((x) => x.name.trim().toLowerCase() === f.name.toLowerCase());
                if (!s) bad.push(f.name);
                return s ? [newRow(String(s.id), String(f.amount))] : [];
              });
              onChange([...rows.filter((r) => r.who || r.amount), ...more]);
              return bad;
            }}
          />
        </details>
      )}
    </section>
  );
}

function PasteList({ onRows }: { onRows: (rows: { name: string; amount: number }[]) => string[] }) {
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const box = e.currentTarget.elements.namedItem("list") as HTMLTextAreaElement;
        const { rows, bad } = pastedAmounts(box.value);
        // What could not be read stays in the box.
        box.value = [...bad, ...onRows(rows).map((n) => `${n}: no supplier with this name`)].join("\n");
      }}
    >
      <Textarea label="One line each: the name, then the amount" name="list" rows={4} placeholder={"Flower Market LLC\t1,250.00\nGreen Farm\t300"} />
      <Button size="sm" className="max-md:min-h-11">
        Add these lines
      </Button>
    </form>
  );
}
