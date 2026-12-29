"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { buying, countText, plural, type BillPolicy, type BuyingItem, type BuyingItemDetail } from "@/lib/buying";
import { useAct, useLoad } from "@/lib/useBuying";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import { confirmDialog } from "@/lib/dialogs";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Modal from "@/components/ui/Modal";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import NoteModal from "@/components/buying/NoteModal";
import { HEADING, NoteList, Rate, smallText } from "@/components/buying/parts";

const ICON = "flex size-8 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page disabled:cursor-default disabled:opacity-30 max-md:size-11 dark:hover:bg-white/10";

export default function ItemModal({ item, onClose, onChanged }: { item: BuyingItem; onClose: () => void; onChanged: () => void }) {
  const { user } = useAuth();
  const manages = isAdminOrManager(user);
  const { data: d, error, reload, setData } = useLoad(() => buying.item(item.id), String(item.id));
  const { act, busy } = useAct();
  const [name, setName] = useState("");
  const [factor, setFactor] = useState("");
  const [note, setNote] = useState(false);

  const run = async (work: () => Promise<BuyingItemDetail>, done: string) => {
    const now = await act(work, done);
    if (now) {
      setData(now);
      onChanged();
    }
    return !!now;
  };
  function move(from: number, by: number) {
    const ids = d!.suppliers.map((s) => s.supplierId);
    const [x] = ids.splice(from, 1);
    ids.splice(from + by, 0, x);
    void run(() => buying.itemSuppliers(item.id, ids), "Order of suppliers saved");
  }

  return (
    <Modal onClose={onClose} size="md" title={item.name} trapFocus footer={(close) => <Button onClick={close}>Done</Button>}>
      {!d ? (
        error ? <LoadFailed what="this item" onRetry={reload} /> : <TableSkeleton rows={3} cols={3} />
      ) : (
        <div className="space-y-6">
          {(d.notes.length > 0 || manages) && (
            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className={HEADING}>Notes</h3>
                {manages && (
                  <Button size="sm" className="max-md:min-h-11" onClick={() => setNote(true)}>
                    <Plus className="size-3.5" />
                    Add note
                  </Button>
                )}
              </div>
              {d.notes.length ? (
                <NoteList
                  notes={d.notes}
                  onRemove={
                    manages
                      ? async (n) => {
                          if ((await confirmDialog({ message: `Remove the note "${n.text}"?`, confirmLabel: "Remove note", destructive: true })) && (await act(() => buying.removeNote(n.id), "Note removed"))) reload();
                        }
                      : undefined
                  }
                />
              ) : (
                <p className={smallText}>A note warns everyone who orders this item, or stops orders for it.</p>
              )}
            </section>
          )}

          <section>
            <h3 className={`mb-1 ${HEADING}`}>How it comes</h3>
            <p className={`mb-3 ${smallText}`}>Your stock counts it by {d.unit}. Add the box or bunch your suppliers sell, with how many are in it.</p>
            {d.units.length > 0 && (
              <ul className="mb-3 divide-y divide-border-light dark:divide-white/10">
                {d.units.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      <span className="font-semibold">{u.name}</span> is {countText(u.factor)} {d.unit}
                    </span>
                    {manages && (
                      <button type="button" disabled={busy} onClick={() => void run(() => buying.removeUnit(item.id, u.id), `${u.name} removed`)} aria-label={`Remove ${u.name}`} className={ICON}>
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {manages && (
              <form
                className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run(() => buying.addUnit(item.id, { name: name.trim(), factor: Number(factor) }), "Added")) {
                    setName("");
                    setFactor("");
                  }
                }}
              >
                <Input label="Name" value={name} maxLength={40} placeholder="Box" onChange={(e) => setName(e.target.value)} />
                <Input label={`How many ${d.unit}`} type="number" min={2} step={1} value={factor} onChange={(e) => setFactor(e.target.value)} />
                <Button type="submit" className="min-h-9 max-sm:col-span-2 max-md:min-h-11" disabled={busy || !name.trim() || !(Number(factor) > 1)}>
                  Add
                </Button>
              </form>
            )}
          </section>

          <section>
            <h3 className={`mb-1 ${HEADING}`}>Who sells it</h3>
            {d.suppliers.length === 0 ? (
              <p className={smallText}>Nobody yet. Add a price for it on a supplier&apos;s page.</p>
            ) : (
              <>
                <p className={`mb-2 ${smallText}`}>The first one is used when Requital suggests an order.</p>
                <ol className="divide-y divide-border-light dark:divide-white/10">
                  {d.suppliers.map((s, i) => (
                    <li key={s.supplierId} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{s.supplierName}</span>
                        <span className="text-text-muted dark:text-zinc-400">
                          {s.cost !== null && s.currency ? (
                            <>
                              <Rate amount={s.cost} currency={s.currency} /> for one {d.unit}
                            </>
                          ) : (
                            "No price"
                          )}
                          {s.leadTimeDays !== null && `, ${plural(s.leadTimeDays, "day")}`}
                        </span>
                      </span>
                      {manages && d.suppliers.length > 1 && (
                        <span className="flex shrink-0">
                          <button type="button" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.supplierName} up`} className={ICON}>
                            <ArrowUp className="size-4" />
                          </button>
                          <button type="button" disabled={busy || i === d.suppliers.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.supplierName} down`} className={ICON}>
                            <ArrowDown className="size-4" />
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>

          <Select
            label="A bill for it is right when it matches"
            value={d.billPolicy ?? ""}
            disabled={!manages || busy}
            onChange={(e) => void run(() => buying.itemPolicy(item.id, (e.target.value || null) as BillPolicy | null), "Saved")}
          >
            <option value="">Same as the rest of the shop</option>
            <option value="received">What was received</option>
            <option value="ordered">What was ordered</option>
          </Select>
        </div>
      )}
      {note && <NoteModal about={item.name} ingredientId={item.id} onClose={() => setNote(false)} onDone={reload} />}
    </Modal>
  );
}
