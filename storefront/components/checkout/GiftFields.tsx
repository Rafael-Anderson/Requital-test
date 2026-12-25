"use client";

import type { GiftState } from "@/lib/useGift";
import { FIELD_CLASS } from "./checkout-field-styles";

const ROW = "flex items-start gap-3 text-sm cursor-pointer max-md:min-h-11 max-md:py-2";
const BOX = "mt-0.5 size-4 shrink-0 accent-accent cursor-pointer";

export function GiftToggle({ gift }: { gift: GiftState }) {
  return (
    <label className={`${ROW} font-medium`}>
      <input type="checkbox" checked={gift.isGift} onChange={(e) => gift.setIsGift(e.target.checked)} className={BOX} />
      This is a gift
    </label>
  );
}

export function SavedPeople({ gift }: { gift: GiftState }) {
  if (gift.people.length === 0) return null;
  return (
    <div>
      <label htmlFor="checkout-saved-person" className="text-sm font-medium block mb-1">Someone you saved</label>
      <select
        id="checkout-saved-person"
        value={gift.recipientId ?? ""}
        onChange={(e) => gift.pick(e.target.value ? Number(e.target.value) : null)}
        className={FIELD_CLASS}
      >
        <option value="">Someone new</option>
        {gift.people.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}

export function GiftChoices({ gift, hasReceiver }: { gift: GiftState; hasReceiver: boolean }) {
  return (
    <div className="space-y-2" data-testid="gift-choices">
      <label className={`${ROW} ${gift.canHidePrices ? "" : "cursor-not-allowed"}`}>
        <input
          type="checkbox"
          checked={gift.hidePrices}
          disabled={!gift.canHidePrices}
          onChange={(e) => gift.setHidePrices(e.target.checked)}
          className={BOX}
        />
        <span>
          <span className="font-medium">Don&apos;t show prices</span>
          <span className="block text-zinc-600">
            {gift.canHidePrices
              ? "The slip in the parcel shows no prices."
              : "This shop is paid at the door, so the price cannot be hidden."}
          </span>
        </span>
      </label>
      <label className={ROW}>
        <input type="checkbox" checked={gift.hideSender} onChange={(e) => gift.setHideSender(e.target.checked)} className={BOX} />
        <span>
          <span className="font-medium">Don&apos;t tell them who it&apos;s from</span>
          <span className="block text-zinc-600">
            Your name stays off the parcel, and the driver is not given it. Your card message is printed as you write it.
          </span>
        </span>
      </label>
      {gift.canSave && hasReceiver && (
        <label className={ROW}>
          <input type="checkbox" checked={gift.saveRecipient} onChange={(e) => gift.setSaveRecipient(e.target.checked)} className={BOX} />
          <span>
            <span className="font-medium">Save this person for next time</span>
            <span className="block text-zinc-600">Only you can see them, in your account.</span>
          </span>
        </label>
      )}
      {hasReceiver && (
        <p className="text-sm text-zinc-600">We use their name and number to deliver this gift, never for marketing.</p>
      )}
    </div>
  );
}
