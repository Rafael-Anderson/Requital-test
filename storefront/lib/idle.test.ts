import { afterEach, describe, expect, it, vi } from "vitest";
import { whenIdle } from "./idle";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("whenIdle", () => {
  it("uses requestIdleCallback with a timeout when the browser has it", () => {
    const ric = vi.fn().mockReturnValue(7);
    const cic = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    vi.stubGlobal("cancelIdleCallback", cic);
    const cb = vi.fn();
    const cancel = whenIdle(cb, 2500);
    expect(ric).toHaveBeenCalledWith(cb, { timeout: 2500 });
    cancel();
    expect(cic).toHaveBeenCalledWith(7);
  });

  it("falls back to a timer where it does not exist (Safari)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cb = vi.fn();
    whenIdle(cb);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("the fallback timer can be cancelled", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cb = vi.fn();
    const cancel = whenIdle(cb);
    cancel();
    vi.advanceTimersByTime(5000);
    expect(cb).not.toHaveBeenCalled();
  });
});
