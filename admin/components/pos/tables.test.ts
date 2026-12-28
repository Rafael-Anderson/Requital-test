import { describe, expect, it } from "vitest";
import { minutesSince, tableState } from "./FloorView";
import { takeBack } from "./SalesList";
import type { Bill } from "@/lib/till";

const bill = (lines: number, paid = 0) => ({ lines: Array(lines).fill({}), paid }) as unknown as Bill;

describe("a table on the plan", () => {
  it("says what happens there, the most urgent first", () => {
    expect(tableState([])).toBe("free");
    expect(tableState([bill(0)])).toBe("seated");
    expect(tableState([bill(0), bill(2)])).toBe("ordered");
    expect(tableState([bill(2), bill(1, 5)])).toBe("part");
  });
  it("says how long, and never less than nothing", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    expect(minutesSince("2026-12-28T11:36:00Z", now)).toBe("24 min");
    expect(minutesSince("2026-12-28T10:55:00Z", now)).toBe("1 h 05");
    expect(minutesSince("2026-12-28T12:00:09Z", now)).toBe("0 min");
    expect(minutesSince(null, now)).toBeNull();
  });
});

describe("giving a set menu back", () => {
  const lines = [
    { id: 1, quantity: 2, returned: 0 },
    { id: 2, quantity: 2, returned: 1, chosen: true },
    { id: 3, quantity: 4, returned: 0, chosen: true },
    { id: 4, quantity: 1, returned: 0 },
  ];
  it("takes what was chosen with it, never more than is left", () => {
    expect(takeBack(lines, {}, 1, 1)).toEqual({ 1: 1, 2: 1, 3: 2 });
    expect(takeBack(lines, {}, 1, 2)).toEqual({ 1: 2, 2: 1, 3: 4 });
    expect(takeBack(lines, { 1: 1, 2: 1, 3: 2 }, 1, 0)).toEqual({ 1: 0, 2: 0, 3: 0 });
  });
  it("leaves the rest alone when only one part comes back", () => {
    expect(takeBack(lines, {}, 3, 1)).toEqual({ 3: 1 });
    expect(takeBack(lines, {}, 4, 1)).toEqual({ 4: 1 });
  });
});
