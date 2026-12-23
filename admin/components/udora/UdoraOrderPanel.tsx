"use client";

import { useEffect, useRef, useState } from "react";
import { getUdoraOrderPanel, retryUdoraWriteback, uploadUdoraPhoto } from "@/lib/api";
import type { UdoraOrderPanel as Panel, UdoraWritebackKind } from "@/lib/types";
import Button from "@/components/ui/Button";
import { CHIP } from "@/components/channels/ChannelBadges";
import { useToast } from "@/components/ui/Toast";

const KIND_LABEL: Record<UdoraWritebackKind, string> = {
  accept: "Accept",
  refuse: "Refusal",
  courier_left: "Sent out",
  pack: "Assembled (post)",
  finish: "Delivered",
  photo_before: "Before-delivery photo",
  photo_after: "After-delivery photo",
};

function syncLine(w: Panel["writebacks"][number]): { text: string; tone: keyof typeof CHIP } {
  const what = KIND_LABEL[w.kind] ?? w.kind;
  if (w.status === "synced") return { text: `${what} sent to Udora`, tone: "accent" };
  if (w.status === "failed") return { text: `${what}: not synced to Udora`, tone: "danger" };
  return { text: `${what} being sent to Udora`, tone: "neutral" };
}

function when(d: string | null): string | null {
  if (!d) return null;
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function windowText(p: Panel): string | null {
  const from = when(p.deliveryFrom);
  if (!from) return null;
  const to = p.deliveryTo ? new Date(p.deliveryTo).toLocaleTimeString([], { timeStyle: "short" }) : null;
  return to && p.timeType.code === 2 ? `${from} to ${to}` : from;
}

// The Udora section of an order: Udora's own order number and status, the
// delivery window as Udora sent it, the recipient, postcard and courier note,
// whether Requital's write-back reached Udora (with Retry), and, while write-back
// is on, the before / after delivery photo actions.
export default function UdoraOrderPanel({
  orderId,
  canManage,
  postcard,
  recipientName,
}: {
  orderId: number;
  canManage: boolean;
  postcard?: string | null;
  recipientName?: string | null;
}) {
  const toast = useToast();
  const [info, setInfo] = useState<Panel | null>(null);
  const [key, setKey] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const beforeRef = useRef<HTMLInputElement>(null);
  const afterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    getUdoraOrderPanel(orderId)
      .then((i) => live && setInfo(i))
      .catch(() => live && setInfo(null));
    return () => {
      live = false;
    };
  }, [orderId, key]);

  if (!info) return null;

  async function retry(kind: UdoraWritebackKind) {
    setBusy(`retry:${kind}`);
    try {
      const r = await retryUdoraWriteback(orderId, kind);
      toast(r.status === "synced" ? "Sent to Udora" : "Udora did not accept it yet. Try again later.", r.status === "synced" ? undefined : "error");
      setKey((k) => k + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not retry", "error");
    } finally {
      setBusy(null);
    }
  }

  async function sendPhoto(type: "before" | "after", file: File | null, useDriverProof = false) {
    setBusy(`photo:${type}`);
    try {
      await uploadUdoraPhoto(orderId, type, file, useDriverProof);
      toast("Photo is being sent to Udora");
      setKey((k) => k + 1);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not send the photo", "error");
    } finally {
      setBusy(null);
    }
  }

  const recipient = recipientName ?? info.recipientNamePending;
  const window = windowText(info);

  return (
    <section data-testid="udora-order-panel" className="rounded-lg border border-gray-200 p-4 dark:border-white/10">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">Udora</h3>
        {info.cancelledOnUdoraAt && (
          <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.danger}`}>Cancelled in Udora</span>
        )}
        {info.managedInUdora && (
          <span data-testid="udora-read-only" className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP.neutral}`}>
            Managed in Udora (read-only)
          </span>
        )}
      </div>
      {info.managedInUdora && (
        <p className="mb-2 text-xs text-text-secondary dark:text-zinc-300" data-testid="udora-managed-note">
          Accept and work this order in your Udora account. Requital follows its Udora status and changes nothing in Udora.
        </p>
      )}
      <div className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <span className="text-text-muted">Udora shop</span>
          <span className="min-w-0 truncate text-end font-medium" title={info.udoraShopName ?? undefined} data-testid="udora-shop-name">
            {info.udoraShopName ?? "Not linked"} ({info.udoraShopId})
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-text-muted">Udora order</span>
          <span className="font-medium">{info.udoraOrderId}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-text-muted">Status in Udora</span>
          <span className="font-medium" data-testid="udora-status-label">
            {info.status.label}
          </span>
        </div>
        {info.deliveryType.label && (
          <div className="flex justify-between gap-3">
            <span className="text-text-muted">Delivery</span>
            <span className="text-end">{info.deliveryType.label}</span>
          </div>
        )}
        {(window || info.timeType.label) && (
          <div className="flex justify-between gap-3">
            <span className="text-text-muted">Delivery time</span>
            <span className="text-end">
              {window}
              {window && info.timeType.label ? <br /> : null}
              {info.timeType.label && <span className="text-text-muted">{info.timeType.label}</span>}
            </span>
          </div>
        )}
        {recipient && (
          <div className="flex justify-between gap-3">
            <span className="text-text-muted">Recipient</span>
            <span className="text-end">{recipient}</span>
          </div>
        )}
        {!recipientName && info.recipientNamePending && (
          <p className="text-xs text-text-faint">Udora sends the recipient&apos;s phone once the order is accepted.</p>
        )}
        {postcard && (
          <div>
            <span className="text-text-muted">Postcard</span>
            <p className="mt-0.5 whitespace-pre-line rounded-md bg-zinc-50 px-2 py-1.5 dark:bg-white/5">{postcard}</p>
          </div>
        )}
        {info.courierInfo && (
          <div>
            <span className="text-text-muted">Courier note</span>
            <p className="mt-0.5 whitespace-pre-line">{info.courierInfo}</p>
          </div>
        )}
      </div>

      {info.writebacks.length > 0 && (
        <ul className="mt-3 space-y-1.5" data-testid="udora-writebacks">
          {info.writebacks.map((w) => {
            const s = syncLine(w);
            return (
              <li key={w.kind} className="flex flex-wrap items-center justify-between gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] max-md:text-xs font-bold ${CHIP[s.tone]}`} title={w.lastError ?? undefined}>
                  {s.text}
                </span>
                {w.status === "failed" && canManage && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => retry(w.kind)}
                    loading={busy === `retry:${w.kind}`}
                    disabled={busy !== null}
                  >
                    Retry
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {info.writeBackEnabled && canManage && !info.cancelledOnUdoraAt && (
        <div className="mt-3 space-y-2 border-t border-gray-200 pt-3 dark:border-white/10" data-testid="udora-photo-actions">
          <p className="text-xs text-text-secondary dark:text-zinc-300">Photos for Udora (JPEG or PNG).</p>
          <div className="flex flex-wrap gap-2">
            <input
              ref={beforeRef}
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              aria-label="Before-delivery photo"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = "";
                if (f) void sendPhoto("before", f);
              }}
            />
            <input
              ref={afterRef}
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              aria-label="After-delivery photo"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = "";
                if (f) void sendPhoto("after", f);
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => beforeRef.current?.click()}
              loading={busy === "photo:before"}
              disabled={busy !== null}
            >
              Send before-delivery photo
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => afterRef.current?.click()}
              loading={busy === "photo:after"}
              disabled={busy !== null}
            >
              Send after-delivery photo
            </Button>
            {info.hasDriverProofPhoto && (
              <Button type="button" variant="ghost" size="sm" onClick={() => sendPhoto("after", null, true)} disabled={busy !== null}>
                Use the driver&apos;s photo
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
