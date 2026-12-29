import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const told = vi.fn();
let failure: { code: string | null } | null = null;
vi.mock("@/lib/api", () => ({ reportMapsError: vi.fn(), reportMapsWorking: (...a: unknown[]) => told(...a) }));
vi.mock("@/lib/google-maps-loader", () => ({
  getMapsFailure: () => failure,
  subscribeMapsFailure: () => () => {},
}));
import { watchMapWorks } from "./maps-status";

const fakeMap = () => {
  let drawn: (() => void) | undefined;
  const map = { addListener: (_: string, f: () => void) => ((drawn = f), { remove: () => (drawn = undefined) }) };
  return { map: map as unknown as google.maps.Map, draw: () => drawn?.(), listens: () => !!drawn };
};

describe("telling staff that the map works on a shop's own address", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    told.mockClear();
    failure = null;
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it("tells once a day, a few seconds after the tiles are drawn", () => {
    const one = fakeMap();
    watchMapWorks(one.map, "shop", "flowers.example");
    vi.advanceTimersByTime(60_000);
    expect(told).not.toHaveBeenCalled();
    one.draw();
    vi.advanceTimersByTime(5000);
    expect(told).toHaveBeenCalledExactlyOnceWith("shop", "flowers.example");
    const two = fakeMap();
    watchMapWorks(two.map, "shop", "flowers.example");
    expect(two.listens()).toBe(false);
  });

  it("says nothing when Google refused the map in the meantime", () => {
    const { map, draw } = fakeMap();
    watchMapWorks(map, "shop", "flowers.example");
    draw();
    failure = { code: "RefererNotAllowedMapError" };
    vi.advanceTimersByTime(5000);
    expect(told).not.toHaveBeenCalled();
  });

  it("says nothing on Requital's own addresses", () => {
    for (const host of ["a.requital.io", "requital.io", "localhost"]) {
      const { map, listens } = fakeMap();
      watchMapWorks(map, "shop", host);
      expect(listens()).toBe(false);
    }
  });
});
