// Just enough of the phone's own database for tests: a few rows, in memory. One database
// for the whole file, like a phone; each call empties it.
const stores: Record<string, Map<number, object>> = { steps: new Map(), notices: new Map() };
export function fakeIndexedDb() {
  Object.values(stores).forEach((s) => s.clear());
  let id = 0;
  const later = (run: () => void) => void Promise.resolve().then(run);
  const answer = <T>(result: T) => {
    const ask: { result: T; onsuccess?: () => void } = { result };
    later(() => ask.onsuccess?.());
    return ask;
  };
  const store = (name: string) => ({
    add: (row: object) => {
      stores[name].set(++id, { ...row, id });
      return answer(id);
    },
    delete: (key: number) => answer(stores[name].delete(key)),
    getAll: () => answer([...stores[name].values()]),
  });
  const db = {
    transaction: (name: string) => {
      const tx: { objectStore: typeof store; oncomplete?: () => void } = { objectStore: () => store(name) };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open: () => answer(db) } });
  return stores;
}
