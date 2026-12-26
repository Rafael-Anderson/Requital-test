"use client";

import { useState } from "react";
import { useShop } from "@/lib/shop-context";
import { useT } from "@/lib/i18n";

// The driver's delivery photo, for whoever holds the order's own secure link. It
// is read through the API with that token (never a public file address) and is not
// cached, so once the shop hides or deletes it the image fails and the whole
// block goes away. The address carries the token: it must never reach analytics.
export default function DeliveryPhoto({ token, orderNumber, className }: { token: string; orderNumber: number; className: string }) {
  const t = useT();
  const { shopSlug } = useShop();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const src = `/api/public/orders/delivery-photo?${new URLSearchParams({ token, shop: shopSlug })}`;
  return (
    <section className={className} data-testid="delivery-photo">
      <h2 className="mb-3 text-base font-semibold">{t("Delivery photo")}</h2>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={t("Photo taken when order #{orderNumber} was delivered", { orderNumber })}
        referrerPolicy="no-referrer"
        onError={() => setGone(true)}
        className="mx-auto max-h-[32rem] w-full rounded-lg object-contain"
      />
    </section>
  );
}
