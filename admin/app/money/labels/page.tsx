"use client";

import { useState } from "react";
import { Archive, Pencil, Plus } from "lucide-react";
import { books, type Label } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { useLabels } from "@/lib/useBooks";
import { useAct } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import { CardRowMenu } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import FormModal, { need } from "@/components/money/FormModal";
import Frame, { Chip, Hint, ListEmpty, smallText } from "@/components/money/parts";

export default function LabelsPage() {
  const { data, error, reload } = useLabels();
  const { act } = useAct();
  const [editing, setEditing] = useState<Label | "new" | null>(null);
  return (
    <Frame
      title="Labels"
      actions={
        <CreateButton label="New label" onClick={() => setEditing("new")}>
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" />
            New label
          </Button>
        </CreateButton>
      }
    >
      <Hint>A wedding, an event, a pop-up shop: give its orders and its costs the same label, and see what was left.</Hint>
      {!data ? (
        error ? <LoadFailed what="your labels" onRetry={reload} /> : <TableSkeleton rows={4} cols={3} />
      ) : data.items.length === 0 ? (
        <ListEmpty title="No labels yet" text="Make one for your next event, then choose it on an order, a supplier bill or a cost." />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.items.map((l) => {
            const used = l.budget && Number(l.budget) > 0 ? (Number(l.spent) / Number(l.budget)) * 100 : null;
            return (
              <li key={l.id} className={`rounded-[18px] border border-border bg-surface p-4 dark:border-white/10 dark:bg-zinc-900 ${l.archived ? "opacity-70" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words text-[15px] font-bold text-text-primary dark:text-zinc-50">{l.name}</h2>
                    {(l.startsOn || l.endsOn) && (
                      <p className={smallText}>
                        {dayText(l.startsOn)}
                        {l.endsOn && l.endsOn !== l.startsOn ? ` to ${dayText(l.endsOn)}` : ""}
                      </p>
                    )}
                  </div>
                  {l.archived ? (
                    <Chip tone="quiet">Put away</Chip>
                  ) : (
                    <CardRowMenu
                      label={`More actions for ${l.name}`}
                      items={[
                        { label: "Change", icon: <Pencil className="size-3.5" />, onClick: () => setEditing(l) },
                        { label: "Put away", icon: <Archive className="size-3.5" />, onClick: () => void act(() => books.archiveLabel(l.id), "Put away").then((ok) => ok && reload()) },
                      ]}
                    />
                  )}
                </div>
                <dl className="mt-3 space-y-1 text-sm">
                  {[
                    ["Income", l.income],
                    ["Costs", l.spent],
                    [Number(l.result) < 0 ? "Loss" : "Left", l.result],
                  ].map(([k, v], i) => (
                    <div key={k} className={`flex justify-between gap-3 ${i === 2 ? "border-t border-border-light pt-1.5 text-[15px] font-bold dark:border-white/10" : ""}`}>
                      <dt>{k}</dt>
                      <dd className="tabular-nums">
                        <Money amount={v} currency={data.currency} />
                      </dd>
                    </div>
                  ))}
                </dl>
                {used !== null && (
                  <div className="mt-3">
                    <div className="h-2 overflow-hidden rounded-full bg-border-light dark:bg-white/10" aria-hidden="true">
                      <div className={`h-full rounded-full ${used > 100 ? "bg-danger-text dark:bg-red-400" : "bg-accent"}`} style={{ width: `${Math.min(100, Math.max(0, used))}%` }} />
                    </div>
                    <p className={`mt-1.5 ${smallText}`}>
                      {used > 100 ? "Over the budget of " : `${Math.round(used)}% of the budget of `}
                      <Money amount={l.budget} currency={data.currency} />
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <LabelModal label={editing === "new" ? null : editing} currency={data?.currency ?? ""} onClose={() => setEditing(null)} onDone={reload} />}
    </Frame>
  );
}

function LabelModal({ label, currency, onClose, onDone }: { label: Label | null; currency: string; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(label?.name ?? "");
  const [budget, setBudget] = useState(label?.budget ? String(Number(label.budget)) : "");
  const [startsOn, setStartsOn] = useState(label?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(label?.endsOn ?? "");
  return (
    <FormModal
      title={label ? "Change label" : "New label"}
      saveLabel="Save"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(name.trim(), "Give it a name.");
        need(!budget || Number(budget) >= 0, "The budget has to be a number of 0 or more.");
        const d = { name: name.trim(), budget: budget ? Number(budget) : null, startsOn: startsOn || null, endsOn: endsOn || null };
        await (label ? books.saveLabel(label.id, d) : books.addLabel(d));
        return "Label saved";
      }}
    >
      <Input label="Name" value={name} maxLength={80} placeholder="Wedding in March" onChange={(e) => setName(e.target.value)} />
      <Input label={`Budget for its costs (${currency}, optional)`} type="number" min={0} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="First day (optional)" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        <Input label="Last day (optional)" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />
      </div>
    </FormModal>
  );
}
