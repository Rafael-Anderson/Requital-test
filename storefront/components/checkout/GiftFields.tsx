"use client";

import type { GiftState } from "@/lib/useGift";
import { FIELD_CLASS } from "./checkout-field-styles";
import { useT } from "@/lib/i18n";

const ROW = "flex items-start gap-3 text-sm cursor-pointer max-md:min-h-11 max-md:py-2";
const BOX = "mt-0.5 size-4 shrink-0 accent-accent cursor-pointer";

// One question instead of two boxes: who is it for.
export function GiftToggle({ gift }: { gift: GiftState }) {
  const t = useT();
  return (
    <fieldset>
      <legend className="text-sm font-medium mb-1">{t("Who is this order for?")}</legend>
      <div className="grid sm:grid-cols-2 gap-x-3">
        {([[t("Me"), false], [t("Someone else, as a gift"), true]] as const).map(([label, value]) => (
          <label key={label} className={ROW}>
            <input type="radio" name="checkout-for" checked={gift.isGift === value} onChange={() => gift.setIsGift(value)} className={BOX} />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SavedPeople({ gift }: { gift: GiftState }) {
  const t = useT();
  if (gift.people.length === 0) return null;
  return (
    <div>
      <label htmlFor="checkout-saved-person" className="text-sm font-medium block mb-1">{t("Someone you saved")}</label>
      <select
        id="checkout-saved-person"
        value={gift.recipientId ?? ""}
        onChange={(e) => gift.pick(e.target.value ? Number(e.target.value) : null)}
        className={FIELD_CLASS}
      >
        <option value="">{t("Someone new")}</option>
        {gift.people.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}

export function GiftChoices({ gift, hasReceiver }: { gift: GiftState; hasReceiver: boolean }) {
  const t = useT();
  return (
    <div className="space-y-2" data-testid="gift-choices">
      {gift.theyPay ? (
        <p role="status" className="rounded-lg border border-zinc-200 p-3 text-sm">
          <span className="block font-medium">{t("The person receiving it will be asked to pay.")}</span>
          {t("This shop takes payment at the door only, so they will see the price.")}
        </p>
      ) : (
        <>
          <label className={ROW}>
            <input type="checkbox" checked={gift.hidePrices} onChange={(e) => gift.setHidePrices(e.target.checked)} className={BOX} />
            <span>
              <span className="font-medium">{t("Don't show prices")}</span>
              <span className="block text-zinc-600">{t("The slip in the parcel shows no prices.")}</span>
            </span>
          </label>
          <label className={ROW}>
            <input type="checkbox" checked={gift.hideSender} onChange={(e) => gift.setHideSender(e.target.checked)} className={BOX} />
            <span>
              <span className="font-medium">{t("Don't tell them who it's from")}</span>
              <span className="block text-zinc-600">
                {t("Your name stays off the parcel, and the driver is not given it. Your card message is printed as you write it.")}
              </span>
            </span>
          </label>
          {gift.forOther && <p className="text-sm text-zinc-600">{t("You pay online now, so they are not asked for anything.")}</p>}
        </>
      )}
      {gift.canSave && hasReceiver && (
        <label className={ROW}>
          <input type="checkbox" checked={gift.saveRecipient} onChange={(e) => gift.setSaveRecipient(e.target.checked)} className={BOX} />
          <span>
            <span className="font-medium">{t("Save this person for next time")}</span>
            <span className="block text-zinc-600">{t("Only you can see them, in your account.")}</span>
          </span>
        </label>
      )}
      {hasReceiver && (
        <p className="text-sm text-zinc-600">{t("We use their name and number to deliver this gift, never for marketing.")}</p>
      )}
    </div>
  );
}
