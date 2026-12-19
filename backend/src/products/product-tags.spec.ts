import { normalizeTagNames } from './product-tags';

describe('normalizeTagNames', () => {
  it('trims, collapses spaces, drops blanks and dedupes case-insensitively', () => {
    expect(normalizeTagNames(['Roses', 'roses', ' ROSES ', 'Gift   box', '', '  ', 'gift box'])).toEqual([
      'Roses',
      'Gift box',
    ]);
  });
});
