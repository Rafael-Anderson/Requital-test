"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Heading, ImagePlus, Plus, SlidersHorizontal, StickyNote, Trash2, X } from "lucide-react";
import { emptyLine, sales, type QuoteContent, type QuoteLine } from "@/lib/company-sales";
import { useAct } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardRowMenu } from "@/components/ui/CardList";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import Textarea from "@/components/ui/Textarea";
import Thumbnail from "@/components/ui/Thumbnail";
import ProductSearch from "@/components/company/ProductSearch";
import { Chip } from "@/components/company/parts";

const ICON = "flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page max-md:size-11 dark:text-zinc-400 dark:hover:bg-white/10";

// What is on a quote: headings, items and notes, in the order the customer reads them.
// `priced` is the server's answer to the same lines, so a price that follows the shop's own
// is shown without being typed in.
export default function QuoteLines({
  lines,
  onChange,
  priced,
  currency,
  outletId,
  plain = false,
}: {
  lines: QuoteLine[];
  onChange: (lines: QuoteLine[]) => void;
  priced: QuoteContent | null;
  currency: string | null;
  outletId?: number;
  // A repeating order: no extras, headings or notes to read.
  plain?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const answers = new Map((priced?.lines ?? []).map((l) => [l.id, l]));
  const patch = (id: string, change: Partial<QuoteLine>) => onChange(lines.map((l) => (l.id === id ? { ...l, ...change } : l)));
  const remove = (id: string) => onChange(lines.filter((l) => l.id !== id));
  const move = (i: number, by: number) => {
    const next = [...lines];
    const [l] = next.splice(i, 1);
    next.splice(i + by, 0, l);
    onChange(next);
  };
  const focus = (id: string) => setTimeout(() => root.current?.querySelector<HTMLElement>(`[data-line="${id}"] :is(input,textarea)`)?.focus(), 0);
  const add = (l: QuoteLine, thenFocus = true) => {
    onChange([...lines, l]);
    if (thenFocus) focus(l.id);
  };

  // Enter goes down the same column; on the last item it starts a new one.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || e.target.type === "checkbox") return;
    e.preventDefault();
    const column = e.target.closest("[data-col]")?.getAttribute("data-col");
    const cells = [...root.current!.querySelectorAll<HTMLInputElement>(`[data-col="${column}"] input`)];
    const next = cells[cells.indexOf(e.target) + 1];
    if (next) next.focus();
    else add(emptyLine("item", { taxable: lines.findLast((l) => l.kind === "item")?.taxable ?? true }));
  }

  return (
    <div>
      <div ref={root} onKeyDown={onKeyDown} className="space-y-3">
        {lines.map((l, i) => {
          const tools = (
            <CardRowMenu
              label={`More for ${l.name || l.text || `line ${i + 1}`}`}
              items={[
                ...(i > 0 ? [{ label: "Move up", icon: <ArrowUp className="size-3.5" />, onClick: () => move(i, -1) }] : []),
                ...(i < lines.length - 1 ? [{ label: "Move down", icon: <ArrowDown className="size-3.5" />, onClick: () => move(i, 1) }] : []),
                { label: "Remove", icon: <Trash2 className="size-3.5" />, onClick: () => remove(l.id), danger: true },
              ]}
            />
          );
          if (l.kind !== "item")
            return (
              <div key={l.id} data-line={l.id} className={`flex items-end gap-1 ${l.kind === "section" && i > 0 ? "pt-4" : ""}`}>
                <div className={`min-w-0 flex-1 ${l.kind === "section" ? "[&_input]:font-bold" : ""}`} data-col={l.kind}>
                  {l.kind === "section" ? (
                    <Input label="Heading" maxLength={190} value={l.text ?? ""} placeholder="For example: Dinner" onChange={(e) => patch(l.id, { text: e.target.value })} />
                  ) : (
                    <Textarea label="Note" rows={2} maxLength={1000} value={l.text ?? ""} onChange={(e) => patch(l.id, { text: e.target.value })} />
                  )}
                </div>
                {tools}
              </div>
            );
          return <Item key={l.id} l={l} answer={answers.get(l.id)} currency={currency} patch={(c) => patch(l.id, c)} tools={tools} plain={plain} />;
        })}
      </div>
      {lines.length === 0 && <p className="text-sm text-text-muted dark:text-zinc-400">Nothing here yet. Add a product, or type an item in your own words.</p>}
      <div className="mt-5 grid gap-3 rounded-2xl bg-page p-3.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-end dark:bg-white/5">
        <ProductSearch
          outletId={outletId}
          currency={currency}
          onPick={(p) => add(emptyLine("item", { ...p, autoPrice: true }), false)}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => add(emptyLine("item"))}>
            <Plus className="size-4" />
            Type an item
          </Button>
          {!plain && (
            <>
              <Button type="button" onClick={() => add(emptyLine("section"))}>
                <Heading className="size-4" />
                Heading
              </Button>
              <Button type="button" onClick={() => add(emptyLine("note"))}>
                <StickyNote className="size-4" />
                Note
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const num = (n: number) => (Number.isNaN(n) ? "" : String(n));
const parse = (t: string) => (t.trim() === "" ? NaN : Number(t));

function Item({ l, answer, currency, patch, tools, plain }: { l: QuoteLine; answer?: QuoteLine; currency: string | null; patch: (c: Partial<QuoteLine>) => void; tools: React.ReactNode; plain: boolean }) {
  const { act, busy } = useAct();
  const [more, setMore] = useState(false);
  const price = l.autoPrice ? (answer?.price ?? null) : l.price;
  const amount = price !== null && price >= 0 && l.quantity > 0 ? price * l.quantity * (1 - (l.discountPercent || 0) / 100) : null;
  const photo = l.photo ?? answer?.photo ?? null;
  return (
    <div data-line={l.id} className={`rounded-2xl border p-3 ${l.optional ? "border-dashed border-accent/60" : "border-border dark:border-white/10"}`}>
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_5rem_7rem_5.5rem_7rem_auto]">
        <div className="col-span-full flex items-end gap-3 lg:col-span-1">
          <Thumbnail src={photo} size="size-11" />
          <div className="min-w-0 flex-1" data-col="name">
            {l.productId ? (
              <div className="min-h-9 text-sm">
                <p className="truncate font-semibold text-text-primary dark:text-zinc-100">{answer?.name ?? l.name}</p>
                <p className="truncate text-text-muted dark:text-zinc-400">{l.variantLabel ?? "From your products"}</p>
              </div>
            ) : (
              <Input label="Item" maxLength={190} value={l.name ?? ""} placeholder="What is it?" onChange={(e) => patch({ name: e.target.value })} />
            )}
          </div>
          <div className="lg:hidden">{tools}</div>
        </div>
        <div data-col="quantity">
          <Input label="Quantity" type="number" min={1} step={1} value={num(l.quantity)} onChange={(e) => patch({ quantity: parse(e.target.value) })} />
        </div>
        <div data-col="price">
          <Input
            label="Price each"
            type="number"
            min={0}
            step="any"
            value={l.autoPrice ? "" : l.price === 0 ? "" : num(l.price)}
            placeholder={l.autoPrice && answer ? String(answer.price) : "0"}
            // Cleared on a product: back to the shop's own price.
            onChange={(e) => patch(e.target.value.trim() === "" ? { price: 0, autoPrice: !!l.productId } : { price: Number(e.target.value), autoPrice: false })}
          />
        </div>
        <div data-col="discount">
          <Input label="Discount %" type="number" min={0} max={100} step="any" value={l.discountPercent ? num(l.discountPercent) : ""} placeholder="0" onChange={(e) => patch({ discountPercent: e.target.value === "" ? 0 : Number(e.target.value) })} />
        </div>
        <div className="flex min-h-9 items-center justify-end text-sm font-bold tabular-nums text-text-primary max-md:min-h-11 dark:text-zinc-100">{amount === null ? "" : <Money amount={amount} currency={currency} />}</div>
        <div className="max-lg:hidden">{tools}</div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="-ms-1.5 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-sm font-semibold text-accent-text max-md:min-h-11 hover:underline dark:text-brand-mint">
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          {more ? "Less" : plain ? "Words and tax" : l.productId ? "Words, extra" : "Words, photo, extra"}
        </button>
        {l.optional && <Chip tone="good">Extra, the customer chooses</Chip>}
        {!more && l.text && <span className="min-w-0 flex-1 truncate text-sm text-text-muted dark:text-zinc-400">{l.text}</span>}
      </div>
      {more && (
        <div className="mt-2 grid gap-4 border-t border-border-light pt-3 md:grid-cols-2 dark:border-white/10">
          <Textarea label="A few words under the item" rows={2} maxLength={1000} value={l.text ?? ""} onChange={(e) => patch({ text: e.target.value })} />
          <div className="space-y-3">
            {!plain && !l.productId && (
              <div className="flex items-center gap-2">
                <label className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border border-border px-3 text-sm font-semibold hover:bg-page max-md:min-h-11 dark:border-white/15 dark:hover:bg-white/10 ${busy ? "opacity-50" : ""}`}>
                  <ImagePlus className="size-4" aria-hidden="true" />
                  {photo ? "Change photo" : "Add a photo"}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void act(() => sales.photo(file)).then((r) => r && patch({ photo: r.url }));
                    }}
                  />
                </label>
                {l.photo && (
                  <button type="button" className={ICON} aria-label="Remove the photo" onClick={() => patch({ photo: null })}>
                    <X className="size-4" />
                  </button>
                )}
              </div>
            )}
            {!plain && <Checkbox label="An extra: the customer adds it alone, it is not in the total" checked={l.optional} onChange={(e) => patch({ optional: e.target.checked })} />}
            {!l.productId && <Checkbox label="Tax is charged on it" checked={l.taxable} onChange={(e) => patch({ taxable: e.target.checked })} />}
          </div>
        </div>
      )}
    </div>
  );
}
