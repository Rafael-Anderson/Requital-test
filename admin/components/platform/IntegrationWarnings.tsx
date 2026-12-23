"use client";

import { useEffect, useState } from "react";
import { getShopIntegrationReadiness, type ShopIntegrationReadiness } from "@/lib/platform-api";

const PIECE_LABEL: Record<string, string> = {
  shop_flag: "shop flag off",
  platform_switch: "turned off platform-wide",
  live_integration: "no live integration",
  environment: "no environment",
  platform_credentials: "platform keys not set",
  webhook_secret: "webhook secret not set",
  account_id: "account id not set",
};

// Platform admin > shop: one row per integration (ready, or which pieces are
// missing), and an amber warning when the shop's flag is ON but a piece only
// Requital can set is missing ("noon is turned off platform-wide").
// `refreshKey` changes whenever the shop's flags change.
export default function IntegrationWarnings({ shopId, refreshKey }: { shopId: number; refreshKey: unknown }) {
  const [rows, setRows] = useState<ShopIntegrationReadiness[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getShopIntegrationReadiness(shopId)
      .then((r) => {
        if (!live) return;
        setRows(r);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [shopId, refreshKey]);

  if (failed) return <p className="mb-3 text-xs text-slate-500">Could not load integration readiness.</p>;
  if (!rows) return null;
  const warnings = rows.filter((r) => r.platformWarning);
  return (
    <div className="mb-4 space-y-2" data-testid="integration-readiness">
      {warnings.map((r) => (
        <p
          key={r.key}
          role="alert"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300 [overflow-wrap:anywhere]"
        >
          {r.platformWarning}
        </p>
      ))}
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3 text-xs">
        {rows.map((r) => (
          <li key={r.key} className="text-slate-400">
            <span className="text-slate-200">{r.name}</span>:{" "}
            {r.ready ? (
              <span className="text-emerald-400">ready</span>
            ) : (
              r.missing.map((m) => PIECE_LABEL[m] ?? m).join(", ")
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
