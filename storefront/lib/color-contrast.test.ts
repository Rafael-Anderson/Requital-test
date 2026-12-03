import { describe, expect, it } from "vitest";
import { getReadableTextColor, readableTextOn } from "./color-contrast";

describe("getReadableTextColor", () => {
  it("prefers white on Requital's own default teal (the pre-ship bug: naive max-contrast picks black here)", () => {
    expect(getReadableTextColor("#069494")).toBe("#ffffff");
  });

  it("falls back to near-black on near-white/light colors, where white genuinely fails", () => {
    expect(getReadableTextColor("#ffffff")).toBe("#0a0a0a");
    expect(getReadableTextColor("#f5f5f5")).toBe("#0a0a0a");
  });

  it("falls back to near-black on bright, low-contrast colors like yellow", () => {
    expect(getReadableTextColor("#ffff00")).toBe("#0a0a0a");
  });

  it("picks white on dark colors", () => {
    expect(getReadableTextColor("#000000")).toBe("#ffffff");
    expect(getReadableTextColor("#111827")).toBe("#ffffff");
  });

  it("defaults to white for missing/invalid input", () => {
    expect(getReadableTextColor(null)).toBe("#ffffff");
    expect(getReadableTextColor(undefined)).toBe("#ffffff");
    expect(getReadableTextColor("not-a-color")).toBe("#ffffff");
  });
});

describe("readableTextOn (text, 4.5:1)", () => {
  it("keeps the merchant's colour when it reads", () => {
    expect(readableTextOn("#7352F5", "#ffffff")).toBe("#ffffff");
    expect(readableTextOn("#000000", "#ffd700")).toBe("#ffd700");
  });
  it("replaces a failing colour with the better of white and near-black", () => {
    // A live shop's announcement bar: white on light green, 2.03:1.
    expect(readableTextOn("#8dc73d", "#ffffff")).toBe("#0a0a0a");
    // White on #7C5CFF is 4.35:1 (just under), near-black 4.56:1.
    expect(readableTextOn("#7C5CFF", "#ffffff")).toBe("#0a0a0a");
  });
  it("picks a readable colour when none is given", () => {
    expect(readableTextOn("#111111")).toBe("#ffffff");
    expect(readableTextOn("#f5f5f5")).toBe("#0a0a0a");
  });
  it("leaves colours it cannot judge alone", () => {
    expect(readableTextOn("rgb(0,0,0)", "#ffffff")).toBe("#ffffff");
    expect(readableTextOn("var(--x)")).toBe("#ffffff");
  });
});
