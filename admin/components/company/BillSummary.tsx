"use client";

import type { Priced, QuoteContent } from "@/lib/company-sales";
import { depositOf } from "@/lib/company-sales";
import Money from "@/components/Money";
import { Totals } from "@/components/company/parts";

// The figures the server worked out, and (for those who may see it) what is left for the shop.
export default function BillSummary({ priced, content, title = "Total" }: { priced: Priced | null; content: QuoteContent; title?: string }) {
  const bill = priced?.bill;
  if (!bill) return <p className="text-sm text-text-muted dark:text-zinc-400">{priced?.billError ?? "Add an item to see the total."}</p>;
  const { currency } = bill;
  const off = Number(bill.discount.amount);
  const deposit = bill.total === null ? null : depositOf(content.deposit, Number(bill.total), currency);
  const margin = priced.margin;
  return (
    <div className="space-y-4">
      <Totals
        rows={[
          { label: "Items", amount: bill.subtotal, currency },
          ...(off > 0 ? [{ label: "Discount", amount: -off, currency }] : []),
          ...(content.orderType === "delivery" ? [{ label: "Delivery", amount: bill.deliveryFee, currency, none: "Needs the region" }] : []),
          { label: bill.taxInclusive && Number(bill.taxAmount) > 0 ? "Tax, inside the prices" : "Tax", amount: bill.taxAmount, currency },
          { label: title, amount: bill.total, currency, strong: true },
          ...(deposit !== null ? [{ label: "Deposit", amount: deposit, currency }] : []),
        ]}
      />
      {(priced.billError ?? bill.deliveryError) && <p className="text-sm font-medium text-warning-text dark:text-amber-300">{priced.billError ?? bill.deliveryError}</p>}
      {bill.stockWarnings.length > 0 && (
        <p className="text-sm text-warning-text dark:text-amber-300">{bill.stockWarnings.map((w) => `${w.name}: ${w.available} in stock, ${w.requested} needed`).join(". ")}.</p>
      )}
      {margin && (
        <div className="border-t border-border-light pt-3 text-sm dark:border-white/10">
          <div className="flex justify-between gap-4 font-semibold text-text-primary dark:text-zinc-100">
            <span>{margin.unknown.length && margin.cost ? "Left after the known costs" : "Left after cost"}</span>
            <span className="tabular-nums">
              {margin.unknown.length && !margin.cost ? (
                "Not known"
              ) : (
                <>
                  <Money amount={margin.margin} currency={currency} />
                  {margin.percent !== null && ` (${Math.round(margin.percent)}%)`}
                </>
              )}
            </span>
          </div>
          <p className="mt-0.5 text-text-muted dark:text-zinc-400">
            Only staff see this.{margin.unknown.length > 0 && ` Cost not known, so not counted: ${margin.unknown.slice(0, 4).join(", ")}${margin.unknown.length > 4 ? ` and ${margin.unknown.length - 4} more` : ""}.`}
          </p>
        </div>
      )}
    </div>
  );
}
