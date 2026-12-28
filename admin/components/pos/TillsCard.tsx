"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { pos } from "@/lib/api";
import { promptDialog } from "@/lib/dialogs";
import type { PosTill } from "@/lib/pos-types";

/** The cash drawers of each branch: names, new ones, and switching one off. */
export default function TillsCard() {
  const [places, setPlaces] = useState<{ id: number; name: string; tills: PosTill[] }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    pos
      .start()
      .then(async ({ outlets }) => Promise.all(outlets.map(async (o) => ({ id: o.id, name: o.name, tills: await pos.tills(o.id) }))))
      .then((all) => live && setPlaces(all))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  async function change(outletId: number, work: () => Promise<PosTill[]>) {
    setBusy(true);
    try {
      const tills = await work();
      setPlaces((all) => all?.map((p) => (p.id === outletId ? { ...p, tills } : p)) ?? null);
      toast("Saved");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  const name = async (title: string, now = "") => (await promptDialog({ title, message: "A name staff will know it by", defaultValue: now, confirmLabel: "Save" }))?.trim();

  return (
    <Card>
      <h3 className="mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50">Tills</h3>
      <p className="text-sm text-text-muted">One for each cash drawer. Each is opened with a count and closed with a count.</p>
      {failed && <p className="mt-3 text-sm text-text-muted">The tills could not be loaded. Open this page again to retry.</p>}
      {!places && !failed && <div className="mt-3 h-14 animate-pulse rounded-lg bg-border-light motion-reduce:animate-none dark:bg-white/5" role="status" aria-label="Loading the tills" />}
      {places?.map((place) => (
        <section key={place.id} className="mt-4">
          <h4 className="text-sm font-semibold text-text-primary dark:text-zinc-100">{place.name}</h4>
          <ul className="divide-y divide-border-light dark:divide-white/5">
            {place.tills.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 max-md:basis-full">
                  <span className={`block truncate text-sm font-medium max-md:text-base ${t.active ? "text-text-primary dark:text-zinc-100" : "text-text-faint"}`}>{t.name}</span>
                  <span className="block text-xs text-text-muted max-md:text-sm">{!t.active ? "Off" : t.shift ? "Open now" : "Closed"}</span>
                </span>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    const next = await name(`Rename ${t.name}`, t.name);
                    if (next && next !== t.name) void change(place.id, () => pos.changeTill(t.id, { name: next }));
                  }}
                >
                  Rename
                </Button>
                <Button disabled={busy || !!t.shift} onClick={() => void change(place.id, () => pos.changeTill(t.id, { active: !t.active }))}>
                  {t.active ? "Switch off" : "Switch on"}
                </Button>
              </li>
            ))}
          </ul>
          <Button
            disabled={busy}
            onClick={async () => {
              const next = await name(`Add a till at ${place.name}`);
              if (next) void change(place.id, () => pos.addTill(place.id, next));
            }}
          >
            Add a till
          </Button>
        </section>
      ))}
    </Card>
  );
}
