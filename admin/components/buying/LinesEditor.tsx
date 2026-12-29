"use client";

import { useMemo, useRef, type KeyboardEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Picker, { type PickerOption } from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Money from "@/components/Money";
import { Rate } from "@/components/buying/parts";
import { countText, localDay, type BuyingItem, type SupplierPrice, unitText } from "@/lib/buying";
import { newLine, rowFigures, totals, type LineDraft } from "@/lib/buying-lines";

export const itemOptions = (items: BuyingItem[]): PickerOption[] => items.map((i) => ({ value: String(i.id), label: i.name, hint: i.unit }));

// The rows of an order, a request, an agreement or a template. On a computer one line per
// item with the names of the columns once; Enter goes down, and past the last row makes a
// new one. On a phone each item is a card.
export default function LinesEditor({
  rows,
  onChange,
  items,
  prices = [],
  currency = null,
  withPrice = false,
  withTax = false,
  priceLabel = "Price each",
}: {
  rows: LineDraft[];
  onChange: (rows: LineDraft[]) => void;
  items: Map<number, BuyingItem>;
  prices?: SupplierPrice[];
  currency?: string | null;
  withPrice?: boolean;
  withTax?: boolean;
  priceLabel?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const day = localDay();
  const options = useMemo(() => itemOptions([...items.values()]), [items]);
  const figures = rows.map((r) => rowFigures(r, items.get(Number(r.ingredientId)), prices, currency, day));
  const sum = withPrice ? totals(figures, currency) : null;
  const patch = (key: string, change: Partial<LineDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const cells = [...root.current!.querySelectorAll<HTMLElement>("[data-row]")];
    const row = cells.findIndex((c) => c.contains(e.target as Node));
    const column = (e.target as HTMLElement).closest("[data-col]")?.getAttribute("data-col");
    const focus = (r: number, col: string) => root.current?.querySelectorAll("[data-row]")[r]?.querySelector<HTMLInputElement>(`[data-col="${col}"] input`)?.focus();
    if (row < rows.length - 1) focus(row + 1, column ?? "item");
    else {
      onChange([...rows, newLine({ tax: rows[row]?.tax ?? "" })]);
      setTimeout(() => focus(row + 1, "item"), 0);
    }
  }

  const grid = withPrice
    ? withTax
      ? "lg:grid-cols-[minmax(0,1fr)_5.5rem_8.5rem_7rem_5.5rem_5rem_7rem_2.25rem]"
      : "lg:grid-cols-[minmax(0,1fr)_6rem_9rem_8rem_2.25rem]"
    : "lg:grid-cols-[minmax(0,1fr)_7rem_11rem_2.25rem]";

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="space-y-3 lg:space-y-2">
        {rows.map((r, i) => {
          const item = items.get(Number(r.ingredientId));
          const f = figures[i];
          return (
            <div
              key={r.key}
              data-row
              className={`relative grid grid-cols-2 md:max-lg:grid-cols-4 items-end gap-3 rounded-xl border border-border p-3 lg:gap-2 lg:rounded-none lg:border-0 lg:p-0 dark:border-white/10 ${grid} ${i > 0 ? "lg:[&_label]:sr-only lg:[&_div:has(>label)]:mb-0" : ""}`}
            >
              <div data-col="item" className="col-span-full max-lg:pe-12 lg:col-span-1">
                <Picker label="Item" value={r.ingredientId} onChange={(ingredientId) => patch(r.key, { ingredientId, unitId: preferredUnit(items.get(Number(ingredientId)), prices) })} options={options} placeholder="Type a name" />
              </div>
              <div data-col="quantity">
                <Input label="Quantity" type="number" min={1} step={1} value={r.quantity} onChange={(e) => patch(r.key, { quantity: e.target.value })} />
              </div>
              <Select label="Unit" value={r.unitId} onChange={(e) => patch(r.key, { unitId: e.target.value })} disabled={!item}>
                <option value="">{item?.unit ?? "Unit"}</option>
                {item?.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {unitText(u.name, u.factor)}
                  </option>
                ))}
              </Select>
              {withPrice && (
                <div data-col="price">
                  <Input label={priceLabel} type="number" min={0} step="any" value={r.price} placeholder={f.list && f.price !== null ? String(Math.round(f.price * 10_000) / 10_000) : ""} onChange={(e) => patch(r.key, { price: e.target.value })} />
                </div>
              )}
              {withPrice && withTax && (
                <>
                  <div data-col="discount">
                    <Input label="Discount %" type="number" min={0} max={100} step="any" value={r.discount} placeholder={f.discount ? String(f.discount) : ""} onChange={(e) => patch(r.key, { discount: e.target.value })} />
                  </div>
                  <div data-col="tax">
                    <Input label="Tax %" type="number" min={0} max={100} step="any" value={r.tax} onChange={(e) => patch(r.key, { tax: e.target.value })} />
                  </div>
                  <div className="flex min-h-9 items-center text-sm font-semibold tabular-nums text-text-primary lg:justify-end dark:text-zinc-100">
                    {f.amount !== null ? <Money amount={f.amount} currency={currency} /> : <span className="font-normal text-text-muted">No price yet</span>}
                  </div>
                </>
              )}
              <div className="flex justify-end max-lg:absolute max-lg:end-3 max-lg:top-[38px]">
                <button
                  type="button"
                  onClick={() => onChange(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [newLine()])}
                  aria-label={`Remove ${item?.name ?? `line ${i + 1}`}`}
                  className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-danger-bg hover:text-danger-text max-md:size-11 dark:hover:bg-red-950"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              {(item && unitNote(r, item)) || (withPrice && r.price === "" && f.list) ? (
                <p className="col-span-full -mt-1 text-xs text-text-muted lg:-mt-0.5 dark:text-zinc-400">
                  {item && unitNote(r, item)}
                  {withPrice && r.price === "" && f.list && (
                    <>
                      {item && unitNote(r, item) ? " " : ""}Price from the supplier&apos;s list: <Rate amount={f.list.price} currency={f.list.currency} /> each{f.list.unitName ? ` ${f.list.unitName}` : ""}
                      {f.list.minQuantity > 1 ? ` from ${f.list.minQuantity}` : ""}
                      {Number(f.list.discountPercent) ? `, less ${Number(f.list.discountPercent)}%` : ""}.
                    </>
                  )}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <Button type="button" variant="secondary" onClick={() => onChange([...rows, newLine({ tax: rows.at(-1)?.tax ?? "" })])}>
          <Plus className="size-4" />
          Add item
        </Button>
        {sum && <Totals sum={sum} currency={currency!} unknown={figures.some((f, i) => rows[i].ingredientId && f.amount === null)} />}
      </div>
    </div>
  );
}

export function Totals({ sum, currency, unknown }: { sum: { goods: number; tax: number | null; total: number }; currency: string; unknown?: boolean }) {
  return (
    <dl className="ms-auto w-full max-w-72 space-y-1 text-sm tabular-nums">
      <div className="flex justify-between gap-4 text-text-secondary dark:text-zinc-300">
        <dt>Goods</dt>
        <dd>
          <Money amount={sum.goods} currency={currency} />
        </dd>
      </div>
      <div className="flex justify-between gap-4 text-text-secondary dark:text-zinc-300">
        <dt>Tax</dt>
        <dd>{sum.tax === null ? "Not known" : <Money amount={sum.tax} currency={currency} />}</dd>
      </div>
      <div className="flex justify-between gap-4 border-t border-border pt-1.5 text-base font-bold text-text-primary dark:border-white/10 dark:text-zinc-50">
        <dt>{unknown ? "Total so far" : "Total"}</dt>
        <dd>
          <Money amount={sum.total} currency={currency} />
        </dd>
      </div>
    </dl>
  );
}

function unitNote(r: LineDraft, item: BuyingItem): string {
  const unit = item.units.find((u) => String(u.id) === r.unitId);
  const n = Number(r.quantity);
  return unit && n > 0 ? `${countText(n)} × ${unit.name} is ${countText(n * unit.factor)} ${item.unit}.` : "";
}

// The unit this supplier sells the item in, when the price list says so.
function preferredUnit(item: BuyingItem | undefined, prices: SupplierPrice[]): string {
  const p = prices.find((x) => x.ingredientId === item?.id && x.unitName);
  return String(item?.units.find((u) => u.factor === p?.unitFactor && u.name === p?.unitName)?.id ?? "");
}
