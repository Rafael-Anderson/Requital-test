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
        cta: 'Shop',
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
        { type: 'hero', settings: { heading: 'New in', cta: 'Shop', size: 3 } },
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
          settings: { heading: 'وصل حديثاً', cta: 'Shop', size: 3 },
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
});
