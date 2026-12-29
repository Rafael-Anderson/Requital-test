"use client";

import { useState } from "react";
import { AGES, HOME, sales, type Owed, type OwedRow } from "@/lib/company-sales";
import { sumMoney } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { CardList, CardListItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import CompanyPayModal from "@/components/company/CompanyPayModal";
import Frame from "@/components/company/Frame";
import { AgeBar, ListEmpty, RowLink, smallText } from "@/components/company/parts";

export default function OwedPage() {
  const { data, error, reload } = useLoad(sales.owed, "owed");
  return (
    <Frame title="Who owes you">
      {!data ? (
        error ? <LoadFailed what="what is owed" onRetry={reload} /> : <TableSkeleton rows={6} cols={6} />
      ) : data.currencies.length === 0 ? (
        <ListEmpty title="Nobody owes you anything" text="An invoice that is not paid shows here, with how late it is." />
      ) : (
        <div className="space-y-8">
          {data.currencies.map((c) => (
            <Currency key={c.currency} c={c} onChanged={reload} />
          ))}
        </div>
      )}
    </Frame>
  );
}

function Currency({ c, onChanged }: { c: Owed["currencies"][number]; onChanged: () => void }) {
  const [paying, setPaying] = useState<OwedRow | null>(null);
  const { currency } = c;
  const lateOf = (r: OwedRow) => sumMoney([r.d30, r.d60, r.d90, r.older], currency);
  const cell = (n: number, bad = false) => (n ? <span className={bad ? "font-semibold text-danger-text dark:text-red-300" : ""}><Money amount={n} currency={currency} /></span> : <span className="text-text-faint">0</span>);
  return (
    <section>
      <Card className="mb-4">
        <p className={smallText}>Owed on invoices</p>
        <p className="mb-4 text-3xl font-bold tabular-nums text-text-primary dark:text-zinc-50">
          <Money amount={c.total.all} currency={currency} />
        </p>
        <AgeBar ages={c.total} currency={currency} />
        {c.total.unused > 0 && (
          <p className={`mt-3 ${smallText}`}>
            You hold <Money amount={c.total.unused} currency={currency} /> of theirs that is on no invoice yet.
          </p>
        )}
      </Card>
      <CardList>
        {c.companies.map((r) => (
          <CardListItem
            key={r.id}
            href={`${HOME}/companies/${r.id}`}
            openLabel={`Open ${r.name}`}
            actions={
              <Button size="sm" onClick={() => setPaying(r)}>
                They paid
              </Button>
            }
          >
            <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{r.name}</div>
            <div className="text-[15px] font-bold tabular-nums text-text-primary dark:text-zinc-100">
              <Money amount={r.all} currency={currency} />
            </div>
            {lateOf(r) > 0 ? (
              <div className="text-sm font-semibold text-danger-text dark:text-red-300">
                <Money amount={lateOf(r)} currency={currency} /> late
              </div>
            ) : (
              <div className={smallText}>{r.all > 0 ? "Not due yet" : "Has unused money with you"}</div>
            )}
          </CardListItem>
        ))}
      </CardList>
      <Table className="hidden overflow-x-auto md:block [&_td.text-end]:whitespace-nowrap">
        <THead>
          <TR>
            <TH className="text-start">Customer</TH>
            {AGES.map((a) => (
              <TH key={a.key} className="text-end" title={a.long}>
                {a.key === "notDue" ? a.label : `${a.label} days`}
              </TH>
            ))}
            <TH className="text-end">All</TH>
            <TH className="text-end">
              <span className="sr-only">Actions</span>
            </TH>
          </TR>
        </THead>
        <TBody>
          {c.companies.map((r) => (
            <TR key={r.id}>
              <TD>
                <RowLink href={`${HOME}/companies/${r.id}`}>{r.name}</RowLink>
                {r.unused > 0 && (
                  <div className="text-xs text-text-muted dark:text-zinc-400">
                    <Money amount={r.unused} currency={currency} /> not used yet
                  </div>
                )}
              </TD>
              {AGES.map((a) => (
                <TD key={a.key} className="text-end tabular-nums">
                  {cell(r[a.key], a.key === "d90" || a.key === "older")}
                </TD>
              ))}
              <TD className="text-end font-bold tabular-nums text-text-primary dark:text-zinc-100">
                <Money amount={r.all} currency={currency} />
              </TD>
              <TD className="text-end">
                <Button size="sm" onClick={() => setPaying(r)}>
                  They paid
                </Button>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {paying && <CompanyPayModal company={paying} currency={currency} unused={paying.unused} onClose={() => setPaying(null)} onDone={onChanged} />}
    </section>
  );
}
