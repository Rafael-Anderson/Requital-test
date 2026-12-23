"use client";

import RowCards from "@/components/ui/RowCards";
import { useEffect, useState } from "react";
import { getDeliverooWebhookCalls, type DeliverooWebhookCall } from "@/lib/platform-api";
import LoadFailed from "@/components/ui/LoadFailed";

const REASONS: Record<string, string> = {
  missing_signature: "No signature header",
  missing_sequence: "No sequence guid header",
  bad_signature_format: "Signature or sequence guid header is not in the right format",
  signature_mismatch: "Signature does not match any secret saved here",
  no_secret: "No webhook secret is saved for this environment",
  empty_body: "Empty body, or not sent as JSON",
  bad_json: "Body is not valid JSON",
  too_big: "Body too big",
  rate_limited: "Too many calls in a minute",
  unknown_environment: "Address is neither sandbox nor production",
  no_location: "No location id in the order",
  unknown_location: "Location is not turned on in Requital",
  wrong_environment: "Location belongs to the other environment",
  too_old: "Order event is too old",
  server_error: "Error in Requital",
};
const SECRETS: Record<string, string> = {
  sandbox: '"sandbox" secret',
  test: '"test" secret',
  production: '"production" secret',
  location: "the location's own secret",
};

function detail(c: DeliverooWebhookCall): string {
  if (c.accepted) return c.secretLabel ? `Matched ${SECRETS[c.secretLabel] ?? c.secretLabel}` : "";
  return REASONS[c.reason ?? ""] ?? "Another reason";
}

// The latest calls to the Deliveroo webhook addresses, for every shop: a refused
// call does not say which shop it was for. Never shows a body or a signature,
// because none is stored.
export default function DeliverooWebhookCallsCard() {
  const [calls, setCalls] = useState<DeliverooWebhookCall[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let stale = false;
    getDeliverooWebhookCalls()
      .then((c) => {
        if (stale) return;
        setCalls(c);
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [nonce]);

  const reload = () => {
    setLoading(true);
    setNonce((n) => n + 1);
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-platform-surface p-6" data-testid="deliveroo-webhook-calls">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-400">Deliveroo webhook calls</h2>
        <button
          type="button"
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-100 hover:border-platform-accent disabled:opacity-50"
          disabled={loading}
          onClick={reload}
        >
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>
      <p className="mb-4 text-sm text-slate-400">
        The latest 50 calls to Requital&apos;s Deliveroo addresses, accepted and refused, for all shops. A call that
        came after this record began and is not here did not reach Requital. Deliveroo gets the same plain 401 for every refusal.
      </p>
      {failed ? (
        <LoadFailed what="the Deliveroo webhook calls" onRetry={reload} />
      ) : !calls ? (
        <div role="status" className="text-sm text-slate-500">Loading...</div>
      ) : calls.length === 0 ? (
        <p className="text-sm text-slate-500">No calls recorded yet.</p>
      ) : (
        <RowCards className="max-h-[32rem] overflow-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-800 text-[11.5px] max-md:text-xs font-bold uppercase tracking-wide text-slate-500">
              <tr>
                {["Time", "Address", "Answer", "Detail", "Payload type", "Size"].map((t) => (
                  <th key={t} className="p-2 text-start">{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id} className="border-b border-slate-800/60 align-top">
                  <td className="whitespace-nowrap p-2 text-slate-400">{new Date(c.receivedAt).toLocaleString()}</td>
                  <td className="p-2 text-slate-200" dir="ltr">
                    {c.address === "webhook" ? "webhook (old address)" : `${c.environment}/${c.address}`}
                  </td>
                  <td className={`whitespace-nowrap p-2 font-semibold ${c.accepted ? "text-green-400" : "text-red-400"}`}>
                    {c.accepted ? "Accepted" : c.statusCode >= 500 ? "Failed" : "Refused"} {c.statusCode}
                  </td>
                  <td className="p-2 text-slate-300">
                    {detail(c)}
                    {c.repeats > 0 && <span className="block text-xs text-slate-500">and {c.repeats} more like this</span>}
                  </td>
                  <td className="p-2 text-slate-400" dir="ltr">{c.payloadType ?? "none"}</td>
                  <td className="whitespace-nowrap p-2 text-slate-400">
                    {c.bodyBytes === null ? "unknown" : `${c.bodyBytes} bytes`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </RowCards>
      )}
    </div>
  );
}
