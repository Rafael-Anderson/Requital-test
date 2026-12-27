"use client";

import { useState } from "react";
import { X } from "lucide-react";
import Money from "@/components/Money";
import { Panel } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Toggle from "@/components/ui/Toggle";
import { featureName, type Interval } from "@/lib/billing";
import { confirmDialog } from "@/lib/dialogs";
import { formatMoney } from "@/lib/money";
import { platformBilling, type PlatformPlan, type PlatformPlans } from "@/lib/platform-api";

const CURRENCIES = ["AED", "SAR", "KWD", "QAR", "BHD", "OMR", "USD"];

export default function PlanCard({
  plan,
  features,
  busy,
  run,
}: {
  plan: PlatformPlan;
  features: PlatformPlans["features"];
  busy: boolean;
  run: (work: Promise<PlatformPlans>, done: string) => Promise<boolean>;
}) {
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description ?? "");
  const [guide, setGuide] = useState(String(plan.orderGuide ?? ""));
  const [price, setPrice] = useState({ currency: "AED", interval: "month" as Interval, amount: "" });
  const active = plan.prices.filter((p) => p.active);
  const old = plan.prices.filter((p) => !p.active);
  const dirty = name !== plan.name || description !== (plan.description ?? "") || guide !== String(plan.orderGuide ?? "");

  async function addPrice(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(price.amount);
    const before = active.find((p) => p.currency === price.currency && p.interval === price.interval);
    const ok = await confirmDialog({
      title: before ? `Change the price of ${plan.name}?` : `Sell ${plan.name} at this price?`,
      message: `${formatMoney(amount, price.currency)} a ${price.interval}, before VAT.${before ? ` It was ${formatMoney(before.amount, before.currency)}. Shops that already pay keep the old price.` : ""}`,
      confirmLabel: before ? "Change price" : "Set price",
    });
    if (ok && (await run(platformBilling.setPrice(plan.id, { currency: price.currency, interval: price.interval, amount }), "Price saved")))
      setPrice({ ...price, amount: "" });
  }

  return (
    <Panel
      title={plan.name}
      note={`${plan.shops} ${plan.shops === 1 ? "shop" : "shops"} on this plan.${plan.onSale ? "" : " Hidden: owners cannot choose it."}`}
      action={
        <label className="flex items-center gap-2 text-sm text-slate-300">
          On sale
          <Toggle label={`${plan.name} on sale`} checked={plan.onSale} disabled={busy} onChange={(onSale) => void run(platformBilling.updatePlan(plan.id, { onSale }), onSale ? "On sale" : "Hidden")} />
        </label>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(platformBilling.updatePlan(plan.id, { name, description, orderGuide: guide ? Number(guide) : null }), "Saved");
            }}
          >
            <Input label="Name" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Short description for owners" maxLength={255} value={description} onChange={(e) => setDescription(e.target.value)} />
            <Input label="Orders a month it is meant for (empty: no guide)" type="number" min={1} max={10000000} value={guide} onChange={(e) => setGuide(e.target.value)} />
            <Button type="submit" variant="primary" disabled={busy || !dirty} className="max-md:min-h-12 max-md:w-full">Save plan</Button>
          </form>
          <div>
            <h3 className="mb-2 text-sm font-bold text-slate-200">Prices before VAT</h3>
            {active.length === 0 && <p className="text-sm text-slate-400">No price yet, so nobody can buy it.</p>}
            <ul className="divide-y divide-slate-800">
              {active.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="tabular-nums text-slate-100">
                    <Money amount={p.amount} currency={p.currency} /> a {p.interval}
                    {p.shops > 0 && <span className="text-slate-400">, {p.shops} {p.shops === 1 ? "shop" : "shops"}</span>}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Stop selling ${plan.name} at ${formatMoney(p.amount, p.currency)} a ${p.interval}`}
                    onClick={async () => {
                      const ok = await confirmDialog({ title: "Stop selling at this price?", message: "Shops that already pay it keep it.", confirmLabel: "Stop selling" });
                      if (ok) void run(platformBilling.removePrice(plan.id, p.id), "Price removed");
                    }}
                    className="inline-flex size-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 max-md:size-11"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
              {old.map((p) => (
                <li key={p.id} className="py-2 text-sm tabular-nums text-slate-400">
                  <Money amount={p.amount} currency={p.currency} /> a {p.interval}, no longer sold, {p.shops} {p.shops === 1 ? "shop" : "shops"}
                </li>
              ))}
            </ul>
            <form onSubmit={addPrice} className="mt-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <Select label="Currency" value={price.currency} onChange={(e) => setPrice({ ...price, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </Select>
              <Select label="Paid" value={price.interval} onChange={(e) => setPrice({ ...price, interval: e.target.value as Interval })}>
                <option value="month">Monthly</option>
                <option value="year">Yearly</option>
              </Select>
              <Input label="Amount" type="number" required min={0.001} step="0.001" value={price.amount} onChange={(e) => setPrice({ ...price, amount: e.target.value })} />
              <Button type="submit" disabled={busy || !price.amount} className="h-9 max-md:h-auto max-md:min-h-11">Set price</Button>
            </form>
          </div>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-bold text-slate-200">What it includes</legend>
          <ul className="space-y-1">
            {features.map((f) => (
              <li key={f.key} className="text-slate-200">
                <Checkbox
                  label={featureName(f.key)}
                  checked={plan.included.includes(f.key)}
                  disabled={busy || f.locked}
                  onChange={(e) => void run(platformBilling.setFeature(plan.id, f.key, e.target.checked), "Saved")}
                />
                <p className="ms-7 text-xs text-slate-400 max-md:text-sm">
                  {f.description}.
                  {f.locked && " Always included."}
                  {f.perShop && " You also switch it on for each shop."}
                </p>
              </li>
            ))}
          </ul>
        </fieldset>
      </div>
    </Panel>
  );
}
