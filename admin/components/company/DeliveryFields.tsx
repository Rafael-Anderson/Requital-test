"use client";

import type { CompanyAddress, QuoteContent } from "@/lib/company-sales";
import { useRegions } from "@/lib/useCompany";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";

export type Where = Pick<QuoteContent, "address" | "regionId" | "area" | "deliveryDate" | "deliveryTimeSlot" | "receiverName" | "receiverPhone">;
export const whereOf = (c: Where): Where => ({ address: c.address, regionId: c.regionId, area: c.area, deliveryDate: c.deliveryDate, deliveryTimeSlot: c.deliveryTimeSlot, receiverName: c.receiverName, receiverPhone: c.receiverPhone });

// Where and when. A company's saved addresses fill the fields in one tap.
export default function DeliveryFields({ value, onChange, addresses = [], pickup = false, noDate = false }: { value: Where; onChange: (change: Partial<Where>) => void; addresses?: CompanyAddress[]; pickup?: boolean; noDate?: boolean }) {
  const regions = useRegions();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {!pickup && addresses.length > 0 && (
        <div className="sm:col-span-2">
          <Select
            label="Use a saved address"
            value=""
            onChange={(e) => {
              const a = addresses.find((x) => String(x.id) === e.target.value);
              if (a) onChange({ address: a.address, regionId: a.regionId, area: a.area, receiverName: a.receiverPhone ? a.receiverName : null, receiverPhone: a.receiverName ? a.receiverPhone : null });
            }}
          >
            <option value="">Choose one, or type below</option>
            {addresses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {!pickup && (
        <>
          <Input label="Address" wrapperClassName="sm:col-span-2" value={value.address ?? ""} maxLength={500} onChange={(e) => onChange({ address: e.target.value })} />
          <Select label={regions?.country?.regionLabel ?? "Region"} value={value.regionId ?? ""} onChange={(e) => onChange({ regionId: Number(e.target.value) || null })}>
            <option value="">Choose</option>
            {regions?.regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nameEn}
              </option>
            ))}
          </Select>
          <Input label="Area" value={value.area ?? ""} maxLength={190} onChange={(e) => onChange({ area: e.target.value })} />
        </>
      )}
      {!noDate && <Input label={pickup ? "Pickup day" : "Delivery day"} type="date" value={value.deliveryDate ?? ""} onChange={(e) => onChange({ deliveryDate: e.target.value || null })} />}
      <Input label="Time" value={value.deliveryTimeSlot ?? ""} maxLength={100} placeholder="For example: before 9:00" onChange={(e) => onChange({ deliveryTimeSlot: e.target.value })} />
      {!pickup && (
        <>
          <Input label="Who receives it (optional)" value={value.receiverName ?? ""} maxLength={190} onChange={(e) => onChange({ receiverName: e.target.value })} />
          <Input label="Phone of the receiver" type="tel" value={value.receiverPhone ?? ""} maxLength={30} onChange={(e) => onChange({ receiverPhone: e.target.value })} />
        </>
      )}
    </div>
  );
}
