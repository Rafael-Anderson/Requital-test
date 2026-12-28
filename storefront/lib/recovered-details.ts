import type { RecoveredDetails } from "./types";

// The buyer's details from a recovery link, on their way to checkout. In memory only: a
// name, phone and address are never written to the browser's storage.
let held: { shopSlug: string; details: RecoveredDetails } | null = null;

export function holdRecoveredDetails(shopSlug: string, details: RecoveredDetails | null): void {
  held = details && { shopSlug, details };
}

export function recoveredDetails(shopSlug: string): RecoveredDetails | null {
  return held?.shopSlug === shopSlug ? held.details : null;
}
