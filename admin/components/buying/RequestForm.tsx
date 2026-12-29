"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { buying, localDay, plusDays, type BuyingItem, type PriceRequest } from "@/lib/buying";
import { newLine, readLines, unitIdFor, type LineDraft } from "@/lib/buying-lines";
import { useLoad, useStartOutlet, useSuppliers } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { useOutletFilter } from "@/lib/outlet-context";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Picker from "@/components/ui/Picker";
import Select from "@/components/ui/Select";
import Textarea from "@/components/ui/Textarea";
import { useToast } from "@/components/ui/Toast";
import ActionBar from "@/components/phone/ActionBar";
import LinesEditor from "@/components/buying/LinesEditor";
import { FormError } from "@/components/buying/Frame";
import { HEADING, NoteList } from "@/components/buying/parts";

export default function RequestForm({ items, request }: { items: Map<number, BuyingItem>; request?: PriceRequest }) {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const { outlets } = useOutletFilter();
  const start = useStartOutlet();
  const suppliers = useSuppliers();
  const [chosen, setChosen] = useState<{ id: number; name: string }[]>(request?.answers.map((a) => ({ id: a.supplierId, name: a.supplierName })) ?? []);
  const [outlet, setOutlet] = useState<string | null>(request ? String(request.outletId) : null);
  const [answerBy, setAnswerBy] = useState(request ? (request.answerBy ?? "") : plusDays(localDay(), 3));
  const [note, setNote] = useState(request?.note ?? "");
  const [rows, setRows] = useState<LineDraft[]>(() =>
    request
      ? request.lines.map((l) => {
          const unitId = unitIdFor(items.get(l.ingredientId ?? 0), l.unitName, l.unitFactor);
          return newLine({ ingredientId: l.ingredientId ? String(l.ingredientId) : "", unitId, quantity: String(unitId || !l.unitName ? l.quantity : l.quantity * l.unitFactor) });
        })
      : [newLine()],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branchUser = user?.role === "branch";
  const outletId = outlet ?? (start ? String(start) : "");
  const itemIds = [...new Set(rows.map((r) => Number(r.ingredientId)).filter(Boolean))].sort((a, b) => a - b);
  const { data: notes } = useLoad(
    async () => {
      const lists = await Promise.all([...chosen.map((s) => buying.notes(s.id)), itemIds.length ? buying.notes(null, itemIds) : Promise.resolve([])]);
      return [...new Map(lists.flat().map((n) => [n.id, n])).values()];
    },
    `${chosen.map((s) => s.id).join(",")}|${itemIds.join(",")}`,
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!chosen.length) return setError("Choose at least one supplier to ask.");
    if (!branchUser && !outletId) return setError("Choose the branch that needs the goods.");
    const read = readLines(rows, items, { price: "none" });
    if ("error" in read) return setError(read.error);
    setBusy(true);
    setError(null);
    try {
      const saved = await buying.saveRequest(
        {
          ...(branchUser ? {} : { outletId: Number(outletId) }),
          answerBy: answerBy || null,
          note: note.trim() || null,
          supplierIds: chosen.map((s) => s.id),
          lines: read.lines.map(({ ingredientId, unitId, quantity }) => ({ ingredientId, unitId, quantity })),
        },
        request?.id,
      );
      toast(request ? "Price request saved" : `${saved.number} saved. Nothing is sent yet.`);
      router.push(`/buying/requests/${saved.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save it");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card>
        <h2 className={`mb-3 ${HEADING}`}>Who to ask</h2>
        {chosen.length > 0 && (
          <ul className="mb-4 flex flex-wrap gap-2">
            {chosen.map((s) => (
              <li key={s.id} className="flex items-center rounded-full bg-accent-tint ps-3.5 text-sm font-semibold text-accent-text dark:bg-accent/20 dark:text-brand-mint">
                {s.name}
                <button type="button" onClick={() => setChosen((c) => c.filter((x) => x.id !== s.id))} aria-label={`Do not ask ${s.name}`} className="flex size-9 cursor-pointer items-center justify-center rounded-full hover:bg-black/5 max-md:size-11 dark:hover:bg-white/10">
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Picker
            label={chosen.length ? "Ask another supplier" : "Supplier"}
            value=""
            onChange={(v) => {
              const s = suppliers?.find((x) => String(x.id) === v);
              if (s) setChosen((c) => [...c, { id: s.id, name: s.name }]);
            }}
            options={(suppliers ?? []).filter((s) => !chosen.some((c) => c.id === s.id)).map((s) => ({ value: String(s.id), label: s.name, hint: s.currency ?? undefined }))}
            placeholder="Type a name"
          />
          {!branchUser && (
            <Select label="Branch that needs the goods" value={outletId} onChange={(e) => setOutlet(e.target.value)}>
              <option value="">Choose a branch</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
          <Input label="Answer by" type="date" min={localDay()} value={answerBy} onChange={(e) => setAnswerBy(e.target.value)} />
        </div>
      </Card>
      <NoteList notes={notes ?? []} />
      <Card>
        <h2 className={`mb-1 ${HEADING}`}>Items</h2>
        <p className="mb-4 text-sm text-text-muted dark:text-zinc-400">Every supplier gets the same list, so the answers can be compared.</p>
        <LinesEditor rows={rows} onChange={setRows} items={items} />
      </Card>
      <Card>
        <Textarea label="Message to the suppliers (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Card>
      <FormError>{error}</FormError>
      <ActionBar desktop="md:flex md:justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          Save price request
        </Button>
      </ActionBar>
    </form>
  );
}
