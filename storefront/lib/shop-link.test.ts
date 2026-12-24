import { describe, expect, it } from "vitest";
import { shopLink } from "./shop-link";

describe("shopLink", () => {
  it.each([
    ["/collections/roses", "", "/collections/roses"],
    ["/collections/roses", "/rose", "/rose/collections/roses"],
    ["/rose/collections/roses", "/rose", "/rose/collections/roses"],
    ["/rosewood", "/rose", "/rose/rosewood"],
    ["collections/roses", "/rose", "/rose/collections/roses"],
    ["#shop", "/rose", "#shop"],
    ["https://a.example/x", "/rose", "https://a.example/x"],
    ["instagram.com/me", "", "https://instagram.com/me"],
    ["tel:+9715", "", "tel:+9715"],
    ["  ", "", null],
    [undefined, "", null],
    ["javascript:alert(1)", "", null],
    ["//evil.example", "", null],
  ])("%s on %s", (url, base, expected) => {
    expect(shopLink(url, base)).toBe(expected);
  });
});
