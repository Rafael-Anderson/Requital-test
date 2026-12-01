// Udora's limit (API FAQ): per HOLDING (= per API token) and per API METHOD,
// 60 requests a minute plus 15 per shop in the holding, at most 300. All the
// holding's shops share it, and so does any other integration the merchant runs
// with the same holding. Requital therefore keeps to HALF of it, per token and
// per method, in a one-minute sliding window, and refuses to send a call that
// would go over (the caller treats that exactly like a 429: wait and retry).
//
// In-process, like the API throttler: correct for one backend process (the
// production layout); several processes would each get half.
export const UDORA_LIMIT_BASE = 60;
export const UDORA_LIMIT_PER_SHOP = 15;
export const UDORA_LIMIT_MAX = 300;
export const UDORA_LIMIT_SHARE = 0.5;
const WINDOW_MS = 60_000;

export function udoraDocumentedLimit(holdingShopCount: number | null): number {
  const shops = Math.max(1, holdingShopCount ?? 1);
  return Math.min(
    UDORA_LIMIT_MAX,
    UDORA_LIMIT_BASE + UDORA_LIMIT_PER_SHOP * shops,
  );
}

// What Requital allows itself per minute for one token and one method.
export function udoraOwnBudget(holdingShopCount: number | null): number {
  return Math.max(
    1,
    Math.floor(udoraDocumentedLimit(holdingShopCount) * UDORA_LIMIT_SHARE),
  );
}

export class UdoraRateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  // Takes one slot for (connection, method) or answers how many ms until one is
  // free. Never blocks.
  take(
    connectionId: number,
    method: string,
    budget: number,
  ): { ok: true } | { ok: false; waitMs: number } {
    const key = `${connectionId}:${method}`;
    const t = this.now();
    const recent = (this.windows.get(key) ?? []).filter(
      (x) => x > t - WINDOW_MS,
    );
    if (recent.length >= budget) {
      this.windows.set(key, recent);
      return { ok: false, waitMs: Math.max(1, recent[0] + WINDOW_MS - t) };
    }
    recent.push(t);
    this.windows.set(key, recent);
    return { ok: true };
  }

  reset(): void {
    this.windows.clear();
  }
}
