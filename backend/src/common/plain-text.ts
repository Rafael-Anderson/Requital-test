// Merchant text (rich-text HTML, or HTML stored escaped as "&lt;span ...&gt;",
// sometimes escaped twice) turned into readable plain text for places that are
// NOT rendered as HTML: meta descriptions, Open Graph/Twitter text, JSON-LD.
//
// Order: decode entities, then strip tags, repeated until nothing changes (at
// most MAX_ROUNDS, enough for double-escaped input), then collapse whitespace.
// The result is plain TEXT and may legitimately contain "<" or "&" (for
// example "5 < 6"); every consumer escapes it on output (React attributes,
// JsonLd's "<" escape). Never pass it to dangerouslySetInnerHTML.
//
// Mirror of storefront/lib/plain-text.ts (the apps share no code; change both).

const MAX_ROUNDS = 3;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  // Built from its code point: the dash is the decoded text, never UI copy.
  mdash: String.fromCodePoint(0x2014),
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  middot: '·',
  times: '×',
  deg: '°',
  shy: '',
  zwnj: '',
  zwj: '',
  lrm: '',
  rlm: '',
};

function codePoint(n: number): string {
  // Out of range, a surrogate or NUL: drop it rather than produce a broken string.
  if (
    !Number.isFinite(n) ||
    n <= 0 ||
    n > 0x10ffff ||
    (n >= 0xd800 && n <= 0xdfff)
  )
    return '';
  return String.fromCodePoint(n);
}

export function decodeEntities(input: string): string {
  return input.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/g,
    (whole, body: string) => {
      if (body[0] === '#') {
        const hex = body[1] === 'x' || body[1] === 'X';
        return codePoint(parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10));
      }
      const named = NAMED[body.toLowerCase()];
      return named === undefined ? whole : named;
    },
  );
}

// A tag is "<" followed by a letter, "/" + letter, or "!" (comments, doctype);
// "5 < 6 > 4" is text, not a tag. Script and style bodies are not text.
export function stripTags(input: string): string {
  return (
    input
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/?[a-zA-Z][^>]*>|<![^>]*>/g, ' ')
      // A tag cut off by an earlier truncation ("...<span style=\"color: rgb(1"):
      // never text, and it has no ">" for the pattern above to end on.
      .replace(/<\/?[a-zA-Z][^<>]*$/, ' ')
  );
}

export function htmlToPlainText(input: string | null | undefined): string {
  if (!input) return '';
  let text = input;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const next = stripTags(decodeEntities(stripTags(text)));
    if (next === text) break;
    text = next;
  }
  return text.replace(/[\s\u00a0\u200b\u2028\u2029]+/g, ' ').trim();
}
