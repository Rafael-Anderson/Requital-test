"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Pause, Pencil, Play, Plus } from "lucide-react";
import { dayText, localDay, plusDays } from "@/lib/buying";
import { askLimits } from "@/lib/company-limits";
import { HOME, repeatText, sales, type StandingList, type StandingOrder, type StandingRun } from "@/lib/company-sales";
import { confirmDialog } from "@/lib/dialogs";
import { useOutletFilter } from "@/lib/outlet-context";
import { useAct, useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import { CardRowMenu } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame from "@/components/company/Frame";
import RunModal from "@/components/company/RunModal";
import { Chip, HEADING, LINK, ListEmpty, smallText } from "@/components/company/parts";

const CARD = "overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900";

export default function RepeatingPage() {
  const { selectedOutletId } = useOutletFilter();
  const { data, error, reload, setData } = useLoad(() => sales.repeating({ outletId: selectedOutletId }), String(selectedOutletId));
  const add = (
    <Link href={`${HOME}/repeating/new`}>
      <Button variant="primary">
        <Plus className="size-4" />
        New repeating order
      </Button>
    </Link>
  );
  return (
    <Frame
      title="Repeating orders"
      branch
      actions={
        <CreateButton label="New repeating order" href={`${HOME}/repeating/new`}>
          {add}
        </CreateButton>
      }
    >
      {!data ? (
        error ? <LoadFailed what="repeating orders" onRetry={reload} /> : <TableSkeleton rows={5} cols={3} />
      ) : !data.orders.length ? (
        <ListEmpty title="No repeating orders" text="Fresh flowers for a lobby every Monday, a gift box every month: write it once, and confirm each one before it is made." action={add} />
      ) : (
        // The answer to one confirm is for all branches, so a filtered list asks again.
        <Lists data={data} onChange={(d) => (selectedOutletId ? reload() : setData(d))} reload={reload} />
      )}
    </Frame>
  );
}

function Lists({ data, onChange, reload }: { data: StandingList; onChange: (d: StandingList) => void; reload: () => void }) {
  const router = useRouter();
  const [looking, setLooking] = useState<StandingRun | null>(null);
  const { act, busy } = useAct();
  const waiting = data.runs.filter((r) => r.state === "waiting" || r.state === "working");
  const done = data.runs.filter((r) => r.state === "ordered" || r.state === "skipped");

  async function confirm(r: StandingRun) {
    const next = await act(async () => askLimits((allow) => sales.confirmRun(r.id, allow)));
    if (next) onChange(next);
    else reload();
  }
  async function skip(r: StandingRun) {
    if (!(await confirmDialog({ title: `Skip ${dayText(r.runOn)}?`, message: `${r.company.name} gets nothing that day. Requital does not tell them.`, confirmLabel: "Skip this one", cancelLabel: "Keep it" }))) return;
    const next = await act(() => sales.skipRun(r.id), "Skipped");
    if (next) onChange(next);
  }
  async function pause(o: StandingOrder) {
    if (!o.paused && !(await confirmDialog({ title: `Pause "${o.name}"?`, message: "Days still waiting are taken away. Orders that are made already stay.", confirmLabel: "Pause", cancelLabel: "Keep going" }))) return;
    if ((await act(() => sales.pause(o.id, !o.paused), o.paused ? "Goes on again" : "Paused")) !== undefined) reload();
  }

  return (
    <div className="space-y-8">
      <section>
        <h2 className={HEADING}>To confirm</h2>
        <p className={`mb-3 mt-0.5 ${smallText}`}>Each one becomes a normal order when you confirm it. Nothing is made by itself.</p>
        {waiting.length === 0 ? (
          <p className={`${CARD} px-5 py-6 ${smallText}`}>Nothing to confirm now. The next days show here before they come.</p>
        ) : (
          <ul className={CARD}>
            {waiting.map((r) => (
              <li key={r.id} className="border-t border-border-light px-4 py-3.5 first:border-0 md:flex md:items-center md:gap-4 dark:border-white/10">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-text-primary dark:text-zinc-100">
                    <span className={r.runOn <= plusDays(localDay(), 1) ? "text-warning-text dark:text-amber-300" : ""}>{r.runOn === data.today ? "Today" : dayText(r.runOn)}</span>, {r.company.name}
                  </p>
                  <p className={smallText}>{r.name}</p>
                  {r.problem && <p className="mt-1 text-sm font-medium text-danger-text dark:text-red-300">{r.problem}</p>}
                </div>
                <div className="mt-3 flex gap-2 md:mt-0 [&_button]:max-md:flex-1">
                  <Button disabled={busy} onClick={() => void skip(r)}>
                    Skip
                  </Button>
                  <Button disabled={busy} onClick={() => setLooking(r)}>
                    Look
                  </Button>
                  <Button variant="primary" disabled={busy || r.state === "working"} onClick={() => void confirm(r)}>
                    <Check className="size-4" />
                    Confirm
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className={`mb-3 ${HEADING}`}>All repeating orders</h2>
        <ul className={CARD}>
          {data.orders.map((o) => (
            <li key={o.id} className="flex items-start gap-3 border-t border-border-light px-4 py-3.5 first:border-0 dark:border-white/10">
              <div className="min-w-0 flex-1">
                <Link href={`${HOME}/repeating/${o.id}`} className={`${LINK} max-md:inline-flex max-md:min-h-11 max-md:items-center`}>
                  {o.name}
                </Link>
                <p className={smallText}>
                  {o.company.name}. {repeatText(o)}
                  {o.endsOn ? `, until ${dayText(o.endsOn)}` : ""}.
                </p>
                <p className={smallText}>{o.paused ? "No new days while it is paused." : o.next ? `Next: ${dayText(o.next)}` : "No more days to come."}</p>
              </div>
              {o.paused && <Chip tone="quiet">Paused</Chip>}
              <CardRowMenu
                label={`Actions for ${o.name}`}
                items={[
                  { label: o.paused ? "Go on again" : "Pause", icon: o.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />, onClick: () => void pause(o) },
                  { label: "Change", icon: <Pencil className="size-3.5" />, onClick: () => router.push(`${HOME}/repeating/${o.id}`) },
                ]}
              />
            </li>
          ))}
        </ul>
      </section>
      {done.length > 0 && (
        <section>
          <h2 className={`mb-3 ${HEADING}`}>Done lately</h2>
          <ul className={CARD}>
            {done.map((r) => (
              <li key={r.id} className="flex min-h-14 items-center justify-between gap-3 border-t border-border-light px-4 py-2.5 text-sm first:border-0 dark:border-white/10">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-text-primary dark:text-zinc-100">
                    {dayText(r.runOn)}, {r.company.name}
                  </span>
                  <span className={smallText}>{r.name}</span>
                </span>
                {r.order ? (
                  <Link href={`/orders/${r.order.id}`} className={`${LINK} shrink-0`}>
                    Order #{r.order.number}
                  </Link>
                ) : (
                  <Chip tone="quiet">Skipped</Chip>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {looking && <RunModal run={looking} onClose={() => setLooking(null)} onDone={onChange} />}
    </div>
  );
}
