import { describe, expect, it } from "vitest";
import { fits, freePlace, nextName, planProblem } from "./floor-plan";
import type { PosTable } from "./pos-types";

const table = (name: string, x: number, y: number, w = 2, h = 2): PosTable => ({ name, seats: 4, shape: "square", x, y, w, h });

describe("the floor plan", () => {
  it("lets no table stand on another or outside the room", () => {
    expect(fits({ x: 2, y: 0, w: 2, h: 2 }, [table("1", 0, 0)])).toBe(true);
    expect(fits({ x: 1, y: 1, w: 2, h: 2 }, [table("1", 0, 0)])).toBe(false);
    expect(fits({ x: 11, y: 0, w: 2, h: 2 }, [])).toBe(false);
    expect(fits({ x: -1, y: 0, w: 2, h: 2 }, [])).toBe(false);
    expect(fits({ x: 0, y: 39, w: 2, h: 2 }, [])).toBe(false);
  });
  it("puts a new table in the first free place, with some air when there is room", () => {
    expect(freePlace({ w: 2, h: 2 }, [table("1", 0, 0)])).toEqual({ x: 3, y: 0, w: 2, h: 2 });
    const full = [table("1", 0, 0, 12, 40)];
    expect(freePlace({ w: 2, h: 2 }, full)).toBeNull();
    expect(freePlace({ w: 2, h: 2 }, [table("1", 0, 0, 10, 40)])).toEqual({ x: 10, y: 0, w: 2, h: 2 });
  });
  it("numbers tables across rooms and names what is wrong", () => {
    const floors = [{ name: "Inside", tables: [table("1", 0, 0), table("3", 3, 0)] }, { name: "Garden", tables: [table("2", 0, 0)] }];
    expect(nextName(floors)).toBe("4");
    expect(planProblem(floors)).toBeNull();
    expect(planProblem([...floors, { name: "Bar", tables: [table(" 1", 0, 0)] }])).toBe("Two tables are called 1");
    expect(planProblem([{ name: " ", tables: [] }])).toBe("Give every room a name");
  });
});
