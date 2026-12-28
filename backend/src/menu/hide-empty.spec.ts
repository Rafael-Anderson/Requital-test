import { menuCollectionIds, withoutEmpty } from './hide-empty';

const link = (id: number) => ({
  type: 'LINK',
  collectionId: id,
  collections: [],
  columns: [],
});
const dropdown = (...ids: number[]) => ({
  type: 'DROPDOWN',
  collectionId: null,
  collections: ids.map((collectionId) => ({ collectionId })),
  columns: [],
});
const mega = (...columns: (number | null)[][]) => ({
  type: 'MEGA',
  collectionId: null,
  collections: [],
  columns: columns.map((ids) => ({
    links: ids.map((id) => ({ collection: id ? { id } : null })),
  })),
});

describe('hiding menu links to empty collections', () => {
  it('knows every collection a menu opens, once', () => {
    expect(
      menuCollectionIds([link(1), dropdown(1, 2), mega([3, null], [2])]),
    ).toEqual([1, 2, 3]);
  });

  it('takes out the empty ones, and what is left with no link', () => {
    const menu = [
      link(1),
      link(2),
      dropdown(1, 2),
      dropdown(2),
      mega([1, 2, null], [2]),
      mega([2]),
    ];
    expect(withoutEmpty(menu, new Set([2]))).toEqual([
      link(1),
      dropdown(1),
      mega([1, null]),
    ]);
  });

  it('keeps a menu whole when nothing would be left', () => {
    const menu = [link(1), dropdown(2)];
    expect(withoutEmpty(menu, new Set([1, 2]))).toBe(menu);
  });
});
