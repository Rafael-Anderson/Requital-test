import { API_URL } from "./api";

export type Reach = "ok" | "offline" | "server";

const ask = async (path: string, init: RequestInit) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 6000);
  try {
    return await fetch(`${API_URL}${path}`, { cache: "no-store", signal: stop.signal, ...init });
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Can this phone reach Requital? A server that is restarting answers through the proxy
 * without the headers a page may read, so that looks like "no answer": a second question
 * that only wants to know whether anything answered at all tells the two apart.
 */
export async function checkReach(): Promise<Reach> {
  try {
    if ((await ask("/health", {})).status < 500) return "ok";
    return "server";
  } catch {
    try {
      await ask("/health", { mode: "no-cors" });
      return "server";
    } catch {
      return "offline";
    }
  }
}
