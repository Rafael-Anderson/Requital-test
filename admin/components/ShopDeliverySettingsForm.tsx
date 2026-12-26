"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { getShop, updateShop } from "@/lib/api";
import { defaultBusinessHours, mergeBusinessHours } from "@/lib/business-hours";
import { TIME_SLOT_PRESETS } from "@/lib/time-slot-presets";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Card from "@/components/ui/Card";
import Combobox from "@/components/ui/Combobox";
import Toggle from "@/components/ui/Toggle";
import BusinessHoursEditor from "@/components/BusinessHoursEditor";
import PaymentMethodsEditor, { type PaymentMethodsValue } from "@/components/PaymentMethodsEditor";
import { useToast } from "@/components/ui/Toast";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";

// The shop-wide delivery settings, moved here from an outlet's Delivery tab
// (audit §14.4). Same fields, same updateShop() payload as the tab sent; the
// "this changes every outlet" confirm is gone because the page is shop-wide by
// construction.
export default function ShopDeliverySettingsForm() {
  const [loaded, setLoaded] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodsValue>({
    cardOnline: true,
    cashOnFulfillment: true,
    cardOnFulfillment: false,
  });
  const [hours, setHours] = useState(defaultBusinessHours());
  const [timeSlotGapMinutes, setTimeSlotGapMinutes] = useState(60);
  const [preparationTimeMinutes, setPreparationTimeMinutes] = useState(15);
  const [estimatedFrom, setEstimatedFrom] = useState(30);
  const [estimatedTo, setEstimatedTo] = useState(60);
  const [estimatedUnit, setEstimatedUnit] = useState<"minutes" | "hours" | "days">("minutes");
  // "HH:MM" shop-level same-day cutoff; "" means off.
  const [sameDayCutoff, setSameDayCutoff] = useState("");
  const [sendPhoto, setSendPhoto] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState("0");
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  // Try again bumps `reloadKey`; a failed request ends in an error with Try
  // again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    getShop()
      .then((s) => {
        if (!live) return;
        setLoadError(null);
        setPaymentMethods({
          cardOnline: s.deliveryPaymentCardOnline,
          cashOnFulfillment: s.deliveryPaymentCashOnDelivery,
          cardOnFulfillment: s.deliveryPaymentCardOnDelivery,
        });
        setHours(mergeBusinessHours(s.deliveryHours));
        setTimeSlotGapMinutes(s.deliveryTimeSlotGapMinutes);
        setPreparationTimeMinutes(s.deliveryPreparationTimeMinutes);
        setEstimatedFrom(s.estimatedDeliveryTimeFrom);
        setEstimatedTo(s.estimatedDeliveryTimeTo);
        setEstimatedUnit(s.estimatedDeliveryTimeUnit);
        setSameDayCutoff(s.sameDayCutoffTime ?? "");
        setSendPhoto(s.sendDeliveryPhotoToCustomer);
        setShowTime(s.showDeliveryTime);
        setDefaultDeliveryFee(s.defaultDeliveryFee);
        setLoaded(true);
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load settings");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  async function handleSave() {
    setSaving(true);
    try {
      await updateShop({
        deliveryPaymentCardOnline: paymentMethods.cardOnline,
        deliveryPaymentCashOnDelivery: paymentMethods.cashOnFulfillment,
        deliveryPaymentCardOnDelivery: paymentMethods.cardOnFulfillment,
        deliveryHours: hours,
        deliveryTimeSlotGapMinutes: timeSlotGapMinutes,
        deliveryPreparationTimeMinutes: preparationTimeMinutes,
        estimatedDeliveryTimeFrom: estimatedFrom,
        estimatedDeliveryTimeTo: estimatedTo,
        estimatedDeliveryTimeUnit: estimatedUnit,
        sameDayCutoffTime: sameDayCutoff || null,
        sendDeliveryPhotoToCustomer: sendPhoto,
        showDeliveryTime: showTime,
        defaultDeliveryFee: Number(defaultDeliveryFee) || 0,
      });
      toast("Delivery settings saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save delivery settings", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) {
    return loadError ? (
      <SettingsLoadFailed
        onRetry={() => {
          setLoadError(null);
          setReloadKey((k) => k + 1);
        }}
      />
    ) : (
      <SettingsContentSkeleton />
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <h3 className="text-sm font-semibold mb-1">Delivery Settings</h3>
        <p className="text-xs text-text-faint mb-4">
          These apply to every outlet. Whether each outlet delivers, and where, is set on the outlet itself.
        </p>

        <div className="space-y-6">
          <div>
            <div className="sm:max-w-xs">
              <Input
                label="Default delivery fee"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={defaultDeliveryFee}
                onChange={(e) => setDefaultDeliveryFee(e.target.value)}
              />
            </div>
            <p className="text-xs text-text-faint mt-1.5">
              Charged when no delivery zone matches the address. Set fees by area in{" "}
              <Link href="/settings/outlets" className="text-accent-text dark:text-accent hover:underline">
                Outlets &gt; Delivery zones
              </Link>
              .
            </p>
          </div>

          <div>
            <p className="text-sm font-medium text-text-secondary dark:text-zinc-400 mb-2">Payment Methods</p>
            <PaymentMethodsEditor context="delivery" value={paymentMethods} onChange={setPaymentMethods} />
            <p className="text-xs text-text-faint mt-2">
              Card (Paid Online) only works once a card processor is connected under{" "}
              <Link href="/integrations/payments" className="text-accent-text dark:text-accent hover:underline">
                Integrations &gt; Payments
              </Link>
              .
            </p>
          </div>

          <div>
            <p className="text-sm font-medium text-text-secondary dark:text-zinc-400 mb-2">Opening Hours for Delivery</p>
            <BusinessHoursEditor value={hours} onChange={setHours} />
          </div>
        </div>
      </Card>

      <Card>
        <h3 className="text-sm font-semibold mb-3">Operation Settings</h3>
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Combobox
              label="Time Slot Gap"
              value={String(timeSlotGapMinutes)}
              onChange={(value) => setTimeSlotGapMinutes(Number(value))}
              options={TIME_SLOT_PRESETS.map((p) => ({ value: String(p.minutes), label: p.label }))}
            />
            <div>
              <Input
                label="Preparation Time (minutes)"
                type="number"
                min="0"
                value={preparationTimeMinutes}
                onChange={(e) => setPreparationTimeMinutes(Number(e.target.value))}
              />
              <p className="mt-1.5 text-xs text-text-faint">Your target for the preparation time report. It does not change the times customers can choose.</p>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-start justify-between gap-4">
              <h3 className="text-sm font-semibold">Show a delivery time</h3>
              <Toggle label="Show a delivery time" describedBy="delivery-time-help" checked={showTime} onChange={setShowTime} />
            </div>
            <p id="delivery-time-help" className="text-xs text-text-faint mb-2">
              Product pages say &ldquo;Delivered in ...&rdquo;, and so does the order page. Turn it on only if you can
              keep it. It stays hidden where you or the product ask for more notice. A product can have its own time.
            </p>
            {showTime && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="From"
                type="number"
                min="0"
                value={estimatedFrom}
                onChange={(e) => setEstimatedFrom(Number(e.target.value))}
              />
              <Input
                label="To"
                type="number"
                min="0"
                value={estimatedTo}
                onChange={(e) => setEstimatedTo(Number(e.target.value))}
              />
              <Combobox
                label="Type"
                value={estimatedUnit}
                onChange={(value) => setEstimatedUnit(value as "minutes" | "hours" | "days")}
                options={[
                  { value: "minutes", label: "Minutes" },
                  { value: "hours", label: "Hours" },
                  { value: "days", label: "Days" },
                ]}
              />
            </div>}
          </div>

          <div>
            <h3 className="text-sm font-semibold mb-2">Same-day order cutoff</h3>
            <p className="text-xs text-text-faint mb-2">
              Orders placed by this time (shop timezone) can be delivered the same day. Leave blank to turn off the
              &ldquo;Earliest Delivery&rdquo; estimate. Enable the display per surface under Theme &gt; Collection page / Product page.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Cutoff time"
                type="time"
                value={sameDayCutoff}
                onChange={(e) => setSameDayCutoff(e.target.value)}
              />
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-start justify-between gap-4 mb-2">
          <h3 className="text-sm font-semibold">Send the delivery photo to the customer</h3>
          <Toggle
            label="Send the delivery photo to the customer"
            describedBy="delivery-photo-help"
            checked={sendPhoto}
            onChange={setSendPhoto}
          />
        </div>
        <p id="delivery-photo-help" className="text-xs text-text-faint">
          When your driver takes a photo at delivery, the person who placed the order sees it on their order page and in
          a delivered email. If your own WhatsApp is connected and customer messages are on, they also get the link
          there. The person who receives the order is never sent it. Photos from earlier deliveries appear on their
          order pages too. You can hide the photo on any single order.
        </p>
      </Card>

      <ActionBar>
        <Button variant="primary" onClick={handleSave} disabled={saving} loading={saving} className="w-fit">
          <Check className="size-4 inline -mt-0.5 me-1" />
          Save changes
        </Button>
      </ActionBar>
    </div>
  );
}
