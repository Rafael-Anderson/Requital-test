"use client";

import { useState } from "react";
import { Check, Minus } from "lucide-react";
import Money from "@/components/Money";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import { featureName, longDate, type BillingOverview, type BillingPlan, type Interval, type PlanPrice } from "@/lib/billing";

export default function PlanPicker({
  data,
  running,
  onPick,
}: {
  data: BillingOverview;
  running: boolean;
  onPick: (plan: BillingPlan, price: PlanPrice) => void;
}) {
  const intervals = (["month", "year"] as const).filter((i) => data.plans.some((p) => p.prices.some((x) => x.interval === i)));
  const [interval, setInterval] = useState<Interval>(data.interval ?? intervals[0]);
  // A free shop is not being sold anything: the plans wait behind a button.
  const [open, setOpen] = useState(data.kind !== "legacy");
  if (!open)
    return (
      <Card>
        <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">Paid plans</h2>
        <p className="mt-1 text-sm text-text-secondary dark:text-zinc-400">You do not need one. If you move to a paid plan you give up your free plan for good.</p>
        <Button onClick={() => setOpen(true)} className="mt-3 max-md:w-full">Show paid plans</Button>
      </Card>
    );
  return (
    <section aria-label="Plans">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-text-primary dark:text-zinc-50">{running ? "Change plan" : "Choose a plan"}</h2>
        {intervals.length > 1 && (
          <SegmentedToggle
            value={interval}
            options={[{ value: "month", label: "Pay monthly" }, { value: "year", label: "Pay yearly" }]}
            onChange={setInterval}
          />
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.plans.map((plan) => {
          const price = plan.prices.find((p) => p.interval === interval);
          const coming = !!data.pending && data.pending.plan === plan.name && data.pending.price?.total === price?.total;
          const mine = running && price?.id === data.planPriceId;
          return (
            <Card key={plan.id} className={`flex flex-col ${mine ? "border-accent! ring-1 ring-accent" : ""}`} data-testid={`plan-${plan.id}`}>
              <h3 className="text-base font-bold text-text-primary dark:text-zinc-50">{plan.name}</h3>
              {plan.description && <p className="mt-1 text-sm text-text-secondary dark:text-zinc-400">{plan.description}</p>}
              {price ? (
                <>
                  <p className="mt-3 text-[26px] font-extrabold leading-tight tracking-tight tabular-nums text-text-primary dark:text-zinc-50">
                    <Money amount={price.subtotal} currency={price.currency} />
                    <span className="text-sm font-medium tracking-normal text-text-secondary dark:text-zinc-400"> a {interval}</span>
                  </p>
                  <p className="text-sm text-text-secondary dark:text-zinc-400">
                    {price.tax > 0 ? <>You pay <Money amount={price.total} currency={price.currency} /> with {price.taxPercent}% VAT</> : "No VAT is added"}
                  </p>
                </>
              ) : (
                <p className="mt-3 text-sm text-text-secondary dark:text-zinc-400">Not sold {interval === "year" ? "yearly" : "monthly"}.</p>
              )}
              <ul className="mt-4 mb-5 space-y-2 text-sm">
                <li className="flex gap-2 text-text-primary dark:text-zinc-100">
                  <Check className="mt-0.5 size-4 shrink-0 text-accent-text dark:text-accent" aria-hidden="true" />
                  {plan.orderGuide ? `Meant for about ${plan.orderGuide.toLocaleString("en")} orders a month, never blocked` : "Any number of orders"}
                </li>
                {plan.features.map((f) => (
                  <li key={f.key} className={`flex gap-2 ${f.included ? "text-text-primary dark:text-zinc-100" : "text-text-muted dark:text-zinc-400"}`}>
                    {f.included ? (
                      <Check className="mt-0.5 size-4 shrink-0 text-accent-text dark:text-accent" aria-hidden="true" />
                    ) : (
                      <Minus className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{!f.included && <span className="sr-only">Not included: </span>}{featureName(f.key)}</span>
                  </li>
                ))}
              </ul>
              {mine ? (
                <p className="mt-auto flex min-h-11 items-center justify-center text-sm font-bold text-accent-text dark:text-accent">Your plan</p>
              ) : coming ? (
                <p className="mt-auto flex min-h-11 items-center justify-center text-sm font-bold text-text-secondary dark:text-zinc-300">Starts on {longDate(data.pending!.date)}</p>
              ) : (
                price && (
                  <Button variant="primary" onClick={() => onPick(plan, price)} className="mt-auto py-2.5 max-md:min-h-12 max-md:text-base">
                    {running && plan.id === data.plan?.id ? `Pay ${interval === "year" ? "yearly" : "monthly"} instead` : `Choose ${plan.name}`}
                  </Button>
                )
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
