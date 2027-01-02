"use client";

import { books } from "@/lib/books";
import { useAccountantView } from "@/lib/useBooks";
import { useLoad } from "@/lib/useBuying";
import EntryCard from "@/components/money/EntryCard";
import { HEADING, smallText } from "@/components/money/parts";

// What one paper did to the books, for who reads debit and credit.
export default function InBooks({ source, sourceId }: { source: string; sourceId: number }) {
  const [accountant] = useAccountantView();
  const { data } = useLoad(() => (accountant ? books.entries({ source, sourceId }) : Promise.resolve(null)), `${accountant}|${source}|${sourceId}`);
  if (!accountant || !data) return null;
  return (
    <section className="space-y-3">
      <h2 className={HEADING}>In your books</h2>
      {data.items.length === 0 && <p className={smallText}>Not yet. It takes a moment after it is saved.</p>}
      {data.items.map((e) => (
        <EntryCard key={e.id} entry={e} currency={data.currency} />
      ))}
    </section>
  );
}
