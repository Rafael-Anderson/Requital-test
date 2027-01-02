"use client";

import { useState } from "react";
import { PAID_LABELS, TAX_LABELS, type CostInput, type PaidWith, type TaxKind } from "@/lib/books";
import { currencyDecimalsOf, EXPENSE_LABELS, newKey, standardRate } from "@/lib/buying";
import { useBooks } from "@/lib/useBooks";
import { useBasics } from "@/lib/useBuying";
import { SUPPLIER_CURRENCIES } from "@/lib/types";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Money from "@/components/Money";
import { amountOf, BranchSelect, idOf, LabelSelect } from "@/components/money/parts";

export const CATEGORY_LABELS: Record<string, string> = { ...EXPENSE_LABELS, bank_fees: "Bank fees" };

export interface CostDraft {
  category: string;
  description: string;
  total: string;
  taxKind: TaxKind | "";
  taxAmount: string;
  currency: string;
  paidWith: PaidWith;
  outletId: string;
  labelId: string;
}
type From = { category: string; description: string; total: string; taxKind: TaxKind; taxAmount: string; currency: string; paidWith: PaidWith; outletId: number | null; labelId: number | null };

// The part every cost has: what for, how much, its VAT, who paid, where it belongs.
export function useCost(from?: From, start: Partial<CostDraft> = {}) {
  const { state } = useBooks();
  const [clientKey] = useState(newKey);
  const [v, set] = useState<CostDraft>({
    category: from?.category ?? "",
    description: from?.description ?? "",
    total: from ? String(Number(from.total)) : "",
    taxKind: from?.taxKind ?? "",
    taxAmount: "",
    currency: from?.currency ?? state.currency,
    paidWith: from?.paidWith ?? "bank",
    outletId: from?.outletId ? String(from.outletId) : "",
    labelId: from?.labelId ? String(from.labelId) : "",
    ...start,
  });
  const shop = useBasics();
  const rate = standardRate(shop?.countryCode);
  const change = (p: Partial<CostDraft>) => set((x) => ({ ...x, ...p }));
  const taxed = v.taxKind === "standard" || v.taxKind === "reverse";
  function read(named = false): CostInput | string {
    if (!named && !v.category) return "Choose what it was for.";
    const total = amountOf(v.total);
    if (!(total > 0)) return "Enter what was paid.";
    if (!v.taxKind) return "Look at the receipt and choose how VAT is on it.";
    const printed = v.taxAmount.trim() ? Number(v.taxAmount) : null;
    if (printed !== null && !(printed >= 0)) return "The VAT has to be a number of 0 or more.";
    return {
      clientKey,
      category: v.category,
      description: v.description.trim() || (CATEGORY_LABELS[v.category] ?? ""),
      total,
      taxKind: v.taxKind,
      ...(taxed ? { taxRate: rate ?? 5 } : {}),
      ...(taxed && printed !== null ? { taxAmount: printed } : {}),
      currency: v.currency,
      paidWith: v.paidWith,
      outletId: idOf(v.outletId),
      labelId: idOf(v.labelId),
    };
  }
  return { v, change, read, rate: rate ?? 5, taxed };
}

export default function CostFields({ cost, paid, asset = false, labels = true }: { cost: ReturnType<typeof useCost>; paid: PaidWith[]; asset?: boolean; labels?: boolean }) {
  const { v, change, rate, taxed } = cost;
  const total = amountOf(v.total);
  const inIt = total > 0 && taxed ? (v.taxKind === "reverse" ? (total * rate) / 100 : (total * rate) / (100 + rate)).toFixed(currencyDecimalsOf(v.currency)) : null;
  const currencies = [...new Set([v.currency, ...SUPPLIER_CURRENCIES])];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {!asset && (
        <>
          <Select label="What for" value={v.category} onChange={(e) => change({ category: e.target.value })}>
            <option value="">Choose</option>
            {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
          <Input label="In your words (optional)" value={v.description} maxLength={200} placeholder={v.category ? CATEGORY_LABELS[v.category] : "January rent"} onChange={(e) => change({ description: e.target.value })} />
        </>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
        <Input label="Paid, with VAT" type="number" min={0} step="any" value={v.total} onChange={(e) => change({ total: e.target.value })} />
        <Select label="Currency" value={v.currency} onChange={(e) => change({ currency: e.target.value })}>
          {currencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>
      <Select label="VAT on the receipt" value={v.taxKind} onChange={(e) => change({ taxKind: e.target.value as TaxKind })}>
        <option value="">Look at the receipt</option>
        {Object.entries(TAX_LABELS).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </Select>
      {taxed && (
        <div>
          <Input label="VAT amount (optional)" type="number" min={0} step="any" value={v.taxAmount} placeholder={inIt ?? ""} onChange={(e) => change({ taxAmount: e.target.value })} />
          <p className="mt-1 text-xs text-text-muted dark:text-zinc-400">
            {inIt && !v.taxAmount ? (
              <>
                Empty: <Money amount={inIt} currency={v.currency} />, worked out with {rate}%.
              </>
            ) : (
              "Type it when the receipt says something else."
            )}
          </p>
        </div>
      )}
      <Select label="Paid with" value={v.paidWith} onChange={(e) => change({ paidWith: e.target.value as PaidWith })}>
        {paid.map((p) => (
          <option key={p} value={p}>
            {PAID_LABELS[p]}
          </option>
        ))}
      </Select>
      <BranchSelect value={v.outletId} onChange={(outletId) => change({ outletId })} />
      {labels && <LabelSelect value={v.labelId} onChange={(labelId) => change({ labelId })} />}
    </div>
  );
}
