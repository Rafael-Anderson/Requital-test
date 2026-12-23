"use client";

import { useEffect, useState } from "react";
import { previewUdoraLink } from "@/lib/api";
import type { UdoraPreview, UdoraPreviewOrder } from "@/lib/types";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import { CHIP } from "@/components/channels/ChannelBadges";

const OUTCOME: Record<UdoraPreviewOrder["outcome"], { label: string; tone: keyof typeof CHIP }> = {
  would_import: { label: "Would be imported", tone: "accent" },
  already_imported: { label: "Already in Requital", tone: "neutral" },
  would_skip_cancelled: { label: "Cancelled: not imported", tone: "neutral" },
  would_skip_history: { label: "Finished before linking: not imported", tone: "neutral" },
  would_park: { label: "Would be held for review", tone: "warning" },
};

function when(iso: string | null): string {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown" : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

// Part C: a read-only look at how this Udora shop's recent orders WOULD map in
// Requital. The backend calls only Udora's read endpoints and writes nothing
// (apart from the access log); phones are masked to the last three digits.
export default function UdoraPreviewModal({
  linkId,
  shopName,
  onClose,
}: {
  linkId: number;
  shopName: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<UdoraPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    previewUdoraLink(linkId)
      .then((d) => live && setData(d))
      .catch((err) => live && setError(err instanceof Error ? err.message : "Preview failed"));
    return () => {
      live = false;
    };
  }, [linkId]);

  return (
    <Modal
      onClose={onClose}
      size="lg"
      tall
      title={`Preview: ${shopName}`}
      footer={(close) => (
        <div className="flex justify-end">
          <Button variant="primary" onClick={close}>
            Close
          </Button>
        </div>
      )}
    >
      <p className="mb-3 text-[13px] text-text-secondary dark:text-zinc-300">
        Read only. Requital asked Udora for this shop&apos;s orders of the last 7 days and shows how they would look here. Nothing
        was imported and nothing was changed in Udora or in Requital.
      </p>
      {error && <InlineErrorMessage>{error}</InlineErrorMessage>}
      {!data && !error && (
        <p className="text-sm text-text-muted" data-testid="udora-preview-loading">
          Asking Udora...
        </p>
      )}
      {data && (
        <div className="space-y-4" data-testid="udora-preview">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
            <div className="flex gap-2">
              <dt className="text-text-secondary dark:text-zinc-400">Udora shop</dt>
              <dd className="font-medium">
                {data.udoraShop.name} ({data.udoraShop.id})
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-secondary dark:text-zinc-400">Orders listed (7 days)</dt>
              <dd className="font-medium">{data.listedTotal}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-secondary dark:text-zinc-400">Udora dates read as</dt>
              <dd className="font-medium" data-testid="udora-preview-units">
                {data.timestampUnits.length ? data.timestampUnits.join(", ") : "No dates seen"}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-secondary dark:text-zinc-400">Shown in</dt>
              <dd className="font-medium">
                {data.shopTimezone}, {data.shopCurrency ?? "no currency set"}
              </dd>
            </div>
          </dl>
          {data.warnings.length > 0 && (
            <ul className={`space-y-1 rounded-md px-3 py-2 text-[13px] ${CHIP.warning}`} data-testid="udora-preview-warnings">
              {data.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {data.orders.length === 0 && <p className="text-sm text-text-muted">No orders to show.</p>}
          {data.orders.map((o) => (
            <section key={o.id} className="rounded-lg border border-border p-3 text-[13px] dark:border-white/10" data-testid="udora-preview-order">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h4 className="font-semibold">Udora order {o.id}</h4>
                <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.neutral}`}>{o.status.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[OUTCOME[o.outcome].tone]}`}>
                  {OUTCOME[o.outcome].label}
                </span>
              </div>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
                <div className="flex gap-2">
                  <dt className="text-text-muted">Created</dt>
                  <dd>
                    {when(o.createdAt)} {o.createdUnit ? <span className="text-text-faint">(from {o.createdUnit})</span> : null}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-text-muted">Delivery</dt>
                  <dd>
                    {o.deliveryDate ?? "No date"}
                    {o.deliverySlot ? `, ${o.deliverySlot}` : ""}
                    {o.timeType ? <span className="text-text-faint"> ({o.timeType})</span> : null}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-text-muted">Would be</dt>
                  <dd>{o.wouldBeStatus ?? "Unknown"}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-text-muted">Total</dt>
                  <dd className="font-medium">{o.total ? `${o.total} ${o.currency ?? ""}` : "Unknown"}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-text-muted">Postcard</dt>
                  <dd>{o.postcard ? "Yes" : "No"}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-text-muted">Phones</dt>
                  <dd data-testid="udora-preview-phones">
                    Customer {o.customerPhone ?? "not sent"}, recipient {o.recipientPhone ?? "not sent"}
                  </dd>
                </div>
              </dl>
              {o.addressLines.length > 0 && (
                <p className="mt-1">
                  <span className="text-text-muted">Address: </span>
                  {o.addressLines.join(" | ")}
                </p>
              )}
              {o.items.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {o.items.map((it, i) => (
                    <li key={`${it.externalItemId}-${i}`} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {it.count} x {it.name}
                        {!it.linkedToProduct && <span className="text-text-faint"> (not linked to a product)</span>}
                      </span>
                      <span>
                        {it.cost} {it.currency}
                        {it.price && it.discountPercent ? (
                          <span className="text-text-faint">
                            {" "}
                            (was {it.price}, -{it.discountPercent}%)
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {o.warnings.length > 0 && (
                <ul className="mt-2 list-disc ps-5 text-[12px] text-warning-text">
                  {o.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <p className="text-xs text-text-faint">Udora calls made: {data.callsMade} (read only).</p>
        </div>
      )}
    </Modal>
  );
}
