import { beforeEach, expect, it, vi } from "vitest";
import { forgetShopBasics, getShopBasics } from "./api";

const ok = (name: string) => new Response(JSON.stringify({ name }), { status: 200, headers: { "Content-Type": "application/json" } });

beforeEach(() => forgetShopBasics());

it("shares one request between callers, and asks again for the next login", async () => {
  const fetchMock = vi.fn().mockImplementationOnce(async () => ok("Petals")).mockImplementationOnce(async () => ok("Bloom"));
  vi.stubGlobal("fetch", fetchMock);
  const [a, b] = await Promise.all([getShopBasics(), getShopBasics()]);
  expect([a.name, b.name]).toEqual(["Petals", "Petals"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  forgetShopBasics();
  expect((await getShopBasics()).name).toBe("Bloom");
  vi.unstubAllGlobals();
});
