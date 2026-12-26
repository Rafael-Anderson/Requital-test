"use client";

import { usePathname } from "next/navigation";
import { Globe } from "lucide-react";
import { useShop } from "@/lib/shop-context";
import { iconStyleProps } from "@/lib/icon-style";
import { LANGUAGE_COOKIE, otherLanguagePath } from "@/lib/i18n/address";
import { useLanguage } from "@/lib/i18n";

const NAME = { ar: "العربية", en: "English" };
const SHORT = { ar: "ع", en: "EN" };
const YEAR = 60 * 60 * 24 * 365;

// The same page in the other language. Each language is named in its own words, so a shopper
// who cannot read this page can still find theirs. A plain link on purpose: the other
// language is another document (its own direction, letters and texts), so it loads as one.
// Renders nothing for a shop that sells in one language.
export default function LanguageSwitch({ row = false, className = "" }: { row?: boolean; className?: string }) {
  const { shop, shopBasePath } = useShop();
  const language = useLanguage();
  const pathname = usePathname();
  if (!shop?.arabic) return null;
  const to = language === "ar" ? "en" : "ar";
  const href = otherLanguagePath(pathname, shopBasePath, to);

  return (
    <a
      href={href}
      lang={to}
      hrefLang={to}
      aria-label={NAME[to]}
      data-language-switch
      data-preview-live
      onClick={(e) => {
        document.cookie = `${LANGUAGE_COOKIE}=${to}; path=/; max-age=${YEAR}; samesite=lax`;
        // What the address carries (a search, a filter, an order code) goes along. Read at the
        // click: the server does not know it, and a code must not be copied into the page.
        e.currentTarget.href = href + window.location.search + window.location.hash;
      }}
      className={
        row
          ? `flex items-center gap-2 py-2 max-md:py-3 text-sm hover:text-accent-text ${className}`
          : `tap flex items-center justify-center h-9 min-w-9 px-2 shrink-0 rounded-full text-sm font-medium hover:bg-mouse-over/10 transition-colors ${className}`
      }
    >
      {row && <Globe className="size-4 shrink-0" {...iconStyleProps(shop.iconStyle, 1.75)} aria-hidden="true" />}
      {row ? (
        NAME[to]
      ) : (
        <>
          <span className="max-sm:hidden">{NAME[to]}</span>
          <span className="sm:hidden" aria-hidden="true">
            {SHORT[to]}
          </span>
        </>
      )}
    </a>
  );
}
