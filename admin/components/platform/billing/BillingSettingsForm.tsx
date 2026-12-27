"use client";

import { useEffect, useState } from "react";
import { failure, Panel } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { platformBilling, PlatformApiError, type PlatformBillingSettings, type PlatformPlan } from "@/lib/platform-api";

const DAYS = [
  { key: "trialDays", label: "Free trial, days", min: 1, max: 90 },
  { key: "trialGraceDays", label: "Days online after a trial ends", min: 1, max: 90 },
  { key: "paymentGraceDays", label: "Days online after a failed payment", min: 3, max: 90 },
  { key: "cancelAfterDays", label: "Days offline before the plan is cancelled", min: 7, max: 180 },
] as const;

export default function BillingSettingsForm({ settings, onSaved }: { settings: PlatformBillingSettings; onSaved: (s: PlatformBillingSettings) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v ?? "")])));
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    platformBilling.plans().then((d) => live && setPlans(d.plans.filter((p) => !p.legacy))).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      onSaved(
        await platformBilling.saveSettings({
          ...(form.trialPlanId ? { trialPlanId: Number(form.trialPlanId) } : {}),
          trialDays: Number(form.trialDays),
          trialGraceDays: Number(form.trialGraceDays),
          paymentGraceDays: Number(form.paymentGraceDays),
          cancelAfterDays: Number(form.cancelAfterDays),
          vatPercent: Number(form.vatPercent),
        }),
      );
      toast("Saved");
    } catch (err) {
      if (err instanceof PlatformApiError && err.fieldErrors) setErrors(err.fieldErrors);
      else toast(failure(err), "error");
      setBusy(false);
    }
  }

  const field = (key: string) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }), error: errors[key] });
  return (
    <Panel title="Rules" note="A new number counts from now on. Dates already given to a shop do not move.">
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DAYS.map((d) => <Input key={d.key} label={d.label} type="number" required min={d.min} max={d.max} {...field(d.key)} />)}
          <Select label="Plan during the trial" {...field("trialPlanId")}>
            {!form.trialPlanId && <option value="">Choose a plan</option>}
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Input label="VAT for UAE shops, %" type="number" required min={0} max={30} step="0.01" {...field("vatPercent")} />
        </div>
        <p className="text-sm text-slate-400">Only shops in the UAE are charged. Set VAT to 0 if Requital is not registered for VAT.</p>
        <Button type="submit" variant="primary" loading={busy} className="max-md:min-h-12 max-md:w-full">Save rules</Button>
      </form>
    </Panel>
  );
}
