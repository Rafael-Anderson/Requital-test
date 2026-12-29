import { ApiError, isOverLimit } from "./api";
import type { Allow } from "./company-sales";
import { confirmDialog } from "./dialogs";

// Making an order can meet two limits: the credit of the company and the day's delivery
// limit. Both are asked about once each; "No" answers undefined and nothing is made.
export async function askLimits<T>(run: (allow: Allow) => Promise<T>, allow: Allow = {}): Promise<T | undefined> {
  try {
    return await run(allow);
  } catch (e) {
    const credit = e instanceof ApiError && e.code === "credit_over" && !allow.allowOverCredit;
    const day = isOverLimit(e) && !allow.allowOverLimit;
    if (!credit && !day) throw e;
    const yes = await confirmDialog({
      title: credit ? "Over the credit limit" : "The day is full",
      message: (e as ApiError).message,
      confirmLabel: "Make the order anyway",
      cancelLabel: "Go back",
    });
    return yes ? askLimits(run, credit ? { ...allow, allowOverCredit: true } : { ...allow, allowOverLimit: true }) : undefined;
  }
}
