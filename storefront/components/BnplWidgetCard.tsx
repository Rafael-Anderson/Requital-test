"use client";

// The PDP "Buy Now Pay Later!" card for Tamara, under the add-to-cart row.
// Tabby is not here: it has its own banner under the price
// (components/TabbyPromoBanner.tsx), as Tabby's docs advise.
//
// The caller only renders this when the theme's
// globalSettings.productPage.showBnplWidget toggle is on, the product isn't a
// gift card and Tamara's public key is configured; the row also hides when
// the widget script fails to load (never a broken or blank row).
import { useCallback, useState } from "react";
import TamaraWidget from "./TamaraWidget";
import { useT } from "@/lib/i18n";

// TEMPORARY kill switch: the Tamara widget shipped (PR #129) verified only
// via doc-matching + a live-script identifier check (cdn.tamara.co/widget-v2/tamara-widget.js
// does contain tamaraWidgetConfig/tamara-widget/tamara-summary/publicKey),
// never an actual rendered confirmation. Tamara issues sandbox keys
// per-merchant by email/support, no shared public test key exists, so this
// couldn't be visually verified before merge. Forces the card to render
// nothing until a real sandbox key is obtained and the widget is confirmed
// to actually render. Flip back to true once that happens (and allow
// Tamara's hosts in the storefront CSP, next.config.ts).
const TAMARA_WIDGET_ENABLED = false;

export default function BnplWidgetCard({
  tamaraPublicKey,
  price,
}: {
  tamaraPublicKey: string | null;
  price: string;
}) {
  const t = useT();
  const [tamaraFailed, setTamaraFailed] = useState(false);
  // Stable so the widget's own effect does not reload the script on every
  // unrelated parent re-render.
  const onTamaraError = useCallback(() => setTamaraFailed(true), []);

  const showTamara = TAMARA_WIDGET_ENABLED && !!tamaraPublicKey && !tamaraFailed;
  if (!showTamara) return null;

  return (
    <div className="mt-4 theme-round-lg border border-stroke p-4">
      <p className="text-sm font-semibold text-product-name">{t("Buy Now Pay Later!")}</p>
      <div className="mt-2">
        <TamaraWidget publicKey={tamaraPublicKey!} price={price} onLoadError={onTamaraError} />
      </div>
    </div>
  );
}
