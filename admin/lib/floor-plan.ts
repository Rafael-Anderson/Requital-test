import { PLAN_HEIGHT, PLAN_WIDTH, type PosFloor, type PosTable } from "./pos-types";

type Box = Pick<PosTable, "x" | "y" | "w" | "h">;
export const touches = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (b: Box) => b.x >= 0 && b.y >= 0 && b.x + b.w <= PLAN_WIDTH && b.y + b.h <= PLAN_HEIGHT;
/** May this box stand here, with no other table under it? */
export const fits = (box: Box, others: Box[]) => inside(box) && !others.some((o) => touches(box, o));

/** The first free place, reading the room from its top corner; a cell of air around it if there is room. */
export function freePlace(size: Pick<Box, "w" | "h">, others: Box[]): Box | null {
  for (const air of [1, 0])
    for (let y = 0; y + size.h <= PLAN_HEIGHT; y++)
      for (let x = 0; x + size.w <= PLAN_WIDTH; x++) {
        const box = { x, y, ...size };
        if (fits(box, others) && (!air || !others.some((o) => touches({ x: x - 1, y: y - 1, w: size.w + 2, h: size.h + 2 }, o)))) return box;
      }
  return null;
}

/** The next number nobody has: names are unique in a branch. */
export function nextName(floors: PosFloor[]): string {
  const used = new Set(floors.flatMap((f) => f.tables.map((t) => t.name.trim().toLowerCase())));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

export function planProblem(floors: PosFloor[]): string | null {
  const seen = new Set<string>();
  for (const f of floors) {
    if (!f.name.trim()) return "Give every room a name";
    for (const t of f.tables) {
      const name = t.name.trim().toLowerCase();
      if (!name) return `A table in ${f.name} has no name`;
      if (seen.has(name)) return `Two tables are called ${t.name.trim()}`;
      seen.add(name);
    }
  }
  return null;
}
