"use client";

import RowCards from "@/components/ui/RowCards";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getScanAiUsageReport, type ScanAiUsageReport } from "@/lib/platform-api";
import LoadFailed from "@/components/ui/LoadFailed";

// Scan to Stock AI reader: scans and estimated cost this month per shop and in
// total. The cost is an estimate from the token counts Anthropic reported and
// the prices set in Settings (SCAN_AI_*_USD_PER_MTOK); the Anthropic console is
// the bill.

function usd(n: number): string {
  return n < 1 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function PlatformScanAiPage() {
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState<ScanAiUsageReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let stale = false;
    getScanAiUsageReport(month)
      .then((d) => {
        if (stale) return;
        setData(d);
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [month, nonce]);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-slate-100">AI scans</h1>
      <p className="text-sm text-slate-500">
        Scan to Stock documents read by AI, per shop, for one month (UTC). Costs are estimates from token counts;
        the Anthropic console has the real bill.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="scan-ai-month" className="text-sm text-slate-400">
          Month
        </label>
        <input
          id="scan-ai-month"
          type="month"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          className="rounded-lg border border-slate-700 bg-platform-surface px-3 py-1.5 text-sm text-slate-100 focus:border-platform-accent focus:outline-none"
        />
      </div>

      {failed ? (
        <LoadFailed
          what="AI scan usage"
          onRetry={() => {
            setFailed(false);
            setNonce((n) => n + 1);
          }}
        />
      ) : !data ? (
        <div role="status" className="text-sm text-slate-500">
          Loading...
        </div>
      ) : (
        <>
          {!data.configured && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-400">
              No Anthropic API key is set, so every scan uses the basic scanner. Add ANTHROPIC_API_KEY in{" "}
              <Link href="/platform/settings" className="underline">
                Settings
              </Link>
              .
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat label="AI scans" value={String(data.total.scans)} />
            <Stat label="Estimated cost" value={usd(data.total.estimatedCostUsd)} />
            <Stat label="Model / default limit" value={`${data.model} / ${data.defaultLimit} a month`} />
          </div>
          <RowCards className="overflow-x-auto rounded-2xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-platform-surface text-start text-xs uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="px-4 py-2 text-start">Shop</th>
                  <th className="px-4 py-2 text-end">Scans</th>
                  <th className="px-4 py-2 text-end">Read OK</th>
                  <th className="px-4 py-2 text-end">Tokens in / out</th>
                  <th className="px-4 py-2 text-end">Est. cost</th>
                  <th className="px-4 py-2 text-end">Limit</th>
                </tr>
              </thead>
              <tbody>
                {data.shops.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No AI scans in {data.month}.
                    </td>
                  </tr>
                ) : (
                  data.shops.map((s) => (
                    <tr key={s.shopId} className="border-t border-slate-800 text-slate-200">
                      <td className="px-4 py-2">
                        <Link href={`/platform/shops/${s.shopId}`} className="hover:underline">
                          {s.shopName}
                        </Link>
                        <span className="ms-2 text-xs text-slate-500">#{s.shopId}</span>
                      </td>
                      <td className="px-4 py-2 text-end">{s.scans}</td>
                      <td className="px-4 py-2 text-end">{s.succeeded}</td>
                      <td className="px-4 py-2 text-end">
                        {s.inputTokens.toLocaleString()} / {s.outputTokens.toLocaleString()}
                      </td>
                      <td className="px-4 py-2 text-end">{usd(s.estimatedCostUsd)}</td>
                      <td className="px-4 py-2 text-end">
                        {s.limit}
                        {s.limitSource === "platform" && <span className="text-xs text-slate-500"> (default)</span>}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </RowCards>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-platform-surface p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-slate-100">{value}</div>
    </div>
  );
}
