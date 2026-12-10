"use client";

// Tabby's "pay in 4" banner (TabbyPromo), per
// https://docs.tabby.ai/pay-in-4-custom-integration/on-site-messaging .
// - The script is loaded once (next/script dedupes by src, afterInteractive, so
//   it never blocks first paint) and the banner is (re)initialised on every
//   mount (so a client-side navigation to another page re-renders it; onReady
//   fires on each mount) and whenever the price or config changes, each time
//   into a brand-new container element so renders never stack.
// - Space is reserved while it loads, so the page does not shift.
// - If the script cannot load or Tabby throws, nothing is shown: no empty box.
// - Only the public key and merchant code are used here (never a secret).
import Script from "next/script";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import {
  TABBY_PROMO_SCRIPT_SRC,
  tabbyPromoConfig,
  tabbyPromoContainerId,
  type TabbyPromoConfig,
  type TabbyPromoSource,
} from "@/lib/tabby-promo";
import type { Shop } from "@/lib/types";

declare global {
  interface Window {
    TabbyPromo?: new (config: TabbyPromoConfig) => unknown;
  }
}

const TABBY_COLOURS = {
  "--snippetTextColor": "var(--foreground)",
  "--snippetLinkTextColor": "var(--color-accent-text, currentColor)",
} as CSSProperties;

// Once the script failed to load in this page session, later mounts render
// nothing instead of a reserved box that will never fill.
let scriptFailed = false;

export function resetTabbyPromoForTests() {
  scriptFailed = false;
}

type ShopFields = Pick<
  Shop,
  "currency" | "tabbyPublicKey" | "tabbyMerchantCode" | "tabbyPromoOnProduct" | "tabbyPromoOnCart"
>;

export default function TabbyPromoBanner({
  shop,
  source,
  amount,
  className = "",
}: {
  shop: ShopFields | null | undefined;
  source: TabbyPromoSource;
  amount: number | string | null | undefined;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Already loaded on an earlier page of this visit (client-side navigation).
  const [ready, setReady] = useState(() => typeof window !== "undefined" && typeof window.TabbyPromo === "function");
  const [failed, setFailed] = useState(scriptFailed);
  // lang comes from the page itself (<html lang>); it only feeds Tabby's config,
  // never the server-rendered markup.
  const [lang] = useState<string | null>(() => (typeof document !== "undefined" ? document.documentElement.lang : null));

  const config = tabbyPromoConfig(shop, { source, amount, lang });
  // A stable string so the effect re-runs only when something Tabby sees changed.
  const configKey = config ? JSON.stringify(config) : "";

  useEffect(() => {
    if (!ready || !configKey || failed) return;
    const wrap = containerRef.current;
    const Ctor = window.TabbyPromo;
    if (!wrap || typeof Ctor !== "function") return;
    // A FRESH element for every render: emptying the one Tabby already rendered
    // into (innerHTML = "") leaves it blank on the next init (measured: 0px tall
    // after a price change), while a new node with the same id re-renders.
    const target = document.createElement("div");
    target.id = tabbyPromoContainerId(source);
    wrap.replaceChildren(target);
    try {
      new Ctor(JSON.parse(configKey) as TabbyPromoConfig);
    } catch {
      queueMicrotask(() => setFailed(true));
    }
  }, [ready, configKey, failed, source]);

  if (!config || failed) return null;

  return (
    <>
      <Script
        src={TABBY_PROMO_SCRIPT_SRC}
        strategy="afterInteractive"
        onReady={() => setReady(true)}
        onError={() => {
          scriptFailed = true;
          setFailed(true);
        }}
      />
      <div
        ref={containerRef}
        data-testid="tabby-promo-banner"
        data-tabby-source={source}
        // Reserved height so nothing below moves when the banner arrives
        // (measured: 107px tall at a 288px-wide column, 89px at 358px, 72px at
        // 596px).
        className={`w-full max-w-full min-h-[108px] min-[360px]:min-h-[90px] sm:min-h-[72px] ${className}`}
        // With shouldInheritBg: true Tabby reads its text and link colours from
        // these two variables (Tabby's on-site messaging docs).
        style={TABBY_COLOURS}
      />
    </>
  );
}
