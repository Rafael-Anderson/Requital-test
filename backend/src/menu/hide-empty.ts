interface MenuLike {
  type: string;
  collectionId: number | null;
  collections: { collectionId: number }[];
  columns: { links: { collection: { id: number } | null }[] }[];
}

// Every collection a menu opens.
export function menuCollectionIds(menu: MenuLike[]): number[] {
  return [
    ...new Set(
      menu.flatMap((item) => [
        ...(item.collectionId ? [item.collectionId] : []),
        ...item.collections.map((c) => c.collectionId),
        ...item.columns.flatMap((c) =>
          c.links.flatMap((l) => (l.collection ? [l.collection.id] : [])),
        ),
      ]),
    ),
  ];
}

// The menu without links to empty collections, and without an item or column that is
// left with no link. A menu that would lose everything stays whole: an empty menu makes
// the shop front list every collection by itself.
export function withoutEmpty<T extends MenuLike>(
  menu: T[],
  empty: ReadonlySet<number>,
): T[] {
  const kept = menu.flatMap((item): T[] => {
    if (item.type === 'LINK')
      return item.collectionId && empty.has(item.collectionId) ? [] : [item];
    if (item.type === 'DROPDOWN') {
      const collections = item.collections.filter(
        (c) => !empty.has(c.collectionId),
      );
      return collections.length ? [{ ...item, collections }] : [];
    }
    const columns = item.columns
      .map((c) => ({
        ...c,
        links: c.links.filter(
          (l) => !l.collection || !empty.has(l.collection.id),
        ),
      }))
      .filter((c) => c.links.length);
    return columns.length ? [{ ...item, columns }] : [];
  });
  return kept.length ? kept : menu;
}
