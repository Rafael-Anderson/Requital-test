import { describe, expect, it } from "vitest";
import {
  ORDER_SOURCES,
  parseUdoraShopsParam,
  udoraShopTag,
  parseSortParam,
  parseSourcesParam,
  showsSourceTag,
  withSourceParams,
} from "./order-sources";

describe("order sources", () => {
  it("lists Website, Custom order, Talabat, Deliveroo, Shopify, Udora, noon and the till", () => {
    expect(ORDER_SOURCES.map((s) => s.label)).toEqual(["Website", "Custom order", "Talabat", "Deliveroo", "Shopify", "Udora", "noon", "Point of sale"]);
  });

  it("tags every source except Website", () => {
    expect(showsSourceTag("website")).toBe(false);
    expect(showsSourceTag("custom")).toBe(true);
    expect(showsSourceTag("talabat")).toBe(true);
    expect(showsSourceTag("deliveroo")).toBe(true);
    expect(showsSourceTag(null)).toBe(false);
    expect(showsSourceTag("nope")).toBe(false);
  });

  it("reads the URL: nothing is All and Newest first, unknown keys are dropped", () => {
    expect(parseSourcesParam(null)).toEqual([]);
    expect(parseSourcesParam("")).toEqual([]);
    expect(parseSourcesParam("deliveroo,careem,custom")).toEqual(["custom", "deliveroo"]);
    expect(parseSortParam(null)).toBe("newest");
    expect(parseSortParam("source")).toBe("source");
    expect(parseSortParam("total")).toBe("newest");
  });

  it("writes the URL, keeping other params and dropping the defaults", () => {
    const base = new URLSearchParams("orderId=7");
    expect(withSourceParams(base, ["talabat", "custom"], "source").toString()).toBe(
      "orderId=7&sources=custom%2Ctalabat&sort=source",
    );
    const cleared = withSourceParams(new URLSearchParams("orderId=7&sources=custom&sort=source"), [], "newest");
    expect(cleared.toString()).toBe("orderId=7");
  });
});

describe("Udora shop filter in the URL", () => {
  it("parses positive integer ids only, sorted and unique", () => {
    expect(parseUdoraShopsParam("12,x,11,-3,0,12,1.5")).toEqual([11, 12]);
    expect(parseUdoraShopsParam(null)).toEqual([]);
  });

  it("writes and clears ?udoraShops next to the other keys", () => {
    expect(withSourceParams(new URLSearchParams(""), ["udora"], "newest", [12, 11]).toString()).toBe("sources=udora&udoraShops=11%2C12");
    expect(withSourceParams(new URLSearchParams("udoraShops=11"), [], "newest", []).toString()).toBe("");
  });

  it("tags a Udora shop as 'Udora · name'", () => {
    expect(udoraShopTag(" Marina ")).toBe("Udora · Marina");
    expect(udoraShopTag("")).toBe("Udora");
  });
});
