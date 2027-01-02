import { describe, expect, it } from "vitest";
import { lastOf, monthsBack, pastedAmounts, periodOf } from "./books";

describe("the days of a period", () => {
  it("starts and ends on real days, over the end of a year and in a leap year", () => {
    expect(periodOf("month", "2027-01-02")).toEqual({ from: "2027-01-01", to: "2027-01-02" });
    expect(periodOf("last", "2027-01-02")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodOf("quarter", "2027-01-02")).toEqual({ from: "2026-11-01", to: "2027-01-02" });
    expect(periodOf("year", "2027-03-05")).toEqual({ from: "2027-01-01", to: "2027-03-05" });
    expect(lastOf("2028-02")).toBe("2028-02-29");
    expect(monthsBack("2027-01", 13)).toBe("2025-12");
  });
});

describe("a list pasted from a spreadsheet", () => {
  it("takes the last number of a line as the amount, and keeps what it cannot read", () => {
    const { rows, bad } = pastedAmounts('Flower Market LLC\t1,250.00\n"Green Farm",300\nStudio 54 99.5 AED\n\nNo amount here\n120');
    expect(rows).toEqual([
      { name: "Flower Market LLC", amount: 1250 },
      { name: "Green Farm", amount: 300 },
      { name: "Studio 54", amount: 99.5 },
    ]);
    expect(bad).toEqual(["No amount here", "120"]);
  });
});
