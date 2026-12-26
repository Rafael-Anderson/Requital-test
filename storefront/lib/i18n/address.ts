// Where a shop's Arabic pages live. English keeps every address it has; Arabic is the
// same path behind /ar. Inside the app the language travels in the [shop] segment
// ("rosie~ar"): proxy.ts puts it there and nothing else may (a shop's name has no "~").
// See docs/reference/arabic.md.

export type Language = "en" | "ar";

const MARK = "~ar";
export const LANGUAGE_COOKIE = "rq_lang";

export function shopParam(shopSlug: string, language: Language): string {
  return language === "ar" ? `${shopSlug}${MARK}` : shopSlug;
}

export function readShopParam(param: string): { shopSlug: string; language: Language } {
  const value = param.includes("%") ? decodeURIComponent(param) : param;
  return value.endsWith(MARK)
    ? { shopSlug: value.slice(0, -MARK.length), language: "ar" }
    : { shopSlug: param, language: "en" };
}

// "/ar/products/rose" -> "/products/rose", "/ar" -> "/", anything else -> null.
export function behindArabic(pathname: string): string | null {
  if (pathname === "/ar") return "/";
  return pathname.startsWith("/ar/") ? pathname.slice(3) : null;
}

export function inLanguage(path: string, language: Language): string {
  if (language === "en") return path;
  return path === "/" ? "/ar" : `/ar${path}`;
}

// What stands before every link on the page: "" or "/ar" on a shop's own address,
// "/<shop>" or "/<shop>/ar" on a developer's machine.
export function basePathOf(pathname: string, shopSlug: string, language: Language): string {
  const own = pathname === `/${shopSlug}` || pathname.startsWith(`/${shopSlug}/`) ? `/${shopSlug}` : "";
  return language === "ar" ? `${own}/ar` : own;
}

// The same page in the other language.
export function otherLanguagePath(pathname: string, basePath: string, to: Language): string {
  const rest = pathname === basePath ? "" : pathname.slice(basePath.length);
  const own = basePath.replace(/\/ar$/, "");
  return `${own}${to === "ar" ? "/ar" : ""}${rest === "/" ? "" : rest}` || "/";
}

// A crawler is never moved to another language: it finds both through hreflang.
const CRAWLER = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|lighthouse/i;

// The language the home page opens in: what the visitor chose, else what the shop put first.
export function homeLanguage(input: { chosen: string | undefined; arabicFirst: boolean; userAgent: string | null }): Language {
  if (CRAWLER.test(input.userAgent ?? "")) return "en";
  if (input.chosen === "ar" || input.chosen === "en") return input.chosen;
  return input.arabicFirst ? "ar" : "en";
}
