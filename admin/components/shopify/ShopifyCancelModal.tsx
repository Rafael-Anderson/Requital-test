"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import Modal from "@/components/ui/Modal";

// The cancel confirmation for an order a connected Shopify store sent. "Also
// cancel in Shopify" is OFF by default; when ticked Shopify cancels the order
// too, refunds nobody and puts the items back in Shopify's stock (its default).
export default function ShopifyCancelModal({
  orderLabel,
  onClose,
  onConfirm,
}: {
  orderLabel: string;
  onClose: () => void;
  onConfirm: (alsoCancelInShopify: boolean) => Promise<void>;
}) {
  const [alsoShopify, setAlsoShopify] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm(alsoShopify);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={`Cancel order ${orderLabel}?`}
      footer={(close) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>
            Keep order
          </Button>
          <Button variant="danger" onClick={confirm} loading={busy} disabled={busy}>
            Cancel order
          </Button>
        </div>
      )}
    >
      <p className="text-sm text-text-secondary dark:text-zinc-300">This order came from Shopify. It is cancelled in Requital.</p>
      <label className="mt-3 flex items-start gap-2 text-sm text-text-primary dark:text-zinc-100">
        <Checkbox
          aria-label="Also cancel in Shopify"
          checked={alsoShopify}
          onChange={(e) => setAlsoShopify(e.target.checked)}
        />
        <span>
          <span className="font-medium">Also cancel in Shopify</span>
          <span className="mt-0.5 block text-[13px] text-text-secondary dark:text-zinc-300">
            Shopify does not refund the customer (do that in Shopify if needed) and puts the items back in Shopify&apos;s stock.
            The customer is not emailed.
          </span>
        </span>
      </label>
    </Modal>
  );
}
