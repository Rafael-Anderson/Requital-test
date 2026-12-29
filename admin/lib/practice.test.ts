import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pos } from "./api";
import { printHtml } from "./print-html";
import { practising, PRACTICE_PAPER, setPractice } from "./practice";
import { forgetTill, Till } from "./till";

const at = (path: string) => window.history.replaceState(null, "", path);
const sent = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.map(([url, init]) => [String(url).replace(/^.*?\/pos/, "/pos"), (init as RequestInit & { headers: Record<string, string> }).headers["X-Practice"] ?? null]);

describe("practice mode", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    at("/pos");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    at("/");
  });

  it("belongs to the point of sale only: the settings next door stay real", () => {
    expect(practising()).toBe(false);
    setPractice(true);
    expect(practising()).toBe(true);
    at("/pos/kitchen");
    expect(practising()).toBe(true);
    for (const real of ["/settings/selling/point-of-sale", "/orders", "/", "/possible"]) {
      at(real);
      expect(practising()).toBe(false);
    }
  });

  it("asks the server for practice on every till call, and never when setting it up", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    await pos.start();
    setPractice(true);
    await pos.start();
    await pos.finish("k");
    await pos.practice.state();
    await pos.practice.start("own", 1);
    await pos.practice.clear();
    expect(sent(fetcher)).toEqual([
      ["/pos/start", null],
      ["/pos/start", "1"],
      ["/pos/tabs/k/finish", "1"],
      ["/pos/practice", null],
      ["/pos/practice", null],
      ["/pos/practice", null],
    ]);
  });

  it("keeps practice bills apart from real ones on the device", () => {
    const product = { id: 1, name: "Rose", image: null, sku: null, barcode: null, categories: [], price: "10", wasPrice: null, stock: null, variants: [], choices: [] };
    new Till(1, 9, "AED").add(product, null);
    const real = { ...localStorage };
    expect(Object.keys(real).length).toBeGreaterThan(0);
    setPractice(true);
    const till = new Till(1, 9, "AED");
    expect(till.state.waiting).toEqual([]);
    till.add(product, null);
    forgetTill("practice");
    expect({ ...localStorage }).toEqual(real);
    forgetTill();
    expect(localStorage.length).toBe(0);
    expect(practising()).toBe(false);
  });

  it("says so on every paper", async () => {
    const paper = async () => {
      void printHtml("<html><body><p>Receipt 1</p></body></html>").catch(() => {});
      return [...document.querySelectorAll("iframe")].at(-1)!.srcdoc;
    };
    expect(await paper()).not.toContain(PRACTICE_PAPER);
    setPractice(true);
    expect(await paper()).toContain(PRACTICE_PAPER);
  });
});
