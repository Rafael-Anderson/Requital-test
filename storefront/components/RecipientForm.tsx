"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { Occasion, SavedRecipient, SaveRecipientInput } from "@/lib/types";
import { sanitizePhoneInput } from "@/lib/phone";
import { FIELD_CLASS, TEXTAREA_CLASS, BUTTON_PRIMARY_CLASS, BUTTON_OUTLINE_CLASS } from "@/lib/form-styles";
import MapPicker from "@/components/MapPicker";
import RegionSelect from "@/components/checkout/RegionSelect";
import { useT, msg, type Say } from "@/lib/i18n";

const MONTHS = [
  msg("January"),
  msg("February"),
  msg("March"),
  msg("April"),
  msg("May"),
  msg("June"),
  msg("July"),
  msg("August"),
  msg("September"),
  msg("October"),
  msg("November"),
  msg("December"),
];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MAX_DATES = 10;

export const dayOfMonth = (o: { month: number; day: number }, t: Say) => `${o.day} ${t(MONTHS[o.month - 1])}`;

export default function RecipientForm({
  shopSlug,
  person,
  reminders,
  onSave,
  onCancel,
}: {
  shopSlug: string;
  person: SavedRecipient | null;
  // The sentence the customer agrees to; null = this shop sends no reminders.
  reminders: { wording: string } | null;
  onSave: (data: SaveRecipientInput) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(person?.name ?? "");
  const [phone, setPhone] = useState(person?.phone ?? "");
  const [address, setAddress] = useState(person?.address ?? "");
  const [regionId, setRegionId] = useState<number | null>(person?.regionId ?? null);
  const [area, setArea] = useState(person?.area ?? "");
  const [pin, setPin] = useState({ latitude: person?.latitude ?? null, longitude: person?.longitude ?? null });
  const [dates, setDates] = useState<Occasion[]>(person?.occasions ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (at: number, part: Partial<Occasion>) =>
    setDates((all) =>
      all.map((o, i) => {
        if (i !== at) return o;
        const next = { ...o, ...part };
        return { ...next, day: Math.min(next.day, DAYS_IN[next.month - 1]) };
      }),
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({
        name,
        phone,
        address: address.trim() || undefined,
        regionId: regionId ?? undefined,
        area: area.trim() || undefined,
        latitude: pin.latitude ?? undefined,
        longitude: pin.longitude ?? undefined,
        occasions: dates,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save this person"));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-black/10 p-4 space-y-4 mb-4" data-testid="recipient-form">
      <h2 className="font-medium">{person ? t("Edit {name}", { name: person.name }) : t("Add someone")}</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="recipient-name" className="text-sm font-medium block mb-1">{t("Name")}</label>
          <input id="recipient-name" required maxLength={191} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} />
        </div>
        <div>
          <label htmlFor="recipient-phone" className="text-sm font-medium block mb-1">{t("Phone")}</label>
          <input
            id="recipient-phone"
            required
            type="tel"
            inputMode="tel"
            maxLength={20}
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
            className={FIELD_CLASS}
          />
        </div>
      </div>
      <MapPicker
        shopSlug={shopSlug}
        addressQuery={address}
        latitude={pin.latitude}
        longitude={pin.longitude}
        onPick={(coords, found) => {
          setPin(coords);
          if (found) setAddress(found);
        }}
      />
      <div>
        <label htmlFor="recipient-address" className="text-sm font-medium block mb-1">{t("Address (optional)")}</label>
        <textarea
          id="recipient-address"
          rows={2}
          maxLength={500}
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            // The pin is where the driver goes: it must not outlive its address.
            setPin({ latitude: null, longitude: null });
          }}
          className={TEXTAREA_CLASS}
        />
      </div>
      {address.trim() !== "" && (
        <div className="grid sm:grid-cols-2 gap-3">
          <RegionSelect value={regionId} onChange={setRegionId} />
          <div>
            <label htmlFor="recipient-area" className="text-sm font-medium block mb-1">{t("Area (optional)")}</label>
            <input id="recipient-area" maxLength={191} value={area} onChange={(e) => setArea(e.target.value)} className={FIELD_CLASS} />
          </div>
        </div>
      )}

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t("Dates to remember (optional)")}</legend>
        {dates.map((o, i) => (
          <div key={o.id ?? `new-${i}`} className="rounded-lg border border-black/10 p-3 space-y-3">
            <div className="flex items-end gap-2">
              <div className="grow min-w-0">
                <label htmlFor={`date-name-${i}`} className="text-sm block mb-1">{t("What is it?")}</label>
                <input
                  id={`date-name-${i}`}
                  required
                  maxLength={60}
                  placeholder={t("Birthday")}
                  value={o.name}
                  onChange={(e) => change(i, { name: e.target.value })}
                  className={FIELD_CLASS}
                />
              </div>
              <button
                type="button"
                aria-label={o.name ? t("Remove {name}", { name: o.name }) : t("Remove this date")}
                onClick={() => setDates((all) => all.filter((_, x) => x !== i))}
                className="shrink-0 size-10 max-md:size-11 inline-flex items-center justify-center rounded-lg cursor-pointer hover:bg-black/5"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
              <select aria-label={t("Day")} value={o.day} onChange={(e) => change(i, { day: Number(e.target.value) })} className={FIELD_CLASS}>
                {Array.from({ length: DAYS_IN[o.month - 1] }, (_, d) => (
                  <option key={d} value={d + 1}>{d + 1}</option>
                ))}
              </select>
              <select aria-label={t("Month")} value={o.month} onChange={(e) => change(i, { month: Number(e.target.value) })} className={FIELD_CLASS}>
                {MONTHS.map((m, x) => (
                  <option key={m} value={x + 1}>{t(m)}</option>
                ))}
              </select>
            </div>
            {reminders && (
              <div className="space-y-2">
                <label className="flex items-start gap-3 text-sm cursor-pointer max-md:min-h-11">
                  <input
                    type="checkbox"
                    checked={o.remind}
                    onChange={(e) => change(i, { remind: e.target.checked })}
                    className="mt-0.5 size-4 shrink-0 cursor-pointer accent-accent"
                  />
                  <span>{reminders.wording}</span>
                </label>
                {o.remind && (
                  <select
                    aria-label={t("When to remind me")}
                    value={o.remindDaysBefore}
                    onChange={(e) => change(i, { remindDaysBefore: Number(e.target.value) })}
                    className={FIELD_CLASS}
                  >
                    <option value={3}>{t("3 days before")}</option>
                    <option value={7}>{t("A week before")}</option>
                    <option value={14}>{t("2 weeks before")}</option>
                  </select>
                )}
              </div>
            )}
          </div>
        ))}
        {dates.length < MAX_DATES && (
          <button
            type="button"
            onClick={() => setDates((all) => [...all, { name: "", month: 1, day: 1, remind: false, remindDaysBefore: 7 }])}
            className={`h-10 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer inline-flex items-center gap-2 ${BUTTON_OUTLINE_CLASS}`}
          >
            <Plus className="size-4" aria-hidden="true" /> {t("Add a date")}
          </button>
        )}
      </fieldset>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={BUTTON_PRIMARY_CLASS}>
          {saving ? t("Saving…") : t("Save")}
        </button>
        <button type="button" onClick={onCancel} className={`h-10 max-md:h-11 px-4 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}>
          {t("Cancel")}
        </button>
      </div>
    </form>
  );
}
