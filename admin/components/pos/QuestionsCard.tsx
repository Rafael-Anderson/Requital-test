"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Combobox from "@/components/ui/Combobox";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import MultiCombobox from "@/components/ui/MultiCombobox";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import type { PosProduct, PosQuestion } from "@/lib/pos-types";

const OWN = "own";
interface Row {
  id?: number;
  // "12" a product, "12:34" one size of it, "own" a name typed here.
  what: string;
  name: string;
  extra: string;
}

/** What the till asks when a product is ordered: the parts of a set menu, extras, how it is cooked. */
export default function QuestionsCard() {
  const [list, setList] = useState<PosQuestion[] | null>(null);
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [failed, setFailed] = useState(false);
  const [edit, setEdit] = useState<PosQuestion | "new" | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([pos.choices(), pos.start().then(async ({ outlets }) => (outlets.length ? (await pos.catalogue(outlets[0].id)).products : []))])
      .then(([q, p]) => {
        if (!live) return;
        setList(q);
        setProducts(p);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);
  return (
    <Card>
      <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Set menus and questions</h3>
      <p className="text-sm text-text-muted">What the till asks when a product is ordered. For example &quot;Choose a main&quot; for a set menu, or &quot;Add a card?&quot; for a bouquet. What is chosen takes its own stock.</p>
      {failed && <p className="mt-3 text-sm text-text-muted">These could not be loaded. Open this page again to retry.</p>}
      {!list && !failed && <div className="mt-3 h-14 animate-pulse rounded-lg bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the questions" />}
      {list && (
        <>
          <ul className="mt-2 divide-y divide-border-light dark:divide-white/5">
            {list.map((q) => (
              <li key={q.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-text-primary max-md:text-base dark:text-zinc-100">{q.name}</span>
                  <span className="block truncate text-xs text-text-muted max-md:text-sm">
                    {q.choices.length} {q.choices.length === 1 ? "choice" : "choices"}, asked for {q.productIds.length} {q.productIds.length === 1 ? "product" : "products"}
                  </span>
                </span>
                <Button onClick={() => setEdit(q)}>Change</Button>
              </li>
            ))}
          </ul>
          <Button onClick={() => setEdit("new")} className="mt-2">
            Add a question
          </Button>
        </>
      )}
      {edit && (
        <QuestionModal
          question={edit === "new" ? null : edit}
          products={products}
          onClose={() => setEdit(null)}
          onSaved={(next) => {
            setList(next);
            setEdit(null);
          }}
        />
      )}
    </Card>
  );
}

function QuestionModal({ question, products, onClose, onSaved }: { question: PosQuestion | null; products: PosProduct[]; onClose: () => void; onSaved: (list: PosQuestion[]) => void }) {
  const toast = useToast();
  const [name, setName] = useState(question?.name ?? "");
  const [min, setMin] = useState(String(question?.minPick ?? 1));
  const [max, setMax] = useState(String(question?.maxPick ?? 1));
  const [rows, setRows] = useState<Row[]>(question?.choices.map((c) => ({ id: c.id, what: c.productId ? [c.productId, c.variantId].filter(Boolean).join(":") : OWN, name: c.name ?? "", extra: c.extraPrice })) ?? [{ what: "", name: "", extra: "0" }]);
  const [ids, setIds] = useState<string[]>(question?.productIds.map(String) ?? []);
  const [busy, setBusy] = useState(false);

  const choices = useMemo(() => {
    const known = products.flatMap((p) => (p.variants.length ? p.variants.map((v) => ({ value: `${p.id}:${v.id}`, label: `${p.name}, ${v.label}` })) : [{ value: String(p.id), label: p.name }]));
    // A product that is not on sale now stays what it was.
    const others = question?.choices.filter((c) => c.productId).map((c) => ({ value: [c.productId, c.variantId].filter(Boolean).join(":"), label: c.label })).filter((o) => !known.some((k) => k.value === o.value)) ?? [];
    return [{ value: OWN, label: "Something else (type a name)" }, ...known, ...others];
  }, [products, question]);
  const askedFor = useMemo(() => [...products.map((p) => ({ value: String(p.id), label: p.name })), ...ids.filter((id) => !products.some((p) => String(p.id) === id)).map((value) => ({ value, label: "A product that is not on sale now" }))], [products, ids]);

  const least = Number(min);
  const most = Number(max);
  const whole = (n: number, from: number) => Number.isInteger(n) && n >= from && n <= 20;
  const wrong = !name.trim() ? "Give the question a name" : !whole(least, 0) || !whole(most, 1) || least > most ? "Check how many can be chosen" : rows.some((r) => !r.what || (r.what === OWN && !r.name.trim())) || !rows.length ? "Fill in every choice" : rows.some((r) => r.extra.trim() === "" || !(Number(r.extra) >= 0)) ? "Check the prices" : null;
  const set = (i: number, next: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...next } : r)));

  async function save() {
    setBusy(true);
    try {
      onSaved(
        await pos.saveChoices(
          {
            name: name.trim(),
            minPick: least,
            maxPick: most,
            productIds: ids.map(Number),
            choices: rows.map((r) => {
              const [productId, variantId] = r.what === OWN ? [] : r.what.split(":").map(Number);
              return { ...(r.id && { id: r.id }), ...(productId ? { productId, ...(variantId && { variantId }) } : { name: r.name.trim() }), extraPrice: Number(r.extra) };
            }),
          },
          question?.id,
        ),
      );
      toast("Saved");
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  async function remove() {
    if (!(await confirmDialog({ title: `Remove "${question!.name}"?`, message: "The till stops asking it. Finished sales stay as they are.", confirmLabel: "Remove", destructive: true }))) return;
    setBusy(true);
    try {
      onSaved(await pos.removeChoices(question!.id));
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <Modal title={question ? "Change this question" : "New question"} size="md" onClose={onClose}>
      {(requestClose) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-5">
            <Input label="Question" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="For example: Choose a main" />
            <div className="grid grid-cols-2 gap-3">
              <Input label="At least" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} />
              <Input label="At most" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
            <p className="!mt-1.5 text-xs text-text-muted max-md:text-sm">At least 0 means the guest may skip it.</p>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Choices</legend>
              <ul className="space-y-3">
                {rows.map((r, i) => (
                  <li key={i} className="flex items-end gap-2 rounded-xl border border-border p-3 dark:border-white/10">
                    <div className="min-w-0 flex-1 space-y-2">
                      <Combobox ariaLabel={`Choice ${i + 1}`} value={r.what} onChange={(what) => set(i, { what })} options={choices} placeholder="Choose a product" />
                      {r.what === OWN && <Input label="Name" value={r.name} maxLength={80} onChange={(e) => set(i, { name: e.target.value })} placeholder="For example: well done" />}
                      <Input label="Extra price" inputMode="decimal" value={r.extra} onChange={(e) => set(i, { extra: e.target.value })} />
                    </div>
                    <button type="button" aria-label={`Remove choice ${i + 1}`} onClick={() => setRows(rows.filter((_, k) => k !== i))} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-border-light dark:hover:bg-white/10">
                      <Trash2 className="size-5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <Button type="button" className="mt-3" disabled={rows.length >= 60} onClick={() => setRows([...rows, { what: "", name: "", extra: "0" }])}>
                <Plus className="-mt-0.5 me-1 inline size-4" aria-hidden="true" />
                Add a choice
              </Button>
              <p className="mt-2 text-xs text-text-muted max-md:text-sm">The extra price is added to the price of the product that asks. 0 means included.</p>
            </fieldset>
            <MultiCombobox label="Ask it for these products" value={ids} onChange={setIds} options={askedFor} placeholder="Choose products" />
          </div>
          <div className="sticky -bottom-6 -mb-6 mt-5 flex flex-wrap items-center gap-2 border-t border-border bg-white py-4 dark:border-white/10 dark:bg-zinc-900">
            {question && (
              <Button type="button" variant="danger" disabled={busy} onClick={() => void remove()}>
                Remove
              </Button>
            )}
            <span className="ms-auto text-sm text-text-muted" role="status">
              {wrong}
            </span>
            <Button type="button" onClick={requestClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !!wrong}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
