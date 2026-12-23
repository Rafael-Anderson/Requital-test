"use client";

import { useState } from "react";
import { createExternalDelivery, updateExternalDelivery } from "@/lib/api";
import type { ExternalDelivery, Order } from "@/lib/types";
import { useAuth } from "@/lib/auth-context";
import { canWorkOrders, isAdminOrManager } from "@/lib/access";
import Money from "@/components/Money";
import SliderDeliveryPanel from "@/components/SliderDeliveryPanel";
import StatusBadge from "@/components/StatusBadge";
import Button from "@/components/ui/Button";
import Combobox from "@/components/ui/Combobox";
import Input from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";

const EXTERNAL_DELIVERY_STATUSES: ExternalDelivery["status"][] = ["pending", "picked_up", "delivered", "failed"];

// The outside courier of an open order: Slider, or one written down by hand.
export default function ExternalDeliveryCard({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [loggingDelivery, setLoggingDelivery] = useState(false);
  const [carrier, setCarrier] = useState("");
  const [vehicleType, setVehicleType] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [destination, setDestination] = useState("");
  const [savingDelivery, setSavingDelivery] = useState(false);

  async function handleLogDelivery() {
    const price = Number(priceInput);
    if (!carrier.trim() || !destination.trim() || Number.isNaN(price) || price < 0) {
      toast("Enter a carrier, destination, and valid price", "error");
      return;
    }
    setSavingDelivery(true);
    try {
      await createExternalDelivery(order.id, {
        carrier: carrier.trim(),
        vehicleType: vehicleType.trim() || undefined,
        price,
        destination: destination.trim(),
      });
      toast("External delivery logged");
      setLoggingDelivery(false);
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to log external delivery", "error");
    } finally {
      setSavingDelivery(false);
    }
  }

  async function handleUpdateDeliveryStatus(status: ExternalDelivery["status"]) {
    try {
      await updateExternalDelivery(order.id, { status });
      toast("Delivery status updated");
      onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update delivery status", "error");
    }
  }

  return (
    <section className="border border-gray-200 rounded-lg p-4 dark:border-white/10">
      <h3 className="font-medium mb-2">External delivery</h3>
      {order.externaldelivery?.provider === "slider" ? (
        <SliderDeliveryPanel order={order} onChanged={onChanged} />
      ) : order.externaldelivery ? (
        <div className="space-y-1.5">
          <div className="flex justify-between text-sm">
            <span className="text-text-muted">Carrier</span>
            <span className="font-medium">{order.externaldelivery.carrier}</span>
          </div>
          {order.externaldelivery.vehicleType && (
            <div className="flex justify-between text-sm">
              <span className="text-text-muted">Vehicle</span>
              <span>{order.externaldelivery.vehicleType}</span>
            </div>
          )}
          <div className="flex justify-between text-sm">
            <span className="text-text-muted">Destination</span>
            <span className="text-end">{order.externaldelivery.destination}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-text-muted">Paid to carrier</span>
            <span>
              <Money amount={order.externaldelivery.price} currency={order.externaldelivery.currency} />
            </span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-text-muted">Status</span>
            {isAdminOrManager(user) ? (
              <div className="w-36">
                <Combobox
                  value={order.externaldelivery.status}
                  onChange={(value) => handleUpdateDeliveryStatus(value as ExternalDelivery["status"])}
                  options={EXTERNAL_DELIVERY_STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }))}
                />
              </div>
            ) : (
              <StatusBadge status={order.externaldelivery.status} />
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {canWorkOrders(user) && (
            <SliderDeliveryPanel order={order} onChanged={onChanged} />
          )}
          {isAdminOrManager(user) &&
            (loggingDelivery ? (
              <div className="space-y-2.5">
                <Input label="Carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} />
                <Input
                  label="Vehicle type (optional)"
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value)}
                />
                <Input
                  label="Price paid to carrier"
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                />
                <Input
                  label="Destination"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                />
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="secondary" size="sm" onClick={() => setLoggingDelivery(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleLogDelivery}
                    disabled={savingDelivery}
                    loading={savingDelivery}
                  >
                    {savingDelivery ? "Saving…" : "Save"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setLoggingDelivery(true)}>
                Log external delivery manually
              </Button>
            ))}
          {!canWorkOrders(user) ? (
            <p className="text-sm text-text-faint">Not sent via an external courier.</p>
          ) : null}
        </div>
      )}
    </section>
  );
}
