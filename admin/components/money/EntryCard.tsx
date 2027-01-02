import type { ReactNode } from "react";
import { JOURNALS, type Entry } from "@/lib/books";
import { dayText } from "@/lib/buying";
import { formatAmount } from "@/lib/money";
import { Chip, smallText } from "@/components/money/parts";

const shown = (n: string, currency: string) => (Number(n) ? formatAmount(n, currency) : "");

// One entry the way an accountant reads it. On a phone the two columns stay; only the
// branch and the name move under the account.
export default function EntryCard({ entry: e, currency, actions }: { entry: Entry; currency: string; actions?: ReactNode }) {
  return (
    <article className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-semibold text-text-primary dark:text-zinc-100">{e.text}</h3>
          <p className={smallText}>
            {[e.number, dayText(e.day), JOURNALS[e.journal] ?? e.journal, e.by].filter(Boolean).join(", ")}
            {e.belongsTo && `. Belongs to ${dayText(e.belongsTo)}, which is locked`}
          </p>
        </div>
        <span className="flex items-center gap-2">
          {e.reverses && <Chip tone="quiet">Turns {e.reverses} round</Chip>}
          {e.reversedBy && <Chip tone="quiet">Turned round by {e.reversedBy}</Chip>}
          {actions}
        </span>
      </header>
      <table className="w-full text-sm max-md:block max-md:[&>*]:block">
        <thead>
          <tr className="max-md:grid max-md:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] border-y border-border-light text-[13px] text-text-muted dark:border-white/10 dark:text-zinc-400">
            <th className="px-4 py-2 text-start font-semibold">Account</th>
            <th className="w-24 px-2 py-2 text-end font-semibold md:w-32">Debit</th>
            <th className="w-24 px-4 py-2 text-end font-semibold max-md:ps-0 md:w-32">Credit</th>
          </tr>
        </thead>
        <tbody>
          {e.lines.map((l, i) => {
            const more = [l.who, l.detail, l.outlet, l.label, l.taxRate !== null && Number(l.taxRate) ? `VAT ${l.taxRate}%` : null].filter(Boolean).join(", ");
            return (
              <tr key={i} className="align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] max-md:pb-1.5">
                <td className="break-words px-4 py-1.5">
                  <span className="text-text-muted dark:text-zinc-400">{l.code}</span> {l.account}
                  {more && <span className={`block max-md:hidden ${smallText}`}>{more}</span>}
                </td>
                <td className="px-2 py-1.5 text-end tabular-nums">{shown(l.debit, currency)}</td>
                <td className="px-4 py-1.5 text-end tabular-nums max-md:ps-0">{shown(l.credit, currency)}</td>
                {more && <td className={`col-span-3 break-words px-4 md:hidden ${smallText}`}>{more}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="h-2" />
    </article>
  );
}
