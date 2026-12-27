import { requestLanguage, type ShopperLanguage } from './request-language';
import { ARABIC } from './arabic.generated';

// Every text a shopper reads from the backend (emails, the invoice) goes through here.
// The English stands in the code; its Arabic stands beside it in
// i18n/shopper-arabic.json at the repo root, where a native speaker checks it. A test
// fails when one is missing. See docs/reference/arabic.md.

export type Params = Record<string, string | number>;
export type Say = (english: string, params?: Params) => string;

// Marks a text that is stored first and said later, so the check finds it.
export const msg = (english: string) => english;

const FIRST_STRONG = '\u2068';
const POP = '\u2069';

// Keeps a number, a price or an English name in its own reading order inside Arabic.
export const isolate = (value: string) => `${FIRST_STRONG}${value}${POP}`;

// For a subject line and a file name, where some programs draw the marks as boxes.
export const withoutMarks = (text: string) =>
  text.replace(/[\u2066-\u2069]/g, '');

// "Home||address": the part after || only tells two meanings of one English word apart.
const fill = (text: string, params: Params | undefined, arabic: boolean) =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params?.[name];
    if (value === undefined) return whole;
    return arabic ? isolate(String(value)) : String(value);
  });

export const inEnglish: Say = (english, params) =>
  fill(english.split('||')[0], params, false);

const plural = new Intl.PluralRules('ar');

export function say(language: ShopperLanguage | undefined): Say {
  if (language !== 'ar') return inEnglish;
  return (english, params) => {
    const found = ARABIC[english];
    if (found === undefined) return inEnglish(english, params);
    const text =
      typeof found === 'string'
        ? found
        : (found[plural.select(Number(params?.n ?? 0))] ?? found.other);
    return fill(text, params, true);
  };
}

// The language to write to a customer in, when nobody is there to ask. `stored` is what
// the order (or the customer) was in. A shop that turned Arabic off writes English again.
export function languageFor(
  shop: object,
  ...stored: (string | null | undefined)[]
): ShopperLanguage {
  const { arabicEnabled, arabicFirst } = shop as {
    arabicEnabled?: unknown;
    arabicFirst?: unknown;
  };
  if (!Number(arabicEnabled ?? 0)) return 'en';
  const known = stored.find((l) => l === 'ar' || l === 'en');
  if (known) return known as ShopperLanguage;
  return Number(arabicFirst ?? 0) ? 'ar' : 'en';
}

// The language of an email about an order: the one it was placed in, also after the shop
// turned Arabic off. An address in that email still follows languageFor(), because the
// Arabic pages are gone then.
export const orderLanguage = (
  shop: object,
  stored: string | null | undefined,
): ShopperLanguage => (stored === 'ar' ? 'ar' : languageFor(shop, stored));

// The same for an email sent because of what a shopper just did on the site.
export const languageOfRequest = (shop: {
  arabicEnabled?: unknown;
}): ShopperLanguage =>
  Number(shop.arabicEnabled ?? 0) ? requestLanguage() : 'en';

export const localeFor = (language: ShopperLanguage) =>
  language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB';

// "10:00 AM - 11:00 AM" is the name of a slot in the database; only its look changes.
export function slotText(slot: string, language: ShopperLanguage): string {
  if (language !== 'ar') return slot;
  return slot.replace(/\bAM\b/gi, 'ص').replace(/\bPM\b/gi, 'م');
}

// An email body laid out for Arabic. The templates are written left to right; `dir`
// turns every table around, and Arabic letters are joined, so no space between them.
// `swapSides`: false for a template that already chose its sides from the language.
export function layOut(
  language: ShopperLanguage | undefined,
  html: string,
  swapSides = true,
): string {
  if (language !== 'ar') return html;
  const turned = (
    swapSides ? html.replace(/text-align:right/g, 'text-align:left') : html
  )
    .replace(/letter-spacing:[^;"]+;?/g, '')
    .replace(/line-height:1\.5;/g, 'line-height:1.8;')
    .replace(
      /font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif/g,
      "font-family:'Segoe UI',Tahoma,Arial,sans-serif",
    )
    // An amount that starts with its number would otherwise turn round in some cells.
    .replace(
      /-?\d[\d,.]*[ \u00a0][A-Z]{3}\b(?=[^<>]*<)/g,
      '<span dir="ltr">$&</span>',
    );
  return `<div dir="rtl" lang="ar" style="direction:rtl;text-align:right;">${turned}</div>`;
}
