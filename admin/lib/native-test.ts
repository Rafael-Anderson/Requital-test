import { vi } from "vitest";

// A pretend phone behind the page, for tests.
export function inTheApp(version = "1.0.0") {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(`Mozilla/5.0 (Linux; Android 16) RequitalApp/${version}`);
  const calls: string[] = [];
  const given: Record<string, object> = {};
  const answers: Record<string, unknown> = {};
  const failing = new Set<string>();
  const listeners: Record<string, Set<(data: unknown) => void>> = {};
  (window as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    nativePromise: (plugin: string, method: string, options: object) => {
      const name = `${plugin}.${method}`;
      calls.push(name);
      given[name] = options;
      return failing.has(name) ? Promise.reject(new Error("no")) : Promise.resolve(answers[name]);
    },
    nativeCallback: (_plugin: string, _method: string, { eventName }: { eventName: string }, run: (data: unknown) => void) => {
      (listeners[eventName] ??= new Set()).add(run);
      return eventName;
    },
  };
  return {
    calls,
    options: (name: string) => given[name],
    answer: (name: string, value: unknown) => void (answers[name] = value),
    fail: (name: string) => void failing.add(name),
    say: (event: string, data: unknown = {}) => listeners[event]?.forEach((run) => run(data)),
  };
}

export function notInTheApp() {
  delete (window as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
}
