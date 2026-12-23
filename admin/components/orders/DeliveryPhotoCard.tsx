"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  API_URL,
  ApiError,
  getDeliveryPhotoBlob,
  getOrderDeliveryPhoto,
  setOrderDeliveryPhotoHidden,
} from "@/lib/api";
import type { OrderDeliveryPhoto } from "@/lib/types";
import Button from "@/components/ui/Button";
import Skeleton from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";

// Who the delivery-runs API answers. Anyone else is not shown the card at all.
export const DELIVERY_PHOTO_ROLES = ["admin", "manager", "branch", "cashier"];

function whoSeesIt(photo: OrderDeliveryPhoto) {
  if (photo.hidden) return "Hidden from the customer.";
  if (photo.customerSees) return "The customer can see this photo on their order page.";
  if (!photo.shopSends) {
    return (
      <>
        Only your team can see this photo. To share delivery photos with customers, turn it on in{" "}
        <Link href="/settings/fulfilment/delivery" className="text-accent-text underline">
          Delivery settings
        </Link>
        .
      </>
    );
  }
  return "The customer cannot see this photo. It is shared only once the order is delivered.";
}

// The driver's delivery photo on the order itself (pop-up and full page). Renders
// nothing for an order without a photo, so those orders look as they always did.
// `page` matches the full page's cards; without it, the pop-up's sections.
export default function DeliveryPhotoCard({ orderId, page = false }: { orderId: number; page?: boolean }) {
  const [photo, setPhoto] = useState<OrderDeliveryPhoto | null>(null);
  const [image, setImage] = useState<string | "failed" | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    getOrderDeliveryPhoto(orderId)
      .then(async (res) => {
        if (!live) return;
        setPhoto(res.photo);
        if (!res.photo) return;
        const blob = await getDeliveryPhotoBlob(res.photo.runId, res.photo.stopId).catch(() => null);
        if (!live) return;
        url = blob ? URL.createObjectURL(blob) : null;
        setImage(url ?? "failed");
      })
      .catch((err) => {
        // Not allowed to see deliveries at this outlet: no card, no error.
        const denied = err instanceof ApiError && (err.status === 403 || err.status === 404);
        if (live && !denied) setFailed(true);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [orderId, reloadKey]);

  async function setHidden(hidden: boolean) {
    setSaving(true);
    try {
      setPhoto((await setOrderDeliveryPhotoHidden(orderId, hidden)).photo);
      toast(hidden ? "Photo hidden from the customer" : "Photo is no longer hidden");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not change the photo", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!photo && !failed) return null;
  const Heading = page ? "h2" : "h3";
  return (
    <section
      className={
        page
          ? "mb-4 rounded-2xl border border-border bg-surface p-6 dark:border-white/10 dark:bg-zinc-900"
          : "border border-gray-200 rounded-lg p-4 dark:border-white/10"
      }
    >
      <Heading className="font-medium mb-3">Delivery photo</Heading>
      {!photo ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-text-muted">
          <span>The delivery photo could not be loaded.</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setFailed(false);
              setReloadKey((k) => k + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row">
          {image === "failed" ? (
            <p className="text-sm text-text-muted">The photo could not be loaded.</p>
          ) : image ? (
            <a
              href={`${API_URL}/delivery-runs/${photo.runId}/stops/${photo.stopId}/proof-photo`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open the delivery photo full size"
              className="shrink-0"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image}
                alt="Photo taken by the driver at delivery"
                className="max-h-72 w-full rounded-lg object-contain sm:w-40 sm:max-h-52 sm:object-cover"
              />
            </a>
          ) : (
            <Skeleton className="h-40 w-full sm:w-40 rounded-lg" />
          )}
          <div className="min-w-0 flex-1 space-y-2 text-sm">
            <dl className="space-y-1">
              <div className="flex justify-between gap-3">
                <dt className="text-text-muted">Taken</dt>
                <dd className="text-end">
                  {photo.takenAt
                    ? new Date(photo.takenAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
                    : "Time not recorded"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-muted">Driver</dt>
                <dd className="text-end break-words">{photo.driverName ?? "Not recorded"}</dd>
              </div>
              {photo.stopStatus !== "delivered" && (
                <div className="flex justify-between gap-3">
                  <dt className="text-text-muted">Delivery</dt>
                  <dd className="text-end">{photo.stopStatus === "failed" ? "Failed attempt" : "Not finished"}</dd>
                </div>
              )}
            </dl>
            <p className="text-text-muted" role="status">
              {whoSeesIt(photo)}
            </p>
            {(photo.shopSends || photo.hidden) && (
              <Button variant="secondary" size="sm" disabled={saving} loading={saving} onClick={() => setHidden(!photo.hidden)}>
                {photo.hidden ? "Show to customer" : "Hide from customer"}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
