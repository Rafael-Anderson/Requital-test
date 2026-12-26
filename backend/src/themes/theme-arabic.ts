import { THEME_TEXTS } from '../common/arabic.generated';
import type { ThemeConfig } from './theme-config.types';

// The owner's Arabic for a theme lives inside the theme, beside the English it belongs to:
//   { "text": "New in", "ar": { "text": "..." } }
// so it is saved, published and rolled back with it. A visitor reading English never
// receives it; one reading Arabic gets it in place of the English. A text without Arabic,
// or with an empty one, stays English, unless it is still a text our template came with.
// storefront/lib/i18n/theme.ts is the same rule for the builder's live preview.
type Json = unknown;

const starterArabic = (english: string): string | undefined =>
  Object.hasOwn(THEME_TEXTS, english) ? THEME_TEXTS[english] : undefined;

// Words a template started with and the owner never touched are ours, so their Arabic is too.
const ours = (english: Json): Json =>
  typeof english === 'string' ? (starterArabic(english) ?? english) : english;

const textOver = (english: Json, arabic: Json): Json => {
  if (typeof arabic === 'string')
    return arabic.trim() && typeof english !== 'object'
      ? arabic
      : ours(english);
  if (Array.isArray(english) && Array.isArray(arabic))
    return english.map((e, i) => textOver(e, arabic[i]));
  return ours(english);
};

export function themeIn(value: Json, arabic: boolean): Json {
  if (Array.isArray(value)) return value.map((v) => themeIn(v, arabic));
  if (!value || typeof value !== 'object') return arabic ? ours(value) : value;
  const { ar, ...rest } = value as Record<string, Json>;
  const words = ar && typeof ar === 'object' ? (ar as object) : {};
  return Object.fromEntries(
    Object.entries(rest).map(([key, v]) => [
      key,
      arabic && key in words
        ? textOver(v, (words as Record<string, Json>)[key])
        : themeIn(v, arabic),
    ]),
  );
}

export const themeConfigIn = (config: ThemeConfig, arabic: boolean) =>
  themeIn(config, arabic) as ThemeConfig;
