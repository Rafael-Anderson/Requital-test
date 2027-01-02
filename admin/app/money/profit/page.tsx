"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { books, type ResultLine } from "@/lib/books";
import { dayText, plural } from "@/lib/buying";
import { useAccountantView } from "@/lib/useBooks";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Period, { usePeriod } from "@/components/money/Period";
import Frame, { BranchSelect, InkCard, InkLine, LabelSelect, ListEmpty, Row, Rows, smallText } from "@/components/money/parts";

export default function ProfitPage() {
  const [accountant] = useAccountantView();
  const period = usePeriod();
  const [outletId, setOutletId] = useState("");
  const [labelId, setLabelId] = useState("");
  const q = { ...period.range, outletId: outletId ? Number(outletId) : null, labelId };
  const { data: r, error, reload } = useLoad(() => books.results(q), JSON.stringify(q));

  const line = (l: ResultLine) => {
    const name = (
      <>
        {accountant && <span className="text-text-muted dark:text-zinc-400">{l.code} </span>}
        {l.name}
      </>
    );
    return (
      <div key={l.accountId} className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
        <dt className="min-w-0 break-words">
          {accountant ? (
            <Link className="inline-flex min-h-11 items-center gap-1 hover:underline" href={`/money/entries?account=${l.accountId}&from=${r!.from}&to=${r!.to}`}>
              {name}
            </Link>
          ) : (
            name
          )}
        </dt>
        <dd className="shrink-0 tabular-nums">
          <Money amount={l.amount} currency={r!.currency} />
        </dd>
      </div>
    );
  };
  const sum = (label: string, amount: string, why?: string, big = false) => (
    <div className={`flex items-start justify-between gap-3 border-t border-border py-2.5 font-bold text-text-primary dark:border-white/10 dark:text-zinc-50 ${big ? "text-lg" : "text-[15px]"}`}>
      <dt>
        {label}
        {why && <span className={`block font-normal ${smallText}`}>{why}</span>}
      </dt>
      <dd className="shrink-0 tabular-nums">
        <Money amount={amount} currency={r!.currency} />
      </dd>
    </div>
  );
  const part = (title: string, lines: ResultLine[], end: ReactNode) => (
    <>
      {lines.length > 0 && <div className="pt-3 text-[13px] font-semibold text-text-muted dark:text-zinc-400">{title}</div>}
      {lines.map(line)}
      {end}
    </>
  );
  const goods = (l: ResultLine) => l.type === "cost" && l.code.startsWith("5");

  return (
    <Frame title="Profit">
      <div className="mb-5 grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 md:flex md:flex-wrap md:[&>div]:w-44 md:[&>div:has(input[type=date])]:w-auto">
        <Period value={period} />
        <BranchSelect value={outletId} onChange={setOutletId} />
        <LabelSelect value={labelId} onChange={setLabelId} none="All" />
      </div>
      {!r ? (
        error ? <LoadFailed what="the result" onRetry={reload} /> : <TableSkeleton rows={8} cols={2} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="space-y-4">
            <InkCard title={`${Number(r.profit) < 0 ? "Loss" : "Profit"}, ${dayText(r.from)} to ${dayText(r.to)}`} amount={Math.abs(Number(r.profit))} currency={r.currency}>
              <dl className="mt-3 space-y-1.5 text-sm text-white/80">
                <InkLine label="Income">
                  <Money amount={r.income} currency={r.currency} />
                </InkLine>
                <InkLine label="Costs">
                  <Money amount={r.costs} currency={r.currency} />
                </InkLine>
              </dl>
            </InkCard>
            {r.unknownCost > 0 && (
              <Link href="/money/look" className="flex min-h-11 gap-2.5 rounded-xl bg-warning-bg px-3.5 py-3 text-sm text-warning-text hover:underline dark:bg-amber-500/15 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {plural(r.unknownCost, "sold piece")} {r.unknownCost === 1 ? "has" : "have"} no cost yet, so the real profit is lower. Tell us what {r.unknownCost === 1 ? "it" : "they"} cost.
              </Link>
            )}
            <p className={smallText}>An order counts on the day it is delivered, not on the day it is paid. All figures are without VAT.</p>
          </div>
          {r.lines.length === 0 ? (
            <ListEmpty title="Nothing in these days" text="Choose other days, or wait until an order is delivered." />
          ) : (
            <div className="space-y-6">
              <dl className="rounded-[18px] border border-border bg-surface px-4 pb-3 pt-1 md:px-5 dark:border-white/10 dark:bg-zinc-900">
                {part("Income", r.lines.filter((l) => l.type === "income"), sum("Income together", r.income))}
                {part("Goods and selling", r.lines.filter(goods), sum("Left after goods and selling", r.gross, accountant ? "Also called gross profit." : "What is left to pay rent, wages and the rest."))}
                {part("Running the shop", r.lines.filter((l) => l.type === "cost" && !goods(l)), sum(Number(r.profit) < 0 ? "Loss" : "Profit", r.profit, undefined, true))}
              </dl>
              {!outletId && r.branches.length > 1 && (
                <Rows title="By branch" why="Costs that nobody gave a branch stay with the whole shop.">
                  {r.branches.map((b) => (
                    <Row
                      key={b.outletId ?? "shop"}
                      title={b.name ?? "Whole shop"}
                      sub={
                        <>
                          Income <Money amount={b.income} currency={r.currency} />, costs <Money amount={b.costs} currency={r.currency} />
                        </>
                      }
                      amount={b.profit}
                      currency={r.currency}
                    />
                  ))}
                </Rows>
              )}
            </div>
          )}
        </div>
      )}
    </Frame>
  );
}
