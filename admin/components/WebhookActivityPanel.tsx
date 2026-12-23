"use client";

import { useCallback, useEffect, useState } from "react";
import { getWebhookLog } from "@/lib/api";
import type { WebhookEvent } from "@/lib/types";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import EmptyState from "@/components/ui/EmptyState";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";

const SOURCE_LABELS: Record<string, string> = {
  slider: "Slider",
  stripe: "Stripe",
  paypal: "PayPal",
  tabby: "Tabby",
  tamara: "Tamara",
  telr: "Telr",
  paytabs: "PayTabs",
  nomod: "Nomod",
};

// A small local badge, not StatusBadge — that component's category map is
// keyed by real order/payment/delivery status strings (some of which,
// e.g. "delivered"/"cancelled", carry their own order-specific tooltip
// text) and reusing those exact strings here just for their color would
// surface a misleading tooltip on an unrelated webhook-log row.
const RESULT_STYLES: Record<WebhookEvent["result"], string> = {
  success: "bg-accent-tint text-accent-text dark:bg-accent/15 dark:text-accent",
  duplicate: "bg-neutral-chip-bg text-neutral-chip-text dark:bg-zinc-800 dark:text-zinc-400",
  rejected: "bg-danger-bg text-danger-text dark:bg-red-500/15 dark:text-red-400",
  failed: "bg-danger-bg text-danger-text dark:bg-red-500/15 dark:text-red-400",
  ignored: "bg-neutral-chip-bg text-neutral-chip-text dark:bg-zinc-800 dark:text-zinc-400",
  parked: "bg-warning-bg text-warning-text dark:bg-amber-500/15 dark:text-amber-400",
};

function ResultBadge({ result }: { result: WebhookEvent["result"] }) {
  return (
    <span
      className={`inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[11.5px] max-md:text-xs font-bold capitalize ${RESULT_STYLES[result] ?? RESULT_STYLES.duplicate}`}
    >
      {result}
    </span>
  );
}

// Shared by Integrations > Incoming Webhooks and Settings > Diagnostics.
// Read-only diagnostics — "did the webhook even arrive" is the #1
// troubleshooting question for "why didn't my order update." Deliberately
// shows no webhook URL or token anywhere (those are platform-level, not
// per-shop — see docs/reference/delivery.md).
export default function WebhookActivityPanel() {
  const [events, setEvents] = useState<WebhookEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Try again bumps `reloadKey`; the fetch itself runs in promise callbacks.
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = useCallback(() => {
    setError(null);
    setReloadKey((k) => k + 1);
  }, []);
  useEffect(() => {
    let live = true;
    getWebhookLog()
      .then((list) => {
        if (live) setEvents(list);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "Failed to load webhook activity");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  return (
    <>
      <p className="text-xs text-text-faint mb-4">
        The last 20 webhook deliveries received for your store. Useful for checking whether a delivery or
        payment update actually arrived.
      </p>

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <Table>
        <THead>
          <tr>
            <TH>Time</TH>
            <TH>Source</TH>
            <TH>Event</TH>
            <TH>Result</TH>
          </tr>
        </THead>
        <TBody>
          {events === null ? (
            error ? (
              <tr>
                <td colSpan={4}>
                  <LoadFailed what="webhook activity" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={4}>
                  <TableSkeleton rows={6} cols={4} />
                </td>
              </tr>
            )
          ) : events.length === 0 && !error ? (
            <tr>
              <td colSpan={4}>
                <EmptyState
                  title="No webhook activity yet"
                  description="Deliveries and payment updates will show up here as they arrive."
                />
              </td>
            </tr>
          ) : (
            events.map((event) => (
              <TR key={event.id}>
                <TD className="text-xs text-text-muted">{new Date(event.createdAt).toLocaleString()}</TD>
                <TD className="font-medium">{SOURCE_LABELS[event.source] ?? event.source}</TD>
                <TD className="text-text-muted capitalize">{event.eventType.replace(/_/g, " ")}</TD>
                <TD>
                  <ResultBadge result={event.result} />
                </TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>
    </>
  );
}
