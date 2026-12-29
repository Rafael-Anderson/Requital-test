import { beforeEach, describe, expect, it, vi } from "vitest";
import { spread } from "@/components/company/CompanyPayModal";
import { ApiError } from "./api";
import { askLimits } from "./company-limits";
import { depositOf } from "./company-sales";
import { confirmDialog } from "./dialogs";

vi.mock("./dialogs", () => ({ confirmDialog: vi.fn() }));
const ask = vi.mocked(confirmDialog);
beforeEach(() => ask.mockReset());

describe("one payment over several invoices", () => {
  const open = [{ id: 1, open: 100.005 }, { id: 2, open: 50 }];
  it("fills the first one before the next, in the currency's own decimals", () => {
    expect(spread(120, open, "KWD")).toEqual({ 1: 100.005, 2: 19.995 });
    expect(spread(60, open, "KWD")).toEqual({ 1: 60 });
    expect(spread(0, open, "KWD")).toEqual({});
  });
});

describe("a deposit", () => {
  it("is a percent or an amount, never more than the total", () => {
    expect(depositOf({ type: "percent", value: 30 }, 7308, "AED")).toBe(2192.4);
    expect(depositOf({ type: "percent", value: 33.33 }, 10.005, "KWD")).toBe(3.335);
    expect(depositOf({ type: "amount", value: 500 }, 200, "AED")).toBe(200);
    expect(depositOf(null, 200, "AED")).toBeNull();
  });
});

describe("limits that staff may go over", () => {
  const over = (code: string) => new ApiError("Over", 409, code);
  it("asks once for the credit limit and tries again with the answer", async () => {
    ask.mockResolvedValue(true);
    const run = vi.fn().mockRejectedValueOnce(over("credit_over")).mockResolvedValueOnce("made");
    expect(await askLimits(run)).toBe("made");
    expect(run).toHaveBeenLastCalledWith({ allowOverCredit: true });
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("makes nothing after a no, and passes other errors on", async () => {
    ask.mockResolvedValue(false);
    const run = vi.fn().mockRejectedValue(over("credit_over"));
    expect(await askLimits(run)).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
    await expect(askLimits(() => Promise.reject(over("credit_blocked")))).rejects.toThrow("Over");
  });
});
