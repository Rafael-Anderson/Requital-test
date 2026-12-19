import { describe, expect, it } from "vitest";
import { formatPriceAmount } from "@/lib/currency";

// The search dropdown printed "499.000000000000000000000000000000" on a live
// shop (the API returned DECIMAL(65,30) raw and SearchBar printed it as is).
// SearchBar now renders formatPriceAmount(r.price, shop.currency), which
// gives the currency's own decimals whatever the API sends.
describe("search dropdown price", () => {
  it("formats the raw DECIMAL(65,30) string to the currency's decimals", () => {
    expect(formatPriceAmount("499.000000000000000000000000000000", "AED")).toBe("499.00");
    expect(formatPriceAmount("499", "AED")).toBe("499.00");
    expect(formatPriceAmount("10.505000000000000000000000000000", "KWD")).toBe("10.505");
  });

  it("SearchBar renders prices through formatPriceAmount", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(`${process.cwd()}/components/SearchBar.tsx`, "utf8");
    expect(src).toContain("formatPriceAmount(r.price, shop?.currency)");
    expect(src).not.toMatch(/\{r\.price\}/);
  });
});
