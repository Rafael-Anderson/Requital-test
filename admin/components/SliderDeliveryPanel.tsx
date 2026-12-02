"use client";

import { useEffect, useState } from "react";
import { cancelSliderDelivery, getSliderSettings } from "@/lib/api";
import type { Order, SliderSettings } from "@/lib/types";
import { waLink } from "@/lib/validators";
import Button from "@/components/ui/Button";
import StatusBadge from "@/components/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import ManageDeliveryModal from "@/components/ManageDeliveryModal";
import SliderTrackingModal from "@/components/orders/SliderTrackingModal";
import Money from "@/components/Money";
import { confirmDialog } from "@/lib/dialogs";

const TERMINAL_STATUSES = ["delivered", "cancelled"];

// Shared across the order-detail surfaces (OrderDetailModal,
// orders/[id]/page.tsx) rather than copies — same "one shared component,
// thread props down" approach this app already uses for pieces like
// OrderReturnsSection/OrderNotesSection.
export default function SliderDeliveryPanel({
  order,
  onChanged,
}: {
  order: Order;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [sliderStatus, setSliderStatus] = useState<SliderSettings["status"] | null>(null);

  const delivery = order.externaldelivery;
  const alreadyDispatchedViaSlider = delivery?.provider === "slider";

  // Only relevant for the "offer to dispatch" path below — an order already
  // dispatched via Slider always shows its real status regardless of the
  // shop's current toggle (a merchant can disable Slider after dispatching
  // an in-flight delivery; that delivery still needs to be trackable/
  // cancellable). Skipped entirely once already dispatched, so this never
  // fires an extra fetch for the common case of viewing a Slider order.
  useEffect(() => {
    if (alreadyDispatchedViaSlider) return;
    getSliderSettings()
      .then((s) => setSliderStatus(s.status))
      .catch(() => setSliderStatus("not_enabled"));
  }, [alreadyDispatchedViaSlider]);

  // Manual courier logging already owns this order's one delivery slot —
  // Slider dispatch isn't offered on top of it (the backend's own
  // one-record-per-order unique constraint would reject it anyway).
  if (delivery && delivery.provider !== "slider") return null;

  async function handleCancel() {
    if (!(await confirmDialog({ message: "Cancel this Slider delivery?", confirmLabel: "Cancel delivery", destructive: true }))) return;
    setCancelling(true);
    try {
      await cancelSliderDelivery(order.id);
      toast("Slider delivery cancelled");
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to cancel the Slider delivery", "error");
    } finally {
      setCancelling(false);
    }
  }

  if (delivery?.provider === "slider") {
    const canCancel = !TERMINAL_STATUSES.includes(delivery.status);
    return (
      <div className="space-y-1.5">
        <div className="flex justify-between items-center text-sm">
          <span className="text-text-muted">Slider</span>
          <StatusBadge status={delivery.status} />
        </div>
        {delivery.driverName && (
          <div className="flex justify-between text-sm">
            <span className="text-text-muted">Driver</span>
            {delivery.driverPhone ? (
              <a
                href={waLink(delivery.driverPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-accent-text dark:hover:text-accent hover:underline"
              >
                {delivery.driverName}
              </a>
            ) : (
              <span>{delivery.driverName}</span>
            )}
          </div>
        )}
        {delivery.unknownStatus && (
          <p className="text-xs text-warning-text dark:text-amber-400" data-testid="slider-unknown">
            Slider reported a status Requital does not know: {delivery.unknownStatus}
          </p>
        )}
        {delivery.failureReason && ["return_trip_started", "cancelled"].includes(delivery.status) && (
          <p className="text-xs text-danger-text dark:text-red-400" data-testid="slider-failure-reason">
            {delivery.failureReason}
          </p>
        )}
        {delivery.codCollectedAt && (
          <div className="flex justify-between text-sm" data-testid="slider-cash-collected">
            <span className="text-text-muted">Cash collected by Slider rider</span>
            <span>{delivery.codAmount ? <Money amount={delivery.codAmount} currency="AED" /> : "Yes"}</span>
          </div>
        )}
        <div className="flex justify-between text-sm">
          <span className="text-text-muted">Tracking</span>
          <button
            type="button"
            onClick={() => setTrackingOpen(true)}
            data-testid="open-slider-tracking"
            className="text-accent-text dark:text-accent hover:underline"
          >
            Track delivery
          </button>
        </div>
        {trackingOpen && <SliderTrackingModal orderId={order.id} onClose={() => setTrackingOpen(false)} />}
        {canCancel && (
          <div className="flex justify-end pt-1">
            <Button variant="danger" size="sm" onClick={handleCancel} disabled={cancelling} loading={cancelling}>
              Cancel Slider delivery
            </Button>
          </div>
        )}
      </div>
    );
  }

  // Loading (null) or the shop never turned Slider on — render nothing
  // rather than flashing a "Send to Slider" button that would just 400.
  if (sliderStatus === null || sliderStatus === "not_enabled") return null;

  if (sliderStatus === "awaiting_setup") {
    return (
      <p className="text-xs text-text-faint">
        Your Slider account is being set up. Delivery dispatch will be available once complete.
      </p>
    );
  }

  return (
    <>
      <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
        Manage Delivery
      </Button>
      {modalOpen && (
        <ManageDeliveryModal order={order} onClose={() => setModalOpen(false)} onChanged={onChanged} />
      )}
    </>
  );
}
