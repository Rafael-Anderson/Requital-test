"use client";

import { useState } from "react";
import type { CheckoutFormState } from "@/lib/useCheckoutForm";
import RegionSelect from "./RegionSelect";
import MapPicker from "@/components/MapPicker";
import { useShop } from "@/lib/shop-context";
import { FIELD_CLASS, TEXTAREA_CLASS, BUTTON_OUTLINE_CLASS } from "./checkout-field-styles";
import { useT } from "@/lib/i18n";

// The "delivery address" card of the checkout,
// pulled out here
// so the map integration exists in exactly one place.
export default function DeliveryAddressFields({ state }: { state: CheckoutFormState }) {
  const t = useT();
  const {
    customerAddress,
    setCustomerAddress,
    regionId,
    setRegionId,
    area,
    setArea,
    coords,
    setCoords,
    locating,
    useMyLocation,
    savedAddresses,
    applySavedAddress,
    shopSlug,
  } = state;
  const { regions } = useShop();
  // The pin is what the courier is sent to, so a pin that no longer matches what
  // the shopper typed must not ride along: editing the address by hand drops it
  // and asks for it again. (Picking on the map, or Use my location, sets it anew.)
  const [pinClearedByEdit, setPinClearedByEdit] = useState(false);
  // What "Find on map" looks up when Maps is unavailable: the typed address plus
  // the chosen region's name, which anchors it to the right country.
  const regionName = regions.find((r) => r.id === regionId)?.nameEn;
  const addressQuery = [customerAddress, area, regionName].map((p) => p?.trim()).filter(Boolean).join(", ");

  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-4">
      <p className="text-sm font-medium">{t("Delivery address")}</p>
      {savedAddresses.length > 0 && (
        <div>
          <label className="text-sm font-medium block mb-1">{t("Use a saved address")}</label>
          <select
            defaultValue=""
            onChange={(e) => {
              const selected = savedAddresses.find((a) => a.id === e.target.value);
              if (selected) applySavedAddress(selected);
            }}
            className={FIELD_CLASS}
          >
            <option value="">{t("Choose a saved address")}</option>
            {savedAddresses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label ? `${a.label}: ` : ""}
                {a.address}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={useMyLocation}
          disabled={locating}
          className={`h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer disabled:opacity-50 ${BUTTON_OUTLINE_CLASS}`}
        >
          {locating ? t("Locating…") : t("📍 Use my location")}
        </button>
        {coords && <span className="text-xs text-zinc-500 self-center">{t("Location captured")}</span>}
        {!coords && pinClearedByEdit && (
          <span role="status" className="text-xs text-zinc-500 self-center">
            {t("You changed the address, so the pin was cleared. Place it again to confirm the spot.")}
          </span>
        )}
      </div>
      <MapPicker
        shopSlug={shopSlug}
        addressQuery={addressQuery}
        latitude={coords?.latitude ?? null}
        longitude={coords?.longitude ?? null}
        onPick={(picked, address) => {
          setCoords(picked);
          if (address) setCustomerAddress(address);
        }}
      />
      <div>
        <label htmlFor="checkout-address" className="text-sm font-medium block mb-1">{t("Full address")}</label>
        <textarea
          id="checkout-address"
          required
          value={customerAddress}
          onChange={(e) => {
            setCustomerAddress(e.target.value);
            if (coords) {
              setCoords(null);
              setPinClearedByEdit(true);
            }
          }}
          rows={2}
          className={TEXTAREA_CLASS}
        />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <RegionSelect value={regionId} onChange={setRegionId} />
        <div>
          <label className="text-sm font-medium block mb-1">{t("Area (optional)")}</label>
          <input value={area} onChange={(e) => setArea(e.target.value)} className={FIELD_CLASS} />
        </div>
      </div>
    </div>
  );
}
