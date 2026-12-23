"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { getShopifyOrderInfo, retryShopifyWriteback } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import type { ShopifyOrderInfo, ShopifyWritebackState } from "@/lib/types";
import Button from "@/components/ui/Button";
import { CHIP } from "@/components/channels/ChannelBadges";
import { useToast } from "@/components/ui/Toast";
import TruncatedRef from "@/components/ui/TruncatedRef";

// Shopify's own words for a payment, as a merchant reads them.
const FINANCIAL: Record<string, string> = {
  pending: "Pending",
  authorized: "Authorized",
  partially_paid: "Partially paid",
  paid: "Paid",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
  voided: "Voided",
  expired: "Expired",
};

export function financialLabel(s: string | null): string {
  if (!s) return "Unknown";
  return FINANCIAL[s] ?? s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function syncLine(w: ShopifyWritebackState): { text: string; tone: keyof typeof CHIP } {
  const what = w.kind === "fulfill" ? "Fulfilment" : "Cancellation";
  if (w.status === "synced") return { text: `${what} sent to Shopify`, tone: "accent" };
  if (w.status === "failed") return { text: "Not synced to Shopify", tone: "danger" };
  return { text: `${what} being sent to Shopify`, tone: "neutral" };
}

// The Shopify section of an order: its Shopify number (linking to the
// merchant's Shopify admin), Shopify's payment status, the note attributes, and
// whether Requital's write-back reached Shopify (with Retry when it did not).
export default function ShopifyOrderPanel({ orderId, canRetry }: { orderId: number; canRetry: boolean }) {
  const toast = useToast();
  const [info, setInfo] = useState<ShopifyOrderInfo | null>(null);
  const [key, setKey] = useState(0);
  const [retrying, setRetrying] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getShopifyOrderInfo(orderId)
      .then((i) => live && setInfo(i))
      .catch(() => live && setInfo(null));
    return () => {
      live = false;
    };
  }, [orderId, key]);

  if (!info) return null;

  async function retry(kind: "fulfill" | "cancel") {
    setRetrying(kind);
    try {
      const r = await retryShopifyWriteback(orderId, kind);
      toast(r.status === "synced" ? "Sent to Shopify" : "Shopify did not accept it yet. Try again later.", r.status === "synced" ? undefined : "error");
      setKey((k) => k + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not retry", "error");
    } finally {
      setRetrying(null);
    }
  }

  return (
    <section data-testid="shopify-order-panel" className="rounded-lg border border-gray-200 p-4 dark:border-white/10">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">Shopify</h3>
        {info.updatedInShopifyAt && (
          <span data-testid="shopify-updated-badge" className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.warning}`}>
            Updated in Shopify {relativeTime(info.updatedInShopifyAt)}
          </span>
        )}
        {info.cancelledInShopifyAt && (
          <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.danger}`}>Cancelled in Shopify</span>
        )}
      </div>
      {info.customerDataRemovedAt && (
        <p
          data-testid="shopify-customer-data-removed"
          className="mb-2 rounded-md bg-zinc-100 px-3 py-2 text-[13px] text-text-secondary dark:bg-white/5 dark:text-zinc-300"
        >
          <span className="font-medium text-text-primary dark:text-zinc-100">Customer data removed (Shopify privacy request)</span>
          <span className="block">
            Removed {new Date(info.customerDataRemovedAt).toLocaleDateString()}. The amounts, items and statuses are kept.
          </span>
        </p>
      )}
      <div className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <span className="text-text-muted">Shopify order</span>
          {info.adminUrl ? (
            <a
              href={info.adminUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline dark:text-accent"
            >
              <TruncatedRef value={info.orderName ?? info.shopifyOrderId} mono={false} />
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          ) : (
            <TruncatedRef value={info.orderName ?? info.shopifyOrderId} mono={false} className="font-medium" />
          )}
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-text-muted">Payment in Shopify</span>
          <span className="font-medium">{financialLabel(info.financialStatus)}</span>
        </div>
        {info.gatewayNames && (
          <div className="flex justify-between gap-3">
            <span className="text-text-muted">Paid with</span>
            <span className="text-end">{info.gatewayNames}</span>
          </div>
        )}
      </div>
      {info.noteAttributes.length > 0 && (
        <dl className="mt-3 space-y-1 border-t border-gray-200 pt-3 text-sm dark:border-white/10">
          {info.noteAttributes.map((a, i) => (
            <div key={`${a.name}-${i}`} className="flex justify-between gap-3">
              <dt className="text-text-muted">{a.name}</dt>
              <dd className="text-end break-words">{a.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {info.writebacks.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-gray-200 pt-3 dark:border-white/10">
          {info.writebacks.map((w) => {
            const line = syncLine(w);
            return (
              <li key={w.kind} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span data-testid={`shopify-sync-${w.kind}`} className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[line.tone]}`}>
                  {line.text}
                </span>
                {w.status === "failed" && canRetry && (
                  <Button size="sm" variant="secondary" onClick={() => retry(w.kind)} loading={retrying === w.kind} disabled={retrying !== null}>
                    Retry
                  </Button>
                )}
                {w.status === "failed" && w.lastError && <p className="w-full text-xs text-text-faint">{w.lastError}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
