"use client";

import { useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { acceptChannelOrder, rejectChannelOrder } from "@/lib/api";
import { providerLabel } from "@/lib/channels";
import type { Order } from "@/lib/types";

// `id` is the marketplace's own row, never the shop's order number.
export interface MarketplaceDecision {
  id: number;
  provider: string;
  // What the person sees on the card they tapped.
  label: string;
}

export const decisionOf = (order: Pick<Order, "marketplace" | "channel" | "shopOrderNumber">): MarketplaceDecision | null =>
  order.marketplace ? { id: order.marketplace.id, provider: order.channel ?? "", label: String(order.shopOrderNumber) } : null;

// Accept and Reject for one marketplace order, the same everywhere: the marketplace is
// told first, and when it refuses nothing changes here.
export function useMarketplaceDecision(onDone: () => unknown): {
  busyId: number | null;
  accept: (d: MarketplaceDecision) => Promise<void>;
  reject: (d: MarketplaceDecision) => void;
  dialog: ReactNode;
  // Why the last press failed. The toast goes away; this stays until the next press.
  error: string | null;
} {
  const toast = useToast();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<MarketplaceDecision | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function tell(d: MarketplaceDecision, work: () => Promise<unknown>, done: string) {
    if (busyId !== null) return;
    setBusyId(d.id);
    setError(null);
    try {
      await work();
      toast(done);
      setRejecting(null);
      setReason("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "The marketplace did not answer. Nothing was changed.";
      setError(msg);
      toast(msg, "error");
    } finally {
      setBusyId(null);
      // After a refusal too: the order may have been closed on the other side.
      void onDone();
    }
  }

  const dialog = rejecting && (
    <Modal size="sm" title={`Reject ${providerLabel(rejecting.provider)} order #${rejecting.label}?`} onClose={() => setRejecting(null)}>
      {(requestClose) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void tell(rejecting, () => rejectChannelOrder(rejecting.id, reason.trim() || undefined), `Order #${rejecting.label} rejected`);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-text-secondary dark:text-zinc-300">
            The marketplace is told the order is rejected and any stock held for it is released. This cannot be undone.
          </p>
          <Input label="Reason (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: item sold out" />
          {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={requestClose}>
              Keep order
            </Button>
            <Button type="submit" variant="danger" loading={busyId === rejecting.id}>
              Reject order
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );

  return {
    busyId,
    accept: (d) => tell(d, () => acceptChannelOrder(d.id), `Order #${d.label} accepted`),
    reject: (d) => {
      setError(null);
      setReason("");
      setRejecting(d);
    },
    dialog,
    error: rejecting ? null : error,
  };
}
