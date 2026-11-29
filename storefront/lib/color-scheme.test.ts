import { describe, expect, it } from "vitest";
import { colorSchemeFor } from "./theme-css-vars";

describe("colorSchemeFor", () => {
  it("is dark on a dark page background", () => {
    expect(colorSchemeFor("#111418")).toBe("dark");
    expect(colorSchemeFor("#000")).toBe("dark");
  });
  it("is light on a light background", () => {
    expect(colorSchemeFor("#ffffff")).toBe("light");
    expect(colorSchemeFor("#f6f3ec")).toBe("light");
  });
  it("keeps the light default for anything that is not a hex colour", () => {
    expect(colorSchemeFor(undefined)).toBe("light");
    expect(colorSchemeFor("")).toBe("light");
    expect(colorSchemeFor("red")).toBe("light");
    expect(colorSchemeFor(" #111418 ")).toBe("dark");
  });
});
