"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Money from "@/components/Money";
import BillingSettingsForm from "@/components/platform/billing/BillingSettingsForm";
import { failure, Loading, Panel, STATE, STATES } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import Toggle from "@/components/ui/Toggle";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { platformBilling, type PlatformBillingOverview } from "@/lib/platform-api";

export default function PlatformBillingPage() {
  const toast = useToast();
  const [data, setData] = useState<PlatformBillingOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    platformBilling
      .overview()
      .then((d) => live && (setData(d), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [nonce]);

  if (!data) return failed ? <LoadFailed what="billing" onRetry={() => { setFailed(false); setNonce((n) => n + 1); }} /> : <Loading />;

  async function turn(on: boolean) {
    const ok = await confirmDialog({
      title: on ? "Turn billing on?" : "Turn billing off?",
      message: on
        ? data!.mode === "live"
          ? "Real cards will be charged. Shops that exist today stay free. New shops start with a free trial."
          : "You are using test keys, so no real money moves. Only shops you marked for testing see it."
        : "Nothing calls Stripe from Requital and owners see no billing. Shops that are offline for a late payment come back online. Stripe itself keeps charging shops that already pay.",
      confirmLabel: on ? "Turn on" : "Turn off",
    });
    if (!ok) return;
    setBusy("switch");
    try {
      setData(await platformBilling.setSwitch(on));
      toast(`Billing is ${on ? "on" : "off"}`);
    } catch (e) {
      toast(failure(e), "error");
    }
    setBusy(null);
  }

  async function check() {
    setBusy("check");
    try {
      const r = await platformBilling.check();
      toast(r.error ? "The check could not finish" : r.differences.length ? `${r.differences.length} differences found` : "Everything matches Stripe", r.error ? "error" : undefined);
      setNonce((n) => n + 1);
    } catch (e) {
      toast(failure(e), "error");
    }
    setBusy(null);
  }

  return (
    <>
      <Panel
        title="Charge shops for Requital"
        note={
          data.mode === null
            ? "No Stripe key yet."
            : data.mode === "test"
              ? "Test keys are in use. No real money moves, and only shops with the feature billing_test see plans."
              : "Live keys are in use. Real cards are charged."
        }
        action={<Toggle label="Billing" checked={data.enabled} disabled={busy !== null || (!data.enabled && data.missing.length > 0)} onChange={(on) => void turn(on)} />}
      >
        <p className="text-sm text-slate-300">
          {data.enabled ? "Billing is on." : "Billing is off. No owner sees anything and nothing calls Stripe."}
        </p>
        {data.missing.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/15 px-4 py-3 text-sm text-amber-300">
            <p className="font-semibold">{data.enabled ? "Something is missing" : "Before you can turn it on"}</p>
            <ul className="mt-1 list-disc space-y-1 ps-5 [overflow-wrap:anywhere]">
              {data.missing.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </div>
        )}
      </Panel>

      <Panel title="Monthly income" note="Before VAT, one line per currency. A yearly plan counts as a twelfth each month.">
        {data.monthlyIncome.length === 0 ? (
          <p className="text-sm text-slate-400">No shop is paying yet.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.monthlyIncome.map((m) => (
              <li key={m.currency} className="rounded-xl border border-slate-800 p-4">
                <div className="text-2xl font-extrabold tabular-nums text-slate-100"><Money amount={m.amount} currency={m.currency} /></div>
                <div className="mt-1 text-sm text-slate-400">
                  {m.currency}, {m.shops} {m.shops === 1 ? "shop" : "shops"}
                  {m.late > 0 && <span className="block text-amber-400"><Money amount={m.late} currency={m.currency} /> more is late</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Shops">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
          {STATES.map((s) => (
            <li key={s}>
              <Link href={`/platform/billing/shops?state=${s}`} className="block rounded-xl border border-slate-800 p-3 hover:bg-slate-800/50">
                <span className="block text-xl font-bold tabular-nums text-slate-100">{data.counts[s]}</span>
                <span className="text-sm text-slate-400">{STATE[s].label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>

      <BillingSettingsForm key={JSON.stringify(data.settings)} settings={data.settings} onSaved={(settings) => setData({ ...data, settings })} />

      <Panel
        title="Daily check against Stripe"
        note="Every night our records are compared with Stripe. Our record is corrected. Money is never moved."
        action={data.enabled && <Button onClick={check} loading={busy === "check"} className="max-md:min-h-11">Check now</Button>}
      >
        {data.checks.length === 0 ? (
          <p className="text-sm text-slate-400">No check has run yet.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {data.checks.map((c) => (
              <li key={c.id} className="py-3 text-sm">
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                  <span className={c.error ? "text-red-400" : c.differences?.length ? "text-amber-400" : "text-slate-200"}>
                    {c.error
                      ? "Could not finish"
                      : !c.finishedAt
                        ? "Running"
                        : c.differences?.length
                          ? `${c.differences.length} ${c.differences.length === 1 ? "difference" : "differences"}`
                          : "Everything matches"}
                    , {c.checked} {c.checked === 1 ? "shop" : "shops"} checked
                  </span>
                  <span className="text-slate-400">{new Date(c.startedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
                </div>
                {c.error && <p className="mt-1 text-slate-400 [overflow-wrap:anywhere]">{c.error}</p>}
                {!!c.differences?.length && (
                  <ul className="mt-2 space-y-1 text-slate-300 [overflow-wrap:anywhere]">
                    {c.differences.map((d, i) => (
                      <li key={i}>
                        {d.shopId && <Link href={`/platform/shops/${d.shopId}`} className="font-semibold text-platform-accent">Shop {d.shopId}: </Link>}
                        {d.what} {d.fixed ? "Fixed." : "Needs a person."}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
