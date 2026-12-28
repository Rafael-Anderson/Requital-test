"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp } from "lucide-react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import MultiCombobox from "@/components/ui/MultiCombobox";
import { useToast } from "@/components/ui/Toast";
import { listCollections, pos } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import type { PosStation } from "@/lib/pos-types";

type Draft = Omit<PosStation, "id"> & { id?: number };

/** The screens in the kitchen and at the bar, and what each of them makes. */
export default function StationsCard({ onCount }: { onCount: (n: number) => void }) {
  const [list, setList] = useState<PosStation[] | null>(null);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Draft | null>(null);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    Promise.all([pos.stations(), listCollections()])
      .then(([s, c]) => {
        if (!live) return;
        setList(s);
        onCount(s.length);
        setCategories(c.map(({ id, name }) => ({ id, name })));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [onCount]);

  async function save(next: Draft[], said: string) {
    setBusy(true);
    try {
      const now = await pos.saveStations(next.map(({ id, name, takesRest, collectionIds }) => ({ ...(id && { id }), name: name.trim(), takesRest, collectionIds })));
      setList(now);
      onCount(now.length);
      setEdit(null);
      toast(said);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  const nameOf = (id: number) => categories.find((c) => c.id === id)?.name ?? "A category that was removed";
  const makes = (s: PosStation) => [...s.collectionIds.map(nameOf), ...(s.takesRest ? ["everything else"] : [])].join(", ") || "Nothing yet";
  const missing = !!list?.length && !list.some((s) => s.takesRest);

  return (
    <Card>
      <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Kitchen and bar screens</h3>
      <p className="text-sm text-text-muted">Each item goes to the screen that makes it. The cook marks it ready, and the till tells who has to bring it. With no screen here, nothing changes at the till.</p>
      {failed && <p className="mt-3 text-sm text-text-muted">The screens could not be loaded. Open this page again to retry.</p>}
      {!list && !failed && <div className="mt-3 h-14 animate-pulse rounded-lg bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the screens" />}
      {list && (
        <>
          <ul className="mt-2 divide-y divide-border-light dark:divide-white/5">
            {list.map((s, i) => (
              <li key={s.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-text-primary max-md:text-base dark:text-zinc-100">{s.name}</span>
                  <span className="line-clamp-2 text-xs text-text-muted max-md:text-sm">{makes(s)}</span>
                </span>
                {i > 0 && (
                  <button type="button" disabled={busy} aria-label={`Move ${s.name} up`} onClick={() => void save(list.map((x, k) => (k === i - 1 ? s : k === i ? list[i - 1] : x)), "Order saved")} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-border-light dark:hover:bg-white/10">
                    <ArrowUp className="size-5" aria-hidden="true" />
                  </button>
                )}
                <Button disabled={busy} onClick={() => setEdit(s)}>
                  Change
                </Button>
              </li>
            ))}
          </ul>
          {list.length > 1 && <p className="mt-1.5 text-xs text-text-faint max-md:text-sm">A product in the categories of two screens goes to the upper one.</p>}
          {missing && <p className="mt-2 text-sm font-medium text-warning-text dark:text-amber-300">Products in no category of a screen are not sent anywhere. Give one screen &quot;everything else&quot;.</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button disabled={busy || list.length >= 10} onClick={() => setEdit({ name: "", takesRest: !list.some((s) => s.takesRest), collectionIds: [] })}>
              Add a screen
            </Button>
            {list.length > 0 && (
              <Link href="/pos/kitchen" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:text-base dark:text-accent">
                Open the kitchen screen
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </>
      )}
      {edit && list && (
        <StationModal
          station={edit}
          others={list.filter((s) => s.id !== edit.id)}
          categories={categories}
          busy={busy}
          onClose={() => setEdit(null)}
          onSave={(next) => void save(edit.id ? list.map((s) => (s.id === edit.id ? next : s)) : [...list, next], "Saved")}
          onRemove={async () => {
            if (await confirmDialog({ title: `Remove ${edit.name}?`, message: "What it still shows disappears from the kitchen. Finished sales stay as they are.", confirmLabel: "Remove", destructive: true })) void save(list.filter((s) => s.id !== edit.id), "Removed");
          }}
        />
      )}
    </Card>
  );
}

function StationModal({ station, others, categories, busy, onClose, onSave, onRemove }: { station: Draft; others: PosStation[]; categories: { id: number; name: string }[]; busy: boolean; onClose: () => void; onSave: (s: Draft) => void; onRemove: () => void }) {
  const [name, setName] = useState(station.name);
  const [ids, setIds] = useState(station.collectionIds.map(String));
  const [rest, setRest] = useState(station.takesRest);
  const taken = new Map(others.flatMap((s) => s.collectionIds.map((id) => [id, s.name] as const)));
  const restAt = others.find((s) => s.takesRest);
  const options = categories.filter((c) => !taken.has(c.id)).map((c) => ({ value: String(c.id), label: c.name }));
  return (
    <Modal title={station.id ? "Change this screen" : "New screen"} size="md" onClose={onClose}>
      {(requestClose) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ id: station.id, name, takesRest: rest && !restAt, collectionIds: ids.map(Number) });
          }}
        >
          <div className="space-y-5">
            <Input label="Name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="For example: Kitchen, or Bar" />
            <MultiCombobox label="Categories it makes" value={ids} onChange={setIds} options={options} placeholder="Choose categories" />
            {taken.size > 0 && <p className="!mt-1.5 text-xs text-text-muted max-md:text-sm">Categories another screen makes are not in the list.</p>}
            {restAt ? <p className="text-sm text-text-muted">{restAt.name} gets everything else.</p> : <Checkbox label="And everything that belongs to no other screen" checked={rest} onChange={(e) => setRest(e.target.checked)} />}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4 dark:border-white/10">
            {station.id && (
              <Button type="button" variant="danger" disabled={busy} onClick={onRemove}>
                Remove
              </Button>
            )}
            <Button type="button" onClick={requestClose} className="ms-auto">
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
