"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { books, type Entry } from "@/lib/books";
import { dayText, newKey } from "@/lib/buying";
import { useAuth } from "@/lib/auth-context";
import { useAccounts, useBooks } from "@/lib/useBooks";
import { useLoad } from "@/lib/useBuying";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import Picker from "@/components/ui/Picker";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import EntryCard from "@/components/money/EntryCard";
import FormModal, { need } from "@/components/money/FormModal";
import Pages from "@/components/money/Pages";
import Period, { usePeriod } from "@/components/money/Period";
import Words from "@/components/money/Words";
import Frame, { ListEmpty } from "@/components/money/parts";

function Entries() {
  const q = useSearchParams();
  const { user } = useAuth();
  const { state } = useBooks();
  const accounts = useAccounts();
  const from = q.get("from");
  const to = q.get("to");
  // One paper or one account was asked for: then all days count.
  const period = usePeriod("month", from && to ? { from, to } : q.get("account") || q.get("sourceId") ? { from: state.startDate!, to: state.today } : undefined);
  const [accountId, setAccountId] = useState(q.get("account") ?? "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [turning, setTurning] = useState<Entry | null>(null);
  const ask = { page, ...period.range, accountId, search: search.trim(), source: q.get("source"), sourceId: q.get("sourceId") };
  const { data, error, reload } = useLoad(() => books.entries(ask), JSON.stringify(ask));
  const first = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  return (
    <>
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:flex md:flex-wrap md:[&>div]:w-48 md:[&>div:has(input[type=date])]:w-auto">
        <Period value={{ ...period, set: first(period.set), setRange: first(period.setRange) }} />
        <div>
          <Picker label="Account" value={accountId} onChange={first(setAccountId)} options={[{ value: "", label: "All accounts" }, ...(accounts ?? []).map((a) => ({ value: String(a.id), label: `${a.code} ${a.name}` }))]} placeholder="All accounts" />
        </div>
        <Input label="Search" type="search" value={search} maxLength={100} placeholder="Words or a number" onChange={(e) => first(setSearch)(e.target.value)} />
      </div>
      {!data ? (
        error ? <LoadFailed what="the entries" onRetry={reload} /> : <TableSkeleton rows={6} cols={3} />
      ) : data.items.length === 0 ? (
        <ListEmpty title="No entries in these days" text="Choose other days or another account. Entries come by themselves when you sell, buy or write down a cost." />
      ) : (
        <>
          <div className="space-y-4">
            {data.items.map((e) => (
              <EntryCard
                key={e.id}
                entry={e}
                currency={data.currency}
                actions={
                  user?.role === "admin" &&
                  e.source === "manual" &&
                  !e.reversedBy &&
                  !e.reverses && (
                    <Button size="sm" className="max-md:min-h-11" onClick={() => setTurning(e)}>
                      Turn round
                    </Button>
                  )
                }
              />
            ))}
          </div>
          <Pages data={data} onPage={setPage} />
        </>
      )}
      <Words />
      {turning && <TurnModal entry={turning} today={state.today} onClose={() => setTurning(null)} onDone={reload} />}
    </>
  );
}

function TurnModal({ entry, today, onClose, onDone }: { entry: Entry; today: string; onClose: () => void; onDone: () => void }) {
  const [clientKey] = useState(newKey);
  const [day, setDay] = useState(today);
  const [reason, setReason] = useState("");
  return (
    <FormModal
      size="sm"
      title={`Turn ${entry.number} round`}
      saveLabel="Turn round"
      onClose={onClose}
      onDone={onDone}
      save={async () => {
        need(reason.trim(), "Say why.");
        await books.reverse(entry.id, { clientKey, day, reason: reason.trim() });
        return "Turned round";
      }}
    >
      <p className="text-sm text-text-muted dark:text-zinc-400">The entry of {dayText(entry.day)} stays. A new one takes its amounts away again.</p>
      <Input label="Day" type="date" value={day} min={entry.day} max={today} onChange={(e) => setDay(e.target.value)} />
      <Input label="Why" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
    </FormModal>
  );
}

export default function EntriesPage() {
  const { user } = useAuth();
  return (
    <Frame
      title="Entries"
      actions={
        user?.role === "admin" && (
          <CreateButton label="New entry" href="/money/entries/new">
            <Link href="/money/entries/new">
              <Button variant="primary">
                <Plus className="size-4" />
                New entry
              </Button>
            </Link>
          </CreateButton>
        )
      }
    >
      <Suspense>
        <Entries />
      </Suspense>
    </Frame>
  );
}
