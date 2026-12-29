"use client";

import { useState } from "react";
import { Target } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { localDay } from "@/lib/buying";
import { sales, type SalesReport } from "@/lib/company-sales";
import { useBasics, useLoad } from "@/lib/useBuying";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { FormModal } from "@/components/buying/OrderModals";
import Frame, { Hint } from "@/components/company/Frame";
import { HEADING, ListEmpty, smallText } from "@/components/company/parts";

type Person = SalesReport["people"][number];

export default function TeamPage() {
  const { user } = useAuth();
  const shop = useBasics();
  const [month, setMonth] = useState(localDay().slice(0, 7));
  const [open, setOpen] = useState<Person | null>(null);
  const { data, error, reload } = useLoad(() => sales.report(month), month);
  return (
    <Frame title="Salespeople">
      <Hint>What each person sold to companies in a month. Commission counts only on orders that are paid in full, without tax. This is a report: Requital pays nobody.</Hint>
      <div className="mb-4 w-full md:w-56">
        <Input label="Month" type="month" value={month} max={localDay().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      {!data ? (
        error ? <LoadFailed what="the report" onRetry={reload} /> : <TableSkeleton rows={4} cols={4} />
      ) : data.people.length === 0 ? (
        <ListEmpty title="Nobody sold to a company this month" text="Choose a salesperson on a company or a quote, and their orders count here." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.people.map((p) => (
            <Card key={p.userId}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className={`truncate ${HEADING}`}>{p.name}</h2>
                  <p className={smallText}>{p.commissionPercent === null ? "No commission" : `${p.commissionPercent}% commission`}</p>
                </div>
                {user?.role === "admin" && (
                  <Button size="sm" onClick={() => setOpen(p)}>
                    <Target className="size-3.5" />
                    Set
                  </Button>
                )}
              </div>
              {p.amounts.length === 0 && <p className={`mt-4 ${smallText}`}>No orders this month.</p>}
              {p.amounts.map((a) => (
                <div key={a.currency} className="mt-4 text-sm">
                  <p className="text-2xl font-bold tabular-nums text-text-primary dark:text-zinc-50">
                    <Money amount={a.paid} currency={a.currency} />
                  </p>
                  <p className={smallText}>
                    paid, from {a.paidOrders} of {a.orders} orders
                  </p>
                  {a.target !== null && a.target > 0 && (
                    <div className="mt-3">
                      <div className="h-2 overflow-hidden rounded-full bg-page dark:bg-white/10" aria-hidden="true">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (a.paid / a.target) * 100)}%` }} />
                      </div>
                      <p className={`mt-1.5 ${smallText}`}>
                        {Math.round((a.paid / a.target) * 100)}% of the target of <Money amount={a.target} currency={a.currency} />
                      </p>
                    </div>
                  )}
                  <dl className="mt-3 space-y-1.5 border-t border-border-light pt-3 dark:border-white/10">
                    <Line label="Sold in all" amount={a.sold} currency={a.currency} />
                    {a.commission !== null && <Line label="Commission" amount={a.commission} currency={a.currency} strong />}
                  </dl>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}
      {open && shop && <SetModal person={open} month={month} currency={shop.currency} onClose={() => setOpen(null)} onDone={reload} />}
    </Frame>
  );
}

const Line = ({ label, amount, currency, strong }: { label: string; amount: number; currency: string; strong?: boolean }) => (
  <div className={`flex justify-between gap-3 tabular-nums ${strong ? "font-bold text-text-primary dark:text-zinc-100" : "text-text-secondary dark:text-zinc-300"}`}>
    <dt>{label}</dt>
    <dd>
      <Money amount={amount} currency={currency} />
    </dd>
  </div>
);

function SetModal({ person, month, currency, onClose, onDone }: { person: Person; month: string; currency: string; onClose: () => void; onDone: () => void }) {
  const before = person.amounts.find((a) => a.currency === currency)?.target ?? null;
  const [percent, setPercent] = useState(person.commissionPercent === null ? "" : String(person.commissionPercent));
  const [target, setTarget] = useState(before === null ? "" : String(before));
  const words = new Date(`${month}-01T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  return (
    <FormModal
      title={person.name}
      save="Save"
      done="Saved"
      onClose={onClose}
      onDone={onDone}
      submit={async () => {
        const p = percent.trim() === "" ? null : Number(percent);
        const a = target.trim() === "" ? null : Number(target);
        if (p !== null && !(p >= 0 && p <= 100)) return "The commission is a percent from 0 to 100.";
        if (a !== null && !(a >= 0)) return "Enter the target as a number, or leave it empty.";
        if (p !== person.commissionPercent) await sales.commission(person.userId, p);
        if (a !== before) await sales.target(person.userId, month, a);
      }}
    >
      <Input label="Commission in percent" type="number" min={0} max={100} step="any" value={percent} placeholder="No commission" onChange={(e) => setPercent(e.target.value)} />
      <Input label={`Target for ${words} (${currency}, without tax)`} type="number" min={0} step="any" value={target} placeholder="No target" onChange={(e) => setTarget(e.target.value)} />
      <p className={smallText}>A new percent counts for every month you open, also earlier ones.</p>
    </FormModal>
  );
}
