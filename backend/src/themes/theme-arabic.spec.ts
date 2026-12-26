import { THEME_TEXTS } from '../common/arabic.generated';
import { THEME_TEMPLATES } from './templates';
import { themeIn } from './theme-arabic';

const theme = {
  header: {
    announcement: {
      messages: ['Free delivery', 'Open late'],
      ar: { messages: ['توصيل مجاني', ''] },
    },
  },
  sections: [
    {
      type: 'hero',
      settings: {
        heading: 'New in',
        cta: 'See all',
        size: 3,
        ar: { heading: 'وصل حديثاً', cta: ' ' },
      },
    },
    {
      type: 'tabs',
      settings: { tabs: [{ id: 'a', label: 'Roses', ar: { label: 'ورد' } }] },
    },
  ],
};

describe('a theme in two languages', () => {
  it('gives an English visitor no trace of the Arabic', () => {
    const out = themeIn(theme, false);
    expect(JSON.stringify(out)).not.toMatch(/"ar"|[\u0600-\u06ff]/);
    expect(out).toEqual({
      header: { announcement: { messages: ['Free delivery', 'Open late'] } },
      sections: [
        { type: 'hero', settings: { heading: 'New in', cta: 'See all', size: 3 } },
        { type: 'tabs', settings: { tabs: [{ id: 'a', label: 'Roses' }] } },
      ],
    });
  });

  it('puts the Arabic in place and keeps English where it is missing', () => {
    expect(themeIn(theme, true)).toEqual({
      header: { announcement: { messages: ['توصيل مجاني', 'Open late'] } },
      sections: [
        {
          type: 'hero',
          settings: { heading: 'وصل حديثاً', cta: 'See all', size: 3 },
        },
        { type: 'tabs', settings: { tabs: [{ id: 'a', label: 'ورد' }] } },
      ],
    });
  });

  it('cannot turn a setting that is not a text into one', () => {
    expect(
      themeIn({ box: { a: 1 }, ar: { box: 'x', other: 'y' } }, true),
    ).toEqual({ box: { a: 1 } });
  });

  it('says the words our templates come with in Arabic until the owner writes their own', () => {
    const section = (settings: object) => themeIn({ settings }, true);
    expect(section({ label: 'Shop now' })).toEqual({
      settings: { label: THEME_TEXTS['Shop now'] },
    });
    expect(section({ label: 'Shop now', ar: { label: 'اطلب ورودك' } })).toEqual(
      { settings: { label: 'اطلب ورودك' } },
    );
    expect(section({ label: 'Shop our roses' })).toEqual({
      settings: { label: 'Shop our roses' },
    });
    expect(themeIn({ label: 'Shop now' }, false)).toEqual({
      label: 'Shop now',
    });
  });

  it('has Arabic for every word our templates come with', () => {
    const words: string[] = [];
    const walk = (value: unknown, key: string) => {
      if (Array.isArray(value)) value.forEach((v) => walk(v, key));
      else if (value && typeof value === 'object')
        Object.entries(value).forEach(([k, v]) => walk(v, k));
      else if (
        typeof value === 'string' &&
        value &&
        /^(text|label|title)$/.test(key)
      )
        if (!/^#[0-9a-f]{3,8}$/i.test(value)) words.push(value);
    };
    walk(THEME_TEMPLATES, '');
    expect(words.length).toBeGreaterThan(20);
    expect(words.filter((w) => !(w in THEME_TEXTS))).toEqual([]);
  });
});
