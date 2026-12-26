import { ARABIC, THEME_TEXTS } from "./arabic.generated";
import type { Metadata } from "next";
import { NOINDEX_METADATA } from "../noindex";
import { readShopParam, type Language } from "./address";
import { giveArabic, say, type Say } from "./text";

// For server components and page titles only. A client component importing this would send
// every Arabic text to an English shopper; lib/i18n/texts.test.ts checks that none does.
giveArabic(ARABIC, THEME_TEXTS);

export const serverText = (language: Language): Say => say(language);

export const textFor = (shopParam: string): Say => say(readShopParam(shopParam).language);

// The title of a page that search engines stay out of (cart, checkout, account).
export function privatePage(title: string) {
  return async ({ params }: { params: Promise<{ shop: string }> }): Promise<Metadata> => ({
    ...NOINDEX_METADATA,
    title: textFor((await params).shop)(title),
  });
}
