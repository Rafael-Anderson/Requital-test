import { slugify, slugifyText } from './slugify';

describe('slugifyText', () => {
  it.each([
    ['Red Roses Box', 'red-roses-box'],
    ['  Crème brûlée & Co.  ', 'creme-brulee-co'],
    ['ورد أحمر', 'wrd-ahmr'],
    ['باقة ٢٠ وردة', 'baqa-20-wrda'],
    ['Roses ورد', 'roses-wrd'],
    ['🌹🌹', ''],
    ['../../etc/passwd', 'etc-passwd'],
  ])('%s -> %s', (input, expected) => {
    expect(slugifyText(input)).toBe(expected);
  });

  it('always yields an ASCII handle the product DTO accepts', () => {
    for (const s of ['ورد أحمر', 'Ünïcödé', 'a'.repeat(400)]) {
      const out = slugifyText(s);
      expect(out).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(out.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('slugify', () => {
  it('falls back to a prefixed handle when nothing is usable', () => {
    expect(slugify('🌹', 'product')).toMatch(/^product-\d+$/);
  });
});
