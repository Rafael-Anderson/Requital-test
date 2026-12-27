"use client";

import { useEffect, useState } from "react";
import PlanCard from "@/components/platform/billing/PlanCard";
import { failure, Loading, Panel } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { useToast } from "@/components/ui/Toast";
import { platformBilling, type PlatformPlans } from "@/lib/platform-api";

export default function PlatformPlansPage() {
  const toast = useToast();
  const [data, setData] = useState<PlatformPlans | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    platformBilling
      .plans()
      .then((d) => live && (setData(d), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [nonce]);

  if (!data) return failed ? <LoadFailed what="the plans" onRetry={() => { setFailed(false); setNonce((n) => n + 1); }} /> : <Loading />;

  async function run(work: Promise<PlatformPlans>, done: string) {
    setBusy(true);
    try {
      setData(await work);
      toast(done);
      return true;
    } catch (e) {
      toast(failure(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const legacy = data.plans.find((p) => p.legacy);
  return (
    <>
      <p className="text-sm text-slate-400">Prices are before VAT. A new price is for new buyers: shops that already pay keep the price they chose.</p>
      {data.plans.filter((p) => !p.legacy).map((p) => <PlanCard key={p.id} plan={p} features={data.features} busy={busy} run={run} />)}
      <Panel title="Add a plan" note="It starts hidden, with everything included.">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(platformBilling.createPlan(name), "Plan added")) setName("");
          }}
        >
          <Input label="Name" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} wrapperClassName="flex-1 sm:w-72 sm:flex-none" />
          <Button type="submit" variant="primary" disabled={busy} className="h-9 max-md:h-auto max-md:min-h-11">Add plan</Button>
        </form>
      </Panel>
      {legacy && (
        <Panel title={legacy.name} note={`${legacy.shops} ${legacy.shops === 1 ? "shop has" : "shops have"} it. Free for good, everything included, no order guide. It is never sold and cannot be changed.`}>
          {null}
        </Panel>
      )}
    </>
  );
}
