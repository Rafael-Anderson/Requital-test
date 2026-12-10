import type { Shop } from "./types";

// Tabby's "pay in 4" banner (the TabbyPromo snippet). Everything here follows
// Tabby's on-site messaging docs,
// https://docs.tabby.ai/pay-in-4-custom-integration/on-site-messaging :
//   <script src="https://checkout.tabby.ai/tabby-promo.js"></script>
//   new TabbyPromo({ selector, currency: 'AED' | 'SAR', price: '2000.00',
//     lang: 'en' | 'ar', source: 'product' | 'cart', shouldInheritBg,
//     publicKey, merchantCode })
// Only the PUBLIC key and merchant code ever reach the browser ("never expose
// the Secret Key in frontend code"); the backend never sends anything else.

export const TABBY_PROMO_SCRIPT_SRC = "https://checkout.tabby.ai/tabby-promo.js";

// Tabby supports exactly these two currencies for the snippet.
export const TABBY_PROMO_CURRENCIES = ["AED", "SAR"] as const;

export type TabbyPromoSource = "product" | "cart";

export interface TabbyPromoConfig {
  selector: string;
  currency: string;
  price: string;
  lang: "en" | "ar";
  source: TabbyPromoSource;
  shouldInheritBg: boolean;
  publicKey: string;
  merchantCode: string;
}

// The container id. Never "TabbyPromo" or "TabbyCard": an element id becomes a
// window property and would shadow Tabby's own constructor (the docs' warning:
// the snippet then silently does not render).
export function tabbyPromoContainerId(source: TabbyPromoSource): string {
  return `tabby-promo-banner-${source}`;
}

// "ar" when the page is Arabic, else "en" (the only two Tabby accepts).
export function tabbyLang(htmlLang: string | null | undefined): "en" | "ar" {
  return (htmlLang ?? "").trim().toLowerCase().startsWith("ar") ? "ar" : "en";
}

// Two decimal places, as Tabby asks for AED and SAR. Null for anything that is
// not a finite positive amount (no banner for a free or unknown price).
export function tabbyPrice(amount: number | string | null | undefined): string | null {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
}

type ShopTabbyFields = Pick<
  Shop,
  "currency" | "tabbyPublicKey" | "tabbyMerchantCode" | "tabbyPromoOnProduct" | "tabbyPromoOnCart"
>;

// The exact TabbyPromo config for this shop, page and amount, or null when the
// banner must not show: Tabby off or not configured (the backend sends no key
// then), the merchant's switch for this page off, a currency Tabby does not
// support, or no usable price.
export function tabbyPromoConfig(
  shop: ShopTabbyFields | null | undefined,
  opts: { source: TabbyPromoSource; amount: number | string | null | undefined; lang?: string | null },
): TabbyPromoConfig | null {
  if (!shop) return null;
  const publicKey = shop.tabbyPublicKey?.trim();
  const merchantCode = shop.tabbyMerchantCode?.trim();
  if (!publicKey || !merchantCode) return null;
  const enabled = opts.source === "product" ? shop.tabbyPromoOnProduct : shop.tabbyPromoOnCart;
  if (enabled !== true) return null;
  const currency = (shop.currency ?? "").trim().toUpperCase();
  if (!(TABBY_PROMO_CURRENCIES as readonly string[]).includes(currency)) return null;
  const price = tabbyPrice(opts.amount);
  if (price === null) return null;
  return {
    selector: `#${tabbyPromoContainerId(opts.source)}`,
    currency,
    price,
    lang: tabbyLang(opts.lang),
    source: opts.source,
    // Inherit the page background; text and link colours come from the CSS
    // variables --snippetTextColor / --snippetLinkTextColor (TabbyPromoBanner).
    shouldInheritBg: true,
    publicKey,
    merchantCode,
  };
}
