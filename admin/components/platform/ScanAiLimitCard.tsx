"use client";

import { useEffect, useState } from "react";
import { getShopScanAiLimit, setShopScanAiLimit, type ShopScanAiLimit } from "@/lib/platform-api";
import LoadFailed from "@/components/ui/LoadFailed";

// Scan to Stock AI reader: this shop's monthly AI scan limit. Empty = the
// platform default (SCAN_AI_MONTHLY_LIMIT_DEFAULT). Every change is audit-logged.
export default function ScanAiLimitCard({ shopId }: { shopId: number }) {
  const [data, setData] = useState<ShopScanAiLimit | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    getShopScanAiLimit(shopId)
      .then((d) => {
        if (stale) return;
        setData(d);
        setInput(d.limitSource === "shop" ? String(d.limit) : "");
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [shopId, nonce]);

  async function save(limit: number | null) {
    setSaving(true);
    setError(null);
    try {
      const d = await setShopScanAiLimit(shopId, limit);
      setData(d);
      setInput(d.limitSource === "shop" ? String(d.limit) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the limit");
    } finally {
      setSaving(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (trimmed === "") return void save(null);
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      setError("Enter a whole number from 0 to 100000, or leave it empty for the default.");
      return;
    }
    void save(n);
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6" data-testid="scan-ai-limit-card">
      <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-slate-400">AI document reading</h2>
      {failed ? (
        <LoadFailed
          what="the AI scan limit"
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
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-slate-300">
            {data.usedThisMonth} of {data.limit} AI scans used in {data.month}
            {data.limitSource === "platform" ? " (platform default)" : ""}.
          </p>
          <label className="block text-xs text-slate-500" htmlFor="scan-ai-limit">
            Monthly limit for this shop (empty = platform default, {data.defaultLimit})
          </label>
          <div className="flex items-center gap-2">
            <input
              id="scan-ai-limit"
              inputMode="numeric"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={String(data.defaultLimit)}
              className="w-32 rounded-lg border border-slate-700 bg-platform-bg px-3 py-1.5 text-sm text-slate-100 focus:border-platform-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-platform-accent px-3 py-1.5 text-sm font-semibold text-platform-bg hover:bg-platform-accent-hover disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
          {error && (
            <p className="text-xs text-red-400" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
