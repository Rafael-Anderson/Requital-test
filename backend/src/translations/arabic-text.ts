// One spelling for words that Arabic writers spell in more than one way, so a search
// for "وردة" finds "ورده" and "أحمر" finds "احمر". Used on both sides of a search, never shown.
export function foldArabic(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '') // vowel marks, tatweel
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // alef with hamza or madda
    .replace(/\u0649|\u06cc/g, '\u064a') // alef maqsura, Persian yeh
    .replace(/\u0629/g, '\u0647') // taa marbuta
    .replace(/\u0624/g, '\u0648') // waw with hamza
    .replace(/\u0626/g, '\u064a') // yeh with hamza
    .replace(/\u0621/g, '') // hamza on its own
    .replace(/\u06a9/g, '\u0643') // Persian kaf
    .replace(/\u06af/g, '\u0643') // gaf, a loanword spelling
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC = /[\u0600-\u06ff]/;

// "الورد" and "ورد": the article is part of the word in Arabic, so it is tried without.
// Empty for a query with no Arabic in it.
export function arabicQueryForms(query: string): string[] {
  const folded = foldArabic(query);
  if (!ARABIC.test(folded)) return [];
  const bare = folded
    .split(' ')
    .map((w) => (/^ال.{2,}/.test(w) ? w.slice(2) : w))
    .join(' ');
  return bare === folded ? [folded] : [folded, bare];
}
