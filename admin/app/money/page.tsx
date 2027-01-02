"use client";

import Link from "next/link";
import { ChevronRight, Plus, SearchCheck } from "lucide-react";
import { books, monthText, type Overview } from "@/lib/books";
import { dayText, plural } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import CreateButton from "@/components/phone/CreateButton";
import Frame, { HEADING, InkCard, InkLine, smallText } from "@/components/money/parts";

export default function MoneyPage() {
  const { data, error, reload } = useLoad(books.overview, "overview");
  return (
    <Frame
      title="Money"
      actions={
        <CreateButton label="Add a cost" href="/money/costs/new">
          <Link href="/money/costs/new">
            <Button variant="primary">
              <Plus className="size-4" />
              Add a cost
            </Button>
          </Link>
        </CreateButton>
      }
    >
      {!data ? (
        error ? <LoadFailed what="the overview" onRetry={reload} /> : <TableSkeleton rows={6} cols={2} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="space-y-4">
            <Earned o={data} />
            <Link href="/money/look" className="flex min-h-16 items-center gap-3.5 rounded-[18px] border border-border bg-surface px-4 py-3 hover:bg-page dark:border-white/10 dark:bg-zinc-900 dark:hover:bg-white/5">
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${data.look ? "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-300" : "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint"}`}>
                <SearchCheck className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-text-primary dark:text-zinc-100">{data.look ? `${plural(data.look, "thing")} to look at` : "Nothing to look at"}</span>
                <span className={smallText}>{data.waiting ? `${plural(data.waiting, "more thing")} on the way into your books.` : data.checkedOn ? `Compared with your shop on ${dayText(data.checkedOn)}.` : "Your books are compared with your shop every night."}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
            </Link>
          </div>
          <Where o={data} />
        </div>
      )}
    </Frame>
  );
}

function Earned({ o }: { o: Overview }) {
  const now = o.thisMonth;
  const before = o.lastMonth;
  const loss = Number(now.profit) < 0;
  return (
    <InkCard title={`${loss ? "Loss" : "Profit"} in ${monthText(now.month)} so far`} amount={Math.abs(Number(now.profit))} currency={o.currency}>
      <dl className="mt-3 space-y-1.5 text-sm text-white/80">
        <InkLine label="Income">
          <Money amount={now.income} currency={o.currency} />
        </InkLine>
        <InkLine label="Costs">
          <Money amount={now.costs} currency={o.currency} />
        </InkLine>
        {(Number(before.income) !== 0 || Number(before.costs) !== 0) && (
          <div className="flex justify-between gap-3 border-t border-white/15 pt-2">
            <dt>{Number(before.profit) < 0 ? "Loss" : "Profit"} in {monthText(before.month)}</dt>
            <dd className="tabular-nums">
              <Money amount={Math.abs(Number(before.profit))} currency={o.currency} />
            </dd>
          </div>
        )}
      </dl>
      <Link href="/money/profit" className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm font-bold text-[#00D2B4] hover:underline">
        See how it was made
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
      </Link>
    </InkCard>
  );
}

// Two lists on one scale: the length of a line is its amount, so what you have and what you
// owe can be compared by eye.
function Where({ o }: { o: Overview }) {
  const cash = [
    [o.cashParts.tills, "tills"],
    [o.cashParts.safe, "the shop"],
    [o.cashParts.riders, "riders"],
  ].filter(([n]) => Number(n) !== 0);
  const have = [
    { label: "Money in the bank", amount: o.bank, href: "/money/moves" },
    { label: "Cash", amount: o.cash, href: "/money/moves", sub: cash.length > 1 ? `In ${cash.map(([, w]) => w).join(", ")}` : undefined },
    { label: "On the way to your bank", amount: o.onTheWay, href: "/money/owed", sub: "Card payments and delivery apps" },
    { label: "You are owed", amount: o.owedToYou, href: "/money/owed", sub: "Delivered, not paid yet" },
    { label: "Stock", amount: o.stock, href: "/inventory", sub: "At what it cost you" },
  ];
  const owe = [
    { label: "Bills, taxes and loans", amount: o.youOwe, href: "/money/owe", sub: "To suppliers, for VAT, loans and to your team" },
    { label: "Customers paid ahead", amount: o.customersPaidAhead, href: "/money/owe", sub: "Orders to deliver, gift cards, store credit" },
  ];
  const most = Math.max(1, ...[...have, ...owe].map((r) => Math.abs(Number(r.amount))));
  const list = (rows: typeof have, tone: string) => (
    <ul>
      {rows.map((r) => (
        <li key={r.label} className="border-t border-border-light first:border-0 dark:border-white/10">
          <Link href={r.href} className="block px-4 py-3 hover:bg-page md:px-5 dark:hover:bg-white/5">
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] font-semibold text-text-primary dark:text-zinc-100">{r.label}</span>
              <span className={`shrink-0 text-base font-bold tabular-nums ${Number(r.amount) < 0 ? "text-danger-text dark:text-red-300" : "text-text-primary dark:text-zinc-50"}`}>
                <Money amount={r.amount} currency={o.currency} />
              </span>
            </span>
            {r.sub && <span className={smallText}>{r.sub}</span>}
            <span aria-hidden="true" className="mt-2 block h-1.5 rounded-full bg-border-light dark:bg-white/10">
              <span className={`block h-full rounded-full ${Number(r.amount) < 0 ? "bg-danger-text dark:bg-red-400" : tone}`} style={{ width: `${Number(r.amount) ? Math.max(1, (Math.abs(Number(r.amount)) / most) * 100) : 0}%` }} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="overflow-hidden rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900">
      <h2 className={`px-4 pt-4 md:px-5 ${HEADING}`}>You have</h2>
      {list(have, "bg-accent")}
      <h2 className={`border-t border-border px-4 pt-4 md:px-5 dark:border-white/10 ${HEADING}`}>You owe</h2>
      {list(owe, "bg-[#d99a2b]")}
    </div>
  );
}
