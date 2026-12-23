// A table on a phone is a list of cards, one per row (the `[data-cards]` rules in
// globals.css). Each cell needs its column's name beside it, and only the header row
// knows those, so they are copied onto the cells. A cell with no column name is an
// action (Edit, Delete) and sits in the card's last row.
export function labelCells(table: HTMLTableElement) {
  const heads = Array.from(table.tHead?.rows[table.tHead.rows.length - 1]?.cells ?? []);
  if (!heads.length) return;
  const names: string[] = [];
  for (const th of heads) {
    const own = th.dataset.cardLabel ?? (th.textContent ?? "").replace(/[▲▼]/g, "").trim().replace(/^Actions?$/i, "");
    for (let i = 0; i < th.colSpan; i++) names.push(own);
  }
  for (const row of [...Array.from(table.tBodies).flatMap((b) => Array.from(b.rows)), ...Array.from(table.tFoot?.rows ?? [])]) {
    let col = 0;
    for (const cell of Array.from(row.cells)) {
      const name = cell.colSpan > 1 ? null : (names[col] ?? "");
      if (name === null) delete cell.dataset.label;
      else if (cell.dataset.label !== name) cell.dataset.label = name;
      col += cell.colSpan;
    }
  }
}

// Keeps the names right as rows arrive. Returns the clean-up.
export function watchRowCards(el: HTMLElement): () => void {
  const label = () => {
    for (const child of Array.from(el.children)) if (child instanceof HTMLTableElement) labelCells(child);
  };
  label();
  if (typeof MutationObserver === "undefined") return () => {};
  const mo = new MutationObserver(label);
  mo.observe(el, { childList: true, subtree: true, characterData: true });
  return () => mo.disconnect();
}
