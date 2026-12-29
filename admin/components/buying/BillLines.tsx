"use client";

import { useMemo, useRef, type KeyboardEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { countText, EXPENSE_LABELS, taxText, type BuyingItem, type OpenLine } from "@/lib/buying";
import { billAmount, fromOrder, newBillLine, openLineHint, taxCode, taxOf, whatText, type BillDraft } from "@/lib/bill-lines";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Picker, { type PickerOption } from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Money from "@/components/Money";

export interface OrderLineInfo {
  description: string;
  poNumber: string | null;
  unitName: string | null;
}

// Taxes a bill can carry: the country's usual rate, whatever rate an order line has, and
// the kinds without one. The person picks what is on the paper.
function taxOptions(rows: BillDraft[], rate: number | null) {
  const codes = new Set<string>();
  if (rate !== null) codes.add(taxCode("standard", rate));
  for (const r of rows) if (r.tax) codes.add(r.tax);
  codes.add("zero").add("exempt").add("none");
  if (rate !== null) codes.add(taxCode("reverse", rate));
  return [...codes];
}

export default function BillLines({
  rows,
  onChange,
  items,
  open,
  orders,
  currency,
  rate,
}: {
  rows: BillDraft[];
  onChange: (rows: BillDraft[]) => void;
  items: Map<number, BuyingItem>;
  // What can still be billed, and every order line this bill already has.
  open: OpenLine[];
  orders: Map<number, OrderLineInfo>;
  currency: string | null;
  rate: number | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  const options = useMemo<PickerOption[]>(() => {
    const known = new Set(open.map((l) => l.poLineId));
    return [
      ...open.map((l) => ({ value: `o:${l.poLineId}`, label: l.description, hint: openLineHint(l), group: "From an order" })),
      ...[...orders].filter(([id]) => !known.has(id)).map(([id, l]) => ({ value: `o:${id}`, label: l.description, hint: l.poNumber ?? undefined, group: "From an order" })),
      ...Object.entries(EXPENSE_LABELS).map(([k, label]) => ({ value: `e:${k}`, label, group: "Expenses" })),
      ...[...items.values()].map((i) => ({ value: `i:${i.id}`, label: i.name, hint: i.unit, group: "Items without an order" })),
    ];
  }, [open, orders, items]);
  const taxes = taxOptions(rows, rate);
  const patch = (key: string, change: Partial<BillDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));

  function choose(r: BillDraft, what: string) {
    const line = what.startsWith("o:") ? open.find((l) => `o:${l.poLineId}` === what) : undefined;
    const before = r.what ? whatText(r.what, items, orders) : "";
    // Figures typed from the paper stay; an empty row takes the order's.
    const from = line && !r.price ? fromOrder(line) : { what };
    const description = !r.description.trim() || r.description === before ? (line?.description ?? whatText(what, items, orders)) : r.description;
    patch(r.key, { ...from, description, tax: r.tax || from.tax || lastTax(rows) });
  }
  function chooseTax(r: BillDraft, tax: string) {
    // The rows nobody chose a tax for follow; a bill mostly has one.
    onChange(rows.map((x) => (x.key === r.key || !x.tax ? { ...x, tax } : x)));
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const list = [...root.current!.querySelectorAll<HTMLElement>("[data-row]")];
    const row = list.findIndex((c) => c.contains(e.target as Node));
    const column = (e.target as HTMLElement).closest("[data-col]")?.getAttribute("data-col") ?? "what";
    const focus = (r: number, col: string) => root.current?.querySelectorAll("[data-row]")[r]?.querySelector<HTMLInputElement>(`[data-col="${col}"] input`)?.focus();
    if (row < rows.length - 1) return focus(row + 1, column);
    onChange([...rows, newBillLine({ tax: lastTax(rows) })]);
    setTimeout(() => focus(row + 1, "what"), 0);
  }

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="space-y-3 lg:space-y-2.5">
        {rows.map((r, i) => {
          const amount = billAmount(r, currency);
          const order = r.what.startsWith("o:") ? orders.get(Number(r.what.slice(2))) : undefined;
          return (
            <div
              key={r.key}
              data-row
              className={`relative grid grid-cols-2 md:max-lg:grid-cols-4 items-end gap-3 rounded-xl border border-border p-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_4.5rem_6rem_7.5rem_6rem_2.25rem] lg:gap-2 lg:rounded-none lg:border-0 lg:p-0 dark:border-white/10 ${i > 0 ? "lg:[&_label]:sr-only lg:[&_div:has(>label)]:mb-0" : ""}`}
            >
              <div data-col="what" className="col-span-full max-lg:pe-12 lg:col-span-1">
                <Picker label="What for" value={r.what} onChange={(v) => choose(r, v)} options={options} placeholder="Order line, item or expense" />
              </div>
              <div data-col="description" className="col-span-full lg:col-span-1">
                <Input label="As written on the bill" value={r.description} maxLength={255} onChange={(e) => patch(r.key, { description: e.target.value })} />
              </div>
              <div data-col="quantity">
                <Input label="Quantity" type="number" min={0} step="any" value={r.quantity} onChange={(e) => patch(r.key, { quantity: e.target.value })} />
              </div>
              <div data-col="price">
                <Input label="Price each" type="number" min={0} step="any" value={r.price} onChange={(e) => patch(r.key, { price: e.target.value })} />
              </div>
              <Select label="Tax" value={r.tax} onChange={(e) => chooseTax(r, e.target.value)}>
                <option value="">Choose</option>
                {taxes.map((code) => (
                  <option key={code} value={code}>
                    {taxText(taxOf(code)!.taxKind, taxOf(code)!.taxRate)}
                  </option>
                ))}
              </Select>
              <div className="flex min-h-9 items-center text-sm font-semibold tabular-nums lg:justify-end">{amount === null ? <span className="font-normal text-text-muted">No amount</span> : <Money amount={amount} currency={currency} />}</div>
              <div className="flex justify-end max-lg:absolute max-lg:end-3 max-lg:top-[38px]">
                <button
                  type="button"
                  onClick={() => onChange(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [newBillLine()])}
                  aria-label={`Remove ${r.description || `line ${i + 1}`}`}
                  className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:size-11 dark:hover:bg-red-950"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              {order && (
                <p className="col-span-full -mt-1.5 text-xs text-text-muted lg:-mt-1 dark:text-zinc-400">
                  {order.poNumber}
                  {order.unitName ? `, counted by ${order.unitName}` : ""}
                  {orderHint(open, r)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <Button type="button" className="mt-4" onClick={() => onChange([...rows, newBillLine({ tax: lastTax(rows) })])}>
        <Plus className="size-4" />
        Add line
      </Button>
    </div>
  );
}

const lastTax = (rows: BillDraft[]) => rows.findLast((r) => r.tax)?.tax ?? "";

function orderHint(open: OpenLine[], r: BillDraft): string {
  const l = open.find((x) => `o:${x.poLineId}` === r.what);
  if (!l) return "";
  const parts = [`${countText(l.received)} of ${countText(l.ordered)} received`];
  if (r.price && Number(r.price) !== Number(l.unitPrice)) parts.push(`ordered at ${countText(l.unitPrice)}`);
  return `, ${parts.join(", ")}`;
}
