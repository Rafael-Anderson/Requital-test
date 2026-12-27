"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Money from "@/components/Money";
import { day, Loading, STATE, STATES, StateTag } from "@/components/platform/billing/parts";
import Button from "@/components/ui/Button";
import LoadFailed from "@/components/ui/LoadFailed";
import RowCards from "@/components/ui/RowCards";
import { platformBilling, type BillingState, type PlatformBillingShop } from "@/lib/platform-api";

const CONTROL = "rounded-lg border border-slate-700 bg-platform-surface px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-platform-accent focus:outline-none";

function next(s: PlatformBillingShop): string {
  switch (s.state) {
    case "trial":
      return s.cancelAtPeriodEnd ? `Leaves ${day(s.trialEndsAt)}` : `Trial ends ${day(s.trialEndsAt)}`;
    case "paying":
      return `${s.cancelAtPeriodEnd ? "Leaves" : "Pays"} ${day(s.currentPeriodEnd)}`;
    case "late":
      return `Offline ${day(s.graceEndsAt)}`;
    case "cancelled":
      return `Since ${day(s.cancelledAt)}`;
    case "free":
      return s.trialEndsAt ? `Ends ${day(s.trialEndsAt)}` : "No end date";
    default:
      return "";
  }
}

function Shops() {
  const wanted = useSearchParams().get("state") as BillingState | null;
  const [state, setState] = useState<BillingState | "">(wanted && STATES.includes(wanted) ? wanted : "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ data: PlatformBillingShop[]; total: number; pageSize: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    const t = setTimeout(
      () =>
        platformBilling
          .shops({ state: state || undefined, search: search.trim() || undefined, page })
          .then((d) => live && (setData(d), setFailed(false)))
          .catch(() => live && setFailed(true)),
      search ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [state, search, page, nonce]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search shops" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search name or subdomain" className={`${CONTROL} min-w-0 flex-1 sm:w-72 sm:flex-none`} />
        <select aria-label="Status" value={state} onChange={(e) => { setState(e.target.value as BillingState | ""); setPage(1); }} className={CONTROL}>
          <option value="">All shops</option>
          {STATES.map((s) => <option key={s} value={s}>{STATE[s].label}</option>)}
        </select>
      </div>
      {failed ? (
        <LoadFailed what="the shops" onRetry={() => { setFailed(false); setNonce((n) => n + 1); }} />
      ) : !data ? (
        <Loading />
      ) : data.data.length === 0 ? (
        <p className="rounded-2xl border border-slate-800 bg-platform-surface p-8 text-center text-sm text-slate-400">No shops here.</p>
      ) : (
        <RowCards className="overflow-x-auto rounded-2xl border border-slate-800 bg-platform-surface">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-800 text-start text-xs font-bold text-slate-400">
              <tr>
                <th className="p-3 text-start">Shop</th>
                <th className="p-3 text-start">Status</th>
                <th className="p-3 text-start">Plan</th>
                <th className="p-3 text-start">Price before VAT</th>
                <th className="p-3 text-start">Next</th>
                <th className="p-3 text-start">Note</th>
              </tr>
            </thead>
            <tbody>
              {data.data.map((s) => (
                <tr key={s.id} className="border-t border-slate-800">
                  <td className="p-3">
                    <Link href={`/platform/shops/${s.id}`} className="font-semibold text-slate-100 hover:text-platform-accent">{s.name}</Link>
                    <div className="text-xs text-slate-400">{s.subdomain}</div>
                  </td>
                  <td className="p-3"><StateTag state={s.state} /></td>
                  <td className="p-3 text-slate-300">{s.plan ?? "None"}</td>
                  <td className="p-3 tabular-nums text-slate-300">
                    {s.amount === null ? "Nothing" : <><Money amount={s.amount} currency={s.currency} /> a {s.interval}{s.stripeMode === "test" && " (test)"}</>}
                  </td>
                  <td className="p-3 text-slate-300">{next(s) || "Nothing"}</td>
                  <td className="p-3 text-slate-400">{s.note || "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </RowCards>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between gap-3 text-sm text-slate-400">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)} className="max-md:min-h-11">Previous</Button>
          Page {page} of {pages}
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)} className="max-md:min-h-11">Next</Button>
        </div>
      )}
    </>
  );
}

export default function PlatformBillingShopsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Shops />
    </Suspense>
  );
}
