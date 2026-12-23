import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { andList, clockTime, dayName, keepTrying, navigateUrl } from "./rider";

const now = new Date("2026-12-23T10:00:00Z");

describe("times are the shop's, whatever the phone is set to", () => {
  it("leaves out empty minutes and names another day", () => {
    expect(clockTime("2026-12-23T14:00:00Z", "Asia/Dubai", now)).toBe("6 pm");
    expect(clockTime("2026-12-23T12:30:00Z", "Asia/Dubai", now)).toBe("4:30 pm");
    expect(clockTime("2026-12-23T21:00:00Z", "Asia/Dubai", now)).toBe("Thu 1 am");
  });
  it("calls a day today or yesterday by that same clock", () => {
    expect(dayName("2026-12-22T21:00:00Z", "Asia/Dubai", now)).toBe("Today");
    expect(dayName("2026-12-22T19:00:00Z", "Asia/Dubai", now)).toBe("Yesterday");
  });
});

it("shortens a long list of names", () => {
  expect(andList([])).toBe("");
  expect(andList(["JLT", "Marina"])).toBe("JLT and Marina");
  expect(andList(["A", "B", "C", "D"])).toBe("A, B and 2 more");
});

it("navigates to the pin, or to the address when there is none", () => {
  expect(navigateUrl({ lat: 25.1, lng: 55.2 }, "x")).toContain("destination=25.1%2C55.2");
  expect(navigateUrl(null, "Villa 1 & 2")).toContain("destination=Villa%201%20%26%202");
});

describe("keepTrying", () => {
  afterEach(() => vi.useRealTimers());
  it("asks again when nothing answered, and never after a refusal", async () => {
    vi.useFakeTimers();
    const work = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new ApiError("restarting", 503)).mockResolvedValue("done");
    const retry = vi.fn();
    const got = keepTrying(work, retry);
    await vi.runAllTimersAsync();
    expect(await got).toBe("done");
    expect(retry).toHaveBeenCalledTimes(2);
    const refused = vi.fn().mockRejectedValue(new ApiError("Already taken", 409, "taken"));
    await expect(keepTrying(refused)).rejects.toThrow("Already taken");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
