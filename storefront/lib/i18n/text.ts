// Every text a shopper reads goes through t(). The English stands in the code; its Arabic
// stands beside it in i18n/shopper-arabic.json at the repo root, where a native speaker
// checks it. lib/i18n/texts.test.ts fails when one is missing. The rules of the format are
// mirrored by hand in backend/src/common/shopper-text.ts.
//
// This file holds no Arabic: an English shopper never downloads it. ArabicTexts.tsx (pages)
// and server.ts (page titles) hand it over with useArabic().
import type { Language } from "./address";

export type Params = Record<string, string | number>;
export type Say = (english: string, params?: Params) => string;
export type ArabicTexts = Record<string, string | Record<string, string>>;

let arabic: ArabicTexts = {};
let starter: Record<string, string> = {};
export function giveArabic(texts: ArabicTexts, themeTexts: Record<string, string>) {
  arabic = texts;
  starter = themeTexts;
}
export const starterArabic = (english: string): string | undefined =>
  Object.hasOwn(starter, english) ? starter[english] : undefined;

// Marks a text that is stored first and said later, so the check finds it.
export const msg = (english: string) => english;

// Keeps a price, a phone number or an English name in its own reading order inside Arabic.
export const isolate = (value: string) => `\u2068${value}\u2069`;

// "Home||address": the part after || only tells two meanings of one English word apart.
// A {name} without a value stays, for rich().
const fill = (text: string, params: Params | undefined, own: boolean) =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params?.[name];
    if (value === undefined) return whole;
    return own ? isolate(String(value)) : String(value);
  });

export const inEnglish: Say = (english, params) => fill(english.split("||")[0], params, false);

const plural = new Intl.PluralRules("ar");

export const inArabic: Say = (english, params) => {
  const found = Object.hasOwn(arabic, english) ? arabic[english] : undefined;
  if (found === undefined) return inEnglish(english, params);
  const text = typeof found === "string" ? found : (found[plural.select(Number(params?.n ?? 0))] ?? found.other);
  return fill(text, params, true);
};

export const say = (language: Language): Say => (language === "ar" ? inArabic : inEnglish);

// tn(n, "1 item", "{n} items", t): English has two forms, Arabic up to six.
export function tn(n: number, one: string, many: string, t: Say, params?: Params): string {
  if (t === inEnglish && n === 1) return inEnglish(one, { n, ...params });
  return t(many, { n, ...params });
}

// "10:00 AM - 11:00 AM" is the name of a slot in the database; only its look changes.
export function slotText(slot: string, language: Language): string {
  if (language !== "ar") return slot;
  return slot.replace(/\bAM\b/gi, "ص").replace(/\bPM\b/gi, "م");
}

/** Between two things in a row. */
export const comma = (language: Language) => (language === "ar" ? "، " : ", ");

// Arabic month and day names, always with the digits 0 to 9.
export const localeFor = (language: Language, english = "en-GB") => (language === "ar" ? "ar-AE-u-nu-latn" : english);

// The language of the page in this browser tab, for code outside components (lib/api.ts).
// Never set on the server, where one process answers in both languages at once.
let pageLanguage: Language = "en";
export function setPageLanguage(language: Language) {
  if (typeof window !== "undefined") pageLanguage = language;
}
export const getPageLanguage = () => pageLanguage;

// A message the server answered with, in the language of the page. Looked up as it is, then
// among the ones with a value in them ("Maximum {n} per order"). Unknown: as it came.
let shapes: { shape: RegExp; names: string[]; english: string }[] | null = null;
export function serverText(message: string): string {
  if (pageLanguage !== "ar") return message;
  if (Object.hasOwn(arabic, message)) return inArabic(message);
  shapes ??= Object.keys(arabic)
    .filter((english) => english.includes("{"))
    // The most words first: "Maximum {n} per order" also fits "Maximum 50 different items per order".
    .sort((a, b) => b.replace(/\{\w+\}/g, "").length - a.replace(/\{\w+\}/g, "").length)
    .map((english) => {
      const names: string[] = [];
      const shape = english
        .split(/\{(\w+)\}/)
        .map((piece, i) => (i % 2 ? (names.push(piece), "(.+?)") : piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("");
      return { shape: new RegExp(`^${shape}$`), names, english };
    });
  for (const { shape, names, english } of shapes) {
    const hit = shape.exec(message);
    if (hit) return inArabic(english, Object.fromEntries(names.map((name, i) => [name, hit[i + 1]])));
  }
  return message;
}
