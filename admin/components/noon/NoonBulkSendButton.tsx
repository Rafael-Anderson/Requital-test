"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { bulkSendToNoon, getNoonStatus } from "@/lib/api";

// "Send to noon" in the products bulk bar. Renders nothing unless noon is
// connected for this shop. Sends only products that already have noon details
// (partner SKU, category) saved; the rest are reported back, never guessed.
export default function NoonBulkSendButton({ productIds, disabled }: { productIds: number[]; disabled?: boolean }) {
  const toast = useToast();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    // Deferred so a test that mocks @/lib/api without noon helpers stays quiet.
    Promise.resolve()
      .then(() => getNoonStatus())
      .then((s) => live && setAvailable(s.platformEnabled && s.featureEnabled && s.connected))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!available) return null;

  async function send() {
    setBusy(true);
    try {
      const { results } = await bulkSendToNoon(productIds.slice(0, 100));
      const sent = results.filter((r) => r.ok).length;
      const failed = results.length - sent;
      toast(
        failed === 0 ? `${sent} product(s) sent to noon for review` : `${sent} sent to noon, ${failed} not sent. Open each product's "Sell on noon" card to see why.`,
        failed === 0 ? undefined : "error",
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "noon did not accept that", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant="secondary" onClick={send} loading={busy} disabled={disabled || productIds.length === 0}>
      Send to noon
    </Button>
  );
}
