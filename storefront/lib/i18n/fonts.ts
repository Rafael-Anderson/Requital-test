import type { Language } from "./address";

// The Arabic letters beside each Latin font. A theme names a Latin font; on an Arabic page
// the one here is added behind it, so prices, numbers and English names keep the theme's
// own look and only the Arabic letters come from this list. The files are in
// app/fonts/arabic and load only on an Arabic page (arabic.css).
//   Readex Pro    even and modern, beside Inter and the other plain fonts
//   Tajawal       light and open, beside the rounder ones
//   El Messiri    soft and drawn, beside Fraunces and handwriting
//   Markazi Text  a book face, beside the classic serifs
//   Cairo         black, beside the heavy display fonts
const BESIDE: Record<string, string> = {
  fraunces: "El Messiri",
  caveat: "El Messiri",
  "archivo black": "Cairo",
  poppins: "Tajawal",
  lato: "Tajawal",
  "nunito sans": "Tajawal",
  nunito: "Tajawal",
  quicksand: "Tajawal",
};
const SERIF = /serif|garamond|playfair|lora|merriweather|bodoni|baskerville|crimson|caslon|libre|spectral|marcellus|cinzel/i;
const HAND = /script|dancing|vibes|pacifico|satisfy|parisienne|sacramento|hand/i;

export function arabicFontBeside(latin: string): string {
  const name = latin.trim().toLowerCase();
  return BESIDE[name] ?? (HAND.test(name) ? "El Messiri" : SERIF.test(name) && !/sans/i.test(name) ? "Markazi Text" : "Readex Pro");
}

export function fontStack(latin: string, language: Language): string {
  return language === "ar" ? `"${latin}", "${arabicFontBeside(latin)}", sans-serif` : `"${latin}", sans-serif`;
}
