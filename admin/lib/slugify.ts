// Arabic letters to a plain Latin spelling, so an Arabic product name still gets a
// readable URL handle ("ورد أحمر" becomes "wrd-ahmr"). Short vowels are not
// written in Arabic, so the result is a consonant skeleton: readable and stable,
// not a linguistic transliteration. Mirror of backend/src/common/slugify.ts; change both together.
const ARABIC_TO_LATIN: Record<string, string> = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'a', ٱ: 'a', ء: '', ؤ: 'u', ئ: 'i',
  ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh',
  ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z',
  ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n',
  ه: 'h', ة: 'a', و: 'w', ي: 'y', ى: 'a', پ: 'p', چ: 'ch', گ: 'g', ڤ: 'v',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

// Lowercase ASCII words joined by single hyphens, or '' when nothing usable is
// left. Latin accents are folded (é to e); Arabic is transliterated; anything
// else (emoji, other scripts) is dropped.
export function slugifyText(input: string): string {
  const folded = String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '') // Latin accents, Arabic harakat, tatweel
    .replace(/[\u0600-\u06ff]/g, (ch) => ARABIC_TO_LATIN[ch] ?? ' ');
  return folded
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200)
    .replace(/-+$/g, '');
}

export function slugify(input: string, fallbackPrefix = 'collection'): string {
  return slugifyText(input) || `${fallbackPrefix}-${Date.now()}`;
}
