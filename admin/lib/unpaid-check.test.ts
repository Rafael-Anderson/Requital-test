import { beforeEach, describe, expect, it, vi } from "vitest";

const promptDialog = vi.fn();
vi.mock("./dialogs", () => ({ promptDialog: (o: unknown) => promptDialog(o) }));
import { withUnpaidCheck, withUnpaidCheckBulk } from "./unpaid-check";

const refusal = Object.assign(new Error("Order #7 should be paid online and is not paid yet"), {
  code: "order_unpaid",
  details: [{ orderId: 70, orderNumber: 7 }],
});

describe("going on with an order nobody paid", () => {
  beforeEach(() => promptDialog.mockReset());

  it("asks why, tells the server, and does it again", async () => {
    const work = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce("done");
    const allow = vi.fn(async () => {});
    promptDialog.mockResolvedValueOnce(" ").mockResolvedValueOnce(" Paid by transfer ");
    expect(await withUnpaidCheck(work, allow)).toBe("done");
    expect(allow).toHaveBeenCalledExactlyOnceWith([70], "Paid by transfer");
    expect(promptDialog.mock.calls[0][0].message).toContain("Order #7");
    // An empty reason is asked for again.
    expect(promptDialog).toHaveBeenCalledTimes(2);
  });

  it("changes nothing when staff turn back, and passes other errors on", async () => {
    const allow = vi.fn();
    promptDialog.mockResolvedValue(null);
    await expect(withUnpaidCheck(() => Promise.reject(refusal), allow)).rejects.toBe(refusal);
    const other = new Error("Refresh and retry");
    await expect(withUnpaidCheck(() => Promise.reject(other), allow)).rejects.toBe(other);
    expect(promptDialog).toHaveBeenCalledTimes(1);
    expect(allow).not.toHaveBeenCalled();
  });

  it("asks once for many orders and adds the results up", async () => {
    const work = vi
      .fn()
      .mockResolvedValueOnce({
        succeeded: 1,
        results: [
          { orderId: 1, success: true },
          { orderId: 2, success: false, code: "order_unpaid" },
          { orderId: 3, success: false, error: "Cannot move" },
        ],
      })
      .mockResolvedValueOnce({ succeeded: 1, results: [{ orderId: 2, success: true }] });
    const allow = vi.fn(async () => {});
    promptDialog.mockResolvedValue("Regular customer");
    const res = await withUnpaidCheckBulk(work, [1, 2, 3], allow);
    expect(allow).toHaveBeenCalledExactlyOnceWith([2], "Regular customer");
    expect(work).toHaveBeenLastCalledWith([2]);
    expect(res.succeeded).toBe(2);
    expect(res.results.filter((r) => !r.success).map((r) => r.orderId)).toEqual([3]);
  });
});
