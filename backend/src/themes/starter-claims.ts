import type { ThemeBlock, ThemeConfig } from './theme-config.types';

// Promises and facts an earlier version of our templates put in a shop's theme. Nobody
// checked them with the owner, so a shop that still shows one word for word is asked to
// change it or take it off. Never add to the templates again; a text the owner wrote or
// changed is theirs and is not listed.
export const STARTER_CLAIMS = [
  'Same-day delivery',
  'Same-day delivery before 6pm',
  'Fresh flowers, delivered today',
  'Next-day delivery',
  'Nationwide delivery',
  'Free gift wrap on every order',
  'Get 10% off your first order',
  'Freshness guarantee',
  'Happiness guarantee',
  'Every arrangement is made to order in our studio the morning of delivery.',
  'Rated 4.8 / 5',
  '2,000+ reviews',
  'Thousands of 5-star gifts',
  'Trusted by thousands',
  'Established 1985',
  'Traditional florists since 1985',
  'A family business for four decades, serving homes, hotels, and offices across the country.',
];

export interface StarterClaim {
  // The part of the theme that says it: opens in the builder with ?node=.
  id: string;
  text: string;
  // In words: "trust bar".
  where: string;
}

const plain = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    : '';
const CLAIMS = new Map(STARTER_CLAIMS.map((c) => [plain(c), c]));
// `checked` is the owner's own "it is true".
const claimIn = (settings: Record<string, unknown> | undefined) =>
  Object.entries(settings?.checked ? {} : (settings ?? {}))
    .filter(([key]) => /^(text|title|heading|label|content|html)$/.test(key))
    .map(([, v]) => CLAIMS.get(plain(v)))
    .find(Boolean);

// Drawn from the shop's real ratings and approved reviews; the words saved in them are
// not shown.
const NOT_SHOWN = new Set(['rating_badge', 'testimonial']);

// What a shopper can see: hidden sections and parts are left out.
export function starterClaims(config: ThemeConfig | null): StarterClaim[] {
  const found: StarterClaim[] = [];
  const walk = (blocks: ThemeBlock[] | undefined, where: string) => {
    for (const b of blocks ?? []) {
      if (!b.visible || NOT_SHOWN.has(b.type)) continue;
      const text = claimIn(b.settings);
      if (text) found.push({ id: b.id, text, where });
      walk(b.blocks, where);
    }
  };
  const words = (type: string) => type.replace(/_/g, ' ');
  walk(config?.header?.blocks, 'header');
  for (const s of config?.sections ?? [])
    if (s.visible) walk(s.blocks, words(s.type));
  walk(config?.footer?.blocks, 'footer');
  return found;
}

export type ClaimAnswer = 'remove' | 'keep';

// The theme once the owner has answered: without that part, or with it marked as true. A
// section left with nothing to say is hidden, so no empty strip stays behind. Null when
// the part is gone or says something else by now.
export function answerClaim(
  config: ThemeConfig,
  id: string,
  answer: ClaimAnswer,
): ThemeConfig | null {
  let done = false;
  const answered = (blocks: ThemeBlock[] = []): ThemeBlock[] =>
    blocks.flatMap((b) => {
      if (b.id === id && claimIn(b.settings)) {
        done = true;
        return answer === 'remove'
          ? []
          : [{ ...b, settings: { ...b.settings, checked: true } }];
      }
      return [b.blocks ? { ...b, blocks: answered(b.blocks) } : b];
    });
  const next: ThemeConfig = {
    ...config,
    header: { ...config.header, blocks: answered(config.header?.blocks) },
    footer: { ...config.footer, blocks: answered(config.footer?.blocks) },
    sections: config.sections.map((s) => {
      const blocks = answered(s.blocks);
      const emptied =
        blocks.length < s.blocks.length && !blocks.some((b) => b.visible);
      return { ...s, blocks, ...(emptied ? { visible: false } : {}) };
    }),
  };
  return done ? next : null;
}
