import {
  assertSitemapSchema,
  parseXml,
} from '../../test/helpers/sitemap-schema';
import {
  escapeXml,
  inBothLanguages,
  indexXml,
  pathSegment,
  splitEntries,
  urlsetXml,
  type SitemapEntry,
} from './sitemap-xml';

describe('sitemap XML', () => {
  it('escapes the five XML special characters', () => {
    expect(escapeXml(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&apos;f');
  });

  it('percent-encodes a path segment', () => {
    expect(pathSegment('rose & lily/<x>')).toBe('rose%20%26%20lily%2F%3Cx%3E');
    expect(pathSegment(42)).toBe('42');
  });

  it('builds a urlset that matches the schema, with lastmod and image only when given', () => {
    const xml = urlsetXml([
      { loc: 'https://a.requital.io/' },
      {
        loc: 'https://a.requital.io/policies/terms',
        lastmod: '2026-12-01T10:00:00.000Z',
      },
      {
        loc: 'https://a.requital.io/products/x?a=1&b=2',
        image: 'https://cdn.example.com/i.jpg?w=1&h=2',
      },
    ]);
    const out = assertSitemapSchema(xml);
    expect(out.kind).toBe('urlset');
    expect(out.locs).toEqual([
      'https://a.requital.io/',
      'https://a.requital.io/policies/terms',
      'https://a.requital.io/products/x?a=1&b=2',
    ]);
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    expect(xml.match(/<image:image>/g)).toHaveLength(1);
    expect(xml).toContain('x?a=1&amp;b=2');
  });

  it('builds an index that matches the schema', () => {
    const out = assertSitemapSchema(
      indexXml(['https://a.requital.io/sitemap-pages.xml']),
    );
    expect(out).toEqual({
      kind: 'sitemapindex',
      locs: ['https://a.requital.io/sitemap-pages.xml'],
    });
  });

  it('the checker rejects a raw ampersand and an unbalanced tag', () => {
    expect(() =>
      parseXml('<?xml version="1.0" encoding="UTF-8"?>\n<a>x & y</a>'),
    ).toThrow();
    expect(() =>
      parseXml('<?xml version="1.0" encoding="UTF-8"?>\n<a><b></a>'),
    ).toThrow();
  });

  const many = (n: number): SitemapEntry[] =>
    Array.from({ length: n }, (_, i) => ({
      loc: `https://a.requital.io/products/p${i}`,
    }));

  it('splits by URL count, keeping order, and gives no file for no entries', () => {
    const parts = splitEntries(many(7), 3);
    expect(parts.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(parts.flat().map((e) => e.loc)).toEqual(many(7).map((e) => e.loc));
    expect(splitEntries([], 3)).toEqual([]);
  });

  it('splits by byte size, every file within the limit', () => {
    const entries = many(20);
    const maxBytes = 600;
    const parts = splitEntries(entries, 50_000, maxBytes);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts)
      expect(Buffer.byteLength(urlsetXml(p))).toBeLessThanOrEqual(maxBytes);
    expect(parts.flat()).toHaveLength(20);
  });
});

describe('inBothLanguages', () => {
  it('lists each page in both languages, each naming the other', () => {
    const xml = urlsetXml(
      inBothLanguages(
        'https://a.test',
        [{ loc: 'https://a.test/' }, { loc: 'https://a.test/products/rose' }],
        'ar',
      ),
    );
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml).toContain('<loc>https://a.test/ar</loc>');
    expect(xml).toContain('<loc>https://a.test/ar/products/rose</loc>');
    expect(xml).toContain(
      'hreflang="x-default" href="https://a.test/ar/products/rose"',
    );
    expect(xml.match(/<url>/g)).toHaveLength(4);
  });

  it('leaves a shop in English only as it was', () => {
    expect(urlsetXml([{ loc: 'https://a.test/' }])).not.toContain('xhtml');
  });
});
