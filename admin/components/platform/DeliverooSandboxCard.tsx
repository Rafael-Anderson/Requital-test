"use client";

import { useEffect, useState } from "react";
import {
  getDeliverooSandbox,
  runDeliverooSandbox,
  type DeliverooSandboxAction,
  type DeliverooSandboxState,
} from "@/lib/platform-api";
import DeliverooWebhookCallsCard from "./DeliverooWebhookCallsCard";
import LoadFailed from "@/components/ui/LoadFailed";

const FIELD =
  "block w-full rounded-lg border border-slate-700 bg-platform-bg px-3 py-1.5 text-sm text-slate-100 focus:border-platform-accent focus:outline-none";
const BUTTON =
  "rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-100 hover:border-platform-accent disabled:opacity-50";

// Test calls for the Deliveroo Developer Portal's Picking scenarios that a
// merchant never makes. Shown only for a shop in Deliveroo sandbox mode; the
// server refuses them for any other shop.
export default function DeliverooSandboxCard({ shopId }: { shopId: number }) {
  const [state, setState] = useState<DeliverooSandboxState | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [barcode, setBarcode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string; lines: string[] } | null>(null);

  useEffect(() => {
    let stale = false;
    getDeliverooSandbox(shopId)
      .then((s) => {
        if (stale) return;
        setState(s);
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [shopId, nonce]);

  const reload = () => setNonce((n) => n + 1);
  if (state && !state.available) return null;

  const orders = state?.orders ?? [];
  // The newest order unless staff chose another.
  const order = orders.find((o) => o.id === orderId) ?? orders[0];
  const item = order?.items.find((i) => i.id === itemId) ?? order?.items[0];
  const code = barcode ?? item?.barcode ?? "";

  async function run(action: DeliverooSandboxAction, extra: { connectionId?: number } = {}) {
    setBusy(action);
    setResult(null);
    try {
      setResult(
        await runDeliverooSandbox(shopId, {
          action,
          ...extra,
          ...(action === "active_orders" ? {} : { orderId: order?.id }),
          ...(action.startsWith("item_") ? { itemId: item?.id } : {}),
          ...(action === "item_scan" ? { barcode: code.trim() } : {}),
          ...(action === "more_time" ? { minutes: 4 } : {}),
        }),
      );
      reload();
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : "The test call failed", lines: [] });
    } finally {
      setBusy(null);
    }
  }

  const button = (action: DeliverooSandboxAction, text: string, disabled = false) => (
    <button type="button" className={BUTTON} disabled={busy !== null || disabled} onClick={() => void run(action)}>
      {busy === action ? "Calling..." : text}
    </button>
  );

  return (
    <>
    <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6" data-testid="deliveroo-sandbox-card">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-400">Deliveroo sandbox tests</h2>
        {state && (
          <button type="button" className="text-xs text-slate-400 underline" onClick={reload}>
            Refresh orders
          </button>
        )}
      </div>
      {failed ? (
        <LoadFailed what="the Deliveroo sandbox orders" onRetry={reload} />
      ) : !state ? (
        <div role="status" className="text-sm text-slate-500">Loading...</div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-400">
            For the Picking scenarios in the Deliveroo Developer Portal that shops never do themselves. Everything goes to
            Deliveroo&apos;s sandbox.
          </p>
          <div className="flex flex-wrap gap-2">
            {(state.connections ?? []).map((c) => (
              <button
                key={c.id}
                type="button"
                className={BUTTON}
                disabled={busy !== null}
                onClick={() => void run("active_orders", { connectionId: c.id })}
              >
                {busy === "active_orders" ? "Calling..." : `Fetch active orders (location ${c.locationId ?? "not set"})`}
              </button>
            ))}
            {(state.connections ?? []).length === 0 && (
              <p className="text-sm text-slate-500">No Deliveroo Retail location is turned on.</p>
            )}
          </div>
          {!order ? (
            <p className="text-sm text-slate-500">No sandbox order yet. Start a scenario in the portal, then refresh.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs text-slate-500">
                  Order
                  <select
                    className={FIELD}
                    value={order.id}
                    onChange={(e) => {
                      setOrderId(Number(e.target.value));
                      setItemId(null);
                      setBarcode(null);
                    }}
                  >
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>
                        #{o.displayId ?? o.externalOrderId} {o.status ?? ""}
                        {o.justInTime ? " (JIT)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-500">
                  Item
                  <select
                    className={FIELD}
                    value={item?.id ?? ""}
                    onChange={(e) => {
                      setItemId(e.target.value);
                      setBarcode(null);
                    }}
                  >
                    {order.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.quantity} x {i.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-500">
                  Barcode for a scan
                  <input className={FIELD} dir="ltr" value={code} onChange={(e) => setBarcode(e.target.value)} />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {button("order_prep_state", "Get order preparation state")}
                {button("item_prep_state", "Get item preparation state", !item)}
                {button("item_scan", "Send item as scanned", !item || !code.trim())}
                {button("item_amend", "Amend: one fewer of this item", !item)}
                {button("more_time", "Ask for 4 more minutes")}
              </div>
            </>
          )}
          {result && (
            <div role="status" className={`text-sm ${result.ok ? "text-slate-200" : "text-red-400"}`}>
              <p>{result.message}</p>
              {result.lines.length > 0 && (
                <ul className="mt-1 list-disc ps-5 text-xs text-slate-400" dir="ltr">
                  {result.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
    <DeliverooWebhookCallsCard />
    </>
  );
}
