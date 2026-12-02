"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Phone } from "lucide-react";
import { getSliderTracking } from "@/lib/api";
import type { SliderTracking } from "@/lib/types";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import Modal from "@/components/ui/Modal";
import StatusBadge from "@/components/StatusBadge";
import Money from "@/components/Money";
import SliderTrackingMap from "./SliderTrackingMap";

// How often the open popup asks again. The server reads Slider at most once a
// minute per delivery whoever asks, so this never adds load on Slider.
export const SLIDER_TRACKING_REFRESH_MS = 25_000;

const OPEN = ["searching_rider", "rider_assigned", "heading_to_pickup", "at_pickup", "picked_up", "in_transit", "at_dropoff"];

function when(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

type Step = { key: string; label: string; at: string | null; failed?: boolean };

export function trackingSteps(t: SliderTracking): Step[] {
  const s = t.stages;
  const steps: Step[] = [
    { key: "dispatched", label: "Sent to Slider", at: s.dispatchedAt },
    { key: "assigned", label: "Rider assigned", at: s.riderAssignedAt },
    { key: "picked", label: "Picked up", at: s.pickedUpAt },
    { key: "started", label: "Started (on the way)", at: s.startedAt },
    { key: "reached", label: "Reached the drop-off", at: s.reachedAt },
  ];
  if (t.status === "return_trip_started" || t.status === "cancelled") {
    steps.push({
      key: "failed",
      label: t.status === "cancelled" ? "Cancelled" : "Not delivered, returning",
      at: s.failedAt,
      failed: true,
    });
  } else {
    steps.push({ key: "completed", label: "Completed", at: s.completedAt });
  }
  return steps;
}

// The in-app Slider tracking popup (replaces opening Slider's page in a new
// tab on the first click). Everything comes from Requital's own record, which
// the webhook and the server-side poller keep current; while open it asks
// again every 25 seconds, and the server refreshes from Slider at most once a
// minute. Slider's own page is one click further, never iframed.
export default function SliderTrackingModal({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const [data, setData] = useState<SliderTracking | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = (first: boolean) =>
      getSliderTracking(orderId, { refresh: true, open: first })
        .then((d) => {
          if (!live) return;
          setData(d);
          setError(null);
        })
        .catch((err: unknown) => {
          if (live) setError(err instanceof Error ? err.message : "Could not load the Slider delivery");
        });
    void load(true);
    const timer = setInterval(() => void load(false), SLIDER_TRACKING_REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [orderId]);

  const open = data ? OPEN.includes(data.status) : false;

  return (
    <Modal
      onClose={onClose}
      size="lg"
      tall
      title={data?.sliderOrderNumber ? `Slider delivery ${data.sliderOrderNumber}` : "Slider delivery"}
      footer={(close) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {data?.trackingUrl && (
            <a
              href={data.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="slider-open-page"
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-border px-3 py-1.5 text-sm font-semibold text-text-secondary hover:bg-zinc-50 dark:border-white/15 dark:text-zinc-300 dark:hover:bg-white/5"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              Open Slider tracking page
            </a>
          )}
          <Button variant="primary" onClick={close}>
            Close
          </Button>
        </div>
      )}
    >
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}
      {!data && !error && (
        <p className="text-sm text-text-muted" data-testid="slider-tracking-loading">
          Loading the delivery...
        </p>
      )}
      {data && (
        <div className="space-y-4 text-[13px]" data-testid="slider-tracking">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={data.status} />
            {open && data.etaMinutes !== null && (
              <span className="text-text-secondary dark:text-zinc-300" data-testid="slider-eta">
                About {data.etaMinutes} min to delivery
              </span>
            )}
            {data.unknownStatus && (
              <span className="text-warning-text dark:text-amber-400" data-testid="slider-unknown-status">
                Slider reported a status Requital does not know: {data.unknownStatus}
              </span>
            )}
          </div>
          {data.failureReason && (data.status === "return_trip_started" || data.status === "cancelled") && (
            <p className="rounded-md bg-danger-bg px-3 py-2 text-danger-text dark:bg-red-500/15 dark:text-red-400" data-testid="slider-failure">
              {data.failureReason}
            </p>
          )}

          <ol className="space-y-1.5" data-testid="slider-steps">
            {trackingSteps(data).map((step) => {
              const at = when(step.at);
              return (
                <li key={step.key} className="flex items-center gap-2" data-done={at ? "true" : "false"}>
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full ${
                      at ? (step.failed ? "bg-danger-text" : "bg-accent") : "border border-border bg-transparent dark:border-white/20"
                    }`}
                  />
                  <span className={at ? "font-semibold" : "text-text-faint"}>{step.label}</span>
                  {at && <span className="ms-auto text-text-muted">{at}</span>}
                </li>
              );
            })}
          </ol>

          <section className="rounded-lg border border-border p-3 dark:border-white/10" data-testid="slider-rider">
            <h3 className="mb-1 font-semibold">Rider</h3>
            {data.rider ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{data.rider.name}</span>
                {data.rider.vehicle && <span className="text-text-muted">{data.rider.vehicle}</span>}
                {data.rider.phone && (
                  <a href={`tel:${data.rider.phone}`} className="inline-flex items-center gap-1 text-accent-text hover:underline dark:text-accent" dir="ltr">
                    <Phone className="size-3.5" aria-hidden="true" />
                    {data.rider.phone}
                  </a>
                )}
              </div>
            ) : (
              <p className="text-text-muted">No rider assigned yet.</p>
            )}
          </section>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <div>
              <dt className="text-text-muted">Pickup</dt>
              <dd>{data.pickup.address || "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Drop-off</dt>
              <dd>{data.dropoff.address || "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Recipient phone</dt>
              <dd>
                {data.recipientPhone ? (
                  <a href={`tel:${data.recipientPhone}`} className="text-accent-text hover:underline dark:text-accent" dir="ltr">
                    {data.recipientPhone}
                  </a>
                ) : (
                  "Not recorded"
                )}
              </dd>
            </div>
            <div data-testid="slider-cod">
              <dt className="text-text-muted">Payment on delivery</dt>
              <dd>
                {data.cod ? (
                  <>
                    {data.cod.type === "card" ? "Card" : "Cash"}{" "}
                    {data.cod.amount !== null ? <Money amount={data.cod.amount} currency={data.cod.currency} /> : "(amount not recorded)"}
                    {", "}
                    {data.cod.collectedAt ? "collected by the Slider rider" : "not collected yet"}
                  </>
                ) : (
                  "None (paid before delivery)"
                )}
              </dd>
            </div>
          </dl>

          <SliderTrackingMap dropoff={data.dropoff} pickup={data.pickup} rider={data.rider} />

          <p className="text-xs text-text-faint">
            {data.lastReportAt ? `Last update from Slider ${when(data.lastReportAt)}.` : "No update from Slider yet."} This
            window refreshes every 25 seconds.
          </p>
        </div>
      )}
    </Modal>
  );
}
