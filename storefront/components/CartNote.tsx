"use client";

import { useId } from "react";
import { MAX_CART_NOTE, useCart } from "@/lib/cart";
import { useShop } from "@/lib/shop-context";
import { useT } from "@/lib/i18n";

// The shopper's note for the shop, kept with the cart until the order is placed.
// Theme setting cart.orderNote; off (and absent) shows nothing.
export default function CartNote({ className = "" }: { className?: string }) {
  const t = useT();
  const { themeConfig } = useShop();
  const { note, setNote } = useCart();
  const id = useId();
  if (themeConfig?.globalSettings.cart?.orderNote !== true) return null;
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium mb-1">
        {t("Note for the shop (optional)")}
      </label>
      <textarea
        id={id}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={MAX_CART_NOTE}
        rows={2}
        className="w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-base md:text-sm outline-none focus:border-accent transition-colors"
      />
    </div>
  );
}
