import { THEME_TEXTS } from '../common/arabic.generated';
import { answerClaim, STARTER_CLAIMS, starterClaims } from './starter-claims';
import { THEME_TEMPLATES } from './templates';
import type { ThemeConfig } from './theme-config.types';

const block = (id: string, type: string, settings: object, visible = true) => ({
  id,
  type,
  visible,
  order: 0,
  settings,
});
const theme = (): ThemeConfig =>
  ({
    globalSettings: {},
    header: { settings: {}, blocks: [] },
    footer: { settings: {}, blocks: [] },
    sections: [
      {
        id: 'bar',
        type: 'announcement_bar',
        visible: true,
        order: 0,
        settings: {},
        blocks: [
          block('a', 'announcement', {
            text: '<p>Free gift wrap on every order</p>',
          }),
        ],
      },
      {
        id: 'trust',
        type: 'trust_bar',
        visible: true,
        order: 1,
        settings: {},
        blocks: [
          block('b', 'trust_item', { text: 'Thousands of 5-star gifts' }),
          block('c', 'trust_item', { text: 'Next-day delivery' }, false),
          block('d', 'trust_item', { text: 'Next-day delivery in Ajman' }),
          block('e', 'rating_badge', { label: '2,000+ reviews' }),
        ],
      },
    ],
  }) as unknown as ThemeConfig;

describe('old template promises', () => {
  it('finds what a shopper sees, word for word, and nothing the owner changed', () => {
    expect(starterClaims(theme())).toEqual([
      {
        id: 'a',
        text: 'Free gift wrap on every order',
        where: 'announcement bar',
      },
      { id: 'b', text: 'Thousands of 5-star gifts', where: 'trust bar' },
    ]);
    expect(starterClaims(null)).toEqual([]);
  });

  it('removes one, and hides a section that has nothing left to say', () => {
    const before = theme();
    const next = answerClaim(before, 'a', 'remove')!;
    expect(starterClaims(next).map((c) => c.id)).toEqual(['b']);
    expect(next.sections.map((s) => s.visible)).toEqual([false, true]);
    expect(next.sections[1]).toEqual(before.sections[1]);
    expect(before).toEqual(theme());
  });

  it('keeps one the owner says is true, and never touches another text', () => {
    const next = answerClaim(theme(), 'b', 'keep')!;
    expect(starterClaims(next).map((c) => c.id)).toEqual(['a']);
    expect(next.sections[1].blocks[0].settings.text).toBe(
      'Thousands of 5-star gifts',
    );
    expect(answerClaim(theme(), 'd', 'remove')).toBeNull();
    expect(answerClaim(theme(), 'nope', 'remove')).toBeNull();
  });

  it('no template says one, and each has its Arabic', () => {
    for (const t of Object.values(THEME_TEMPLATES))
      expect(starterClaims(t)).toEqual([]);
    expect(STARTER_CLAIMS.filter((c) => !(c in THEME_TEXTS))).toEqual([]);
  });
});
