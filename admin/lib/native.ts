// The Requital phone app shows these same pages in its own window. This file is the only
// place that talks to the phone; in a browser isApp() is false and none of it runs.
// The other side is mobile/ (docs/reference/mobile-app.md).

interface Bridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  nativePromise: (plugin: string, method: string, options: object) => Promise<unknown>;
  nativeCallback: (plugin: string, method: string, options: object, callback: (data: unknown) => void) => string;
}

const AGENT = /RequitalApp\/(\d+\.\d+\.\d+)/;

const bridge = () => (typeof window === "undefined" ? undefined : (window as { Capacitor?: Bridge }).Capacitor);

export const appVersion = () => (typeof navigator === "undefined" ? null : (AGENT.exec(navigator.userAgent)?.[1] ?? null));
export const isApp = () => appVersion() !== null && bridge()?.isNativePlatform?.() === true;
export const appPlatform = () => (bridge()?.getPlatform?.() === "ios" ? "ios" : "android");

const call = <T = void>(plugin: string, method: string, options: object = {}) => bridge()!.nativePromise(plugin, method, options) as Promise<T>;

// Never lets the phone's side hold up or break the page.
const quietly = async (method: string, options: object = {}) => {
  if (!isApp()) return;
  await Promise.race([call("RequitalShell", method, options), new Promise((r) => setTimeout(r, 3000))]).catch(() => undefined);
};

// The 30-day sign-in token lives in the phone's secure storage. It is put where the
// renewal request sends it just before that request, and locked away again after any
// answer that could have brought a new one. No page can read it.
let held = 0;
/** Puts the token out for the request `run` makes, and locks away whatever is there after it. */
export async function withSession<T>(run: () => Promise<T>): Promise<T> {
  if (!isApp()) return run();
  held++;
  try {
    await quietly("arm");
    return await run();
  } finally {
    held--;
    if (!held) await quietly("stow");
  }
}
// Another answer came in. While a renewal is under way the token has to stay out.
export const stowSession = () => (held ? Promise.resolve() : quietly("stow"));
export const forgetSession = () => quietly("forget");

// Is the page dark? The clock and battery icons follow it.
export const tellLook = (dark: boolean) => quietly("look", { dark });

// Is the phone set to dark? Android's shell says so itself (its web view is not reliable
// here); the iPhone answers the usual question. The script in app/layout.tsx asks the same.
const night = () => (typeof window === "undefined" ? undefined : (window as { requitalNight?: boolean }).requitalNight);
export const phoneIsDark = () => night() ?? window.matchMedia("(prefers-color-scheme: dark)").matches;
export function onPhoneDark(run: () => void): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", run);
  window.addEventListener("requital:night", run);
  return () => {
    query.removeEventListener("change", run);
    window.removeEventListener("requital:night", run);
  };
}

export type StartReason = "offline" | "server" | "update";
// The app's own first screen: it waits for the connection or the update, then opens `to`.
export const openStart = (reason: StartReason, to: string) => quietly("start", { reason, to });

export const leaveApp = () => call("App", "minimizeApp").catch(() => undefined);

export function onPhone(event: "backButton" | "appUrlOpen" | "resume", run: (data: { canGoBack?: boolean; url?: string }) => void): () => void {
  if (!isApp()) return () => {};
  let live = true;
  const id = bridge()!.nativeCallback("App", "addListener", { eventName: event }, (data) => {
    if (live) run((data ?? {}) as { canGoBack?: boolean; url?: string });
  });
  return () => {
    live = false;
    void call("App", "removeListener", { eventName: event, callbackId: id }).catch(() => undefined);
  };
}

// Where a link leads inside the admin, or null when it is not one of ours.
// Mirrored by hand in mobile/www/start.js (linkPath).
export function linkPath(link: string, adminUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol === "requital:") {
    // requital://orders/12 has "orders" as its host; requital:///orders/12 has none.
    const path = "/" + [url.host, url.pathname.replace(/^\/+/, "")].filter(Boolean).join("/");
    return path + url.search;
  }
  return url.origin === new URL(adminUrl).origin ? url.pathname + url.search + url.hash : null;
}

const base64 = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => fail(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(blob);
  });

// A phone app has no downloads folder of its own: the file goes to the phone's share
// sheet, where the person saves it, prints it or sends it on.
export async function shareFile(blob: Blob, filename: string): Promise<void> {
  const path = filename.replace(/[/\\]/g, "-");
  const { uri } = await call<{ uri: string }>("Filesystem", "writeFile", { path, data: await base64(blob), directory: "CACHE" });
  // Closing the share sheet without choosing anything is not a failure.
  await call("Share", "share", { title: filename, files: [uri] }).catch(() => undefined);
}

export const printPage = (html: string, name: string) => call("RequitalShell", "print", { html, name });

// A page somebody was on, or a link they tapped, before they had to sign in.
const PLACE = "requital_after_login";
export function rememberPlace(path: string) {
  try {
    sessionStorage.setItem(PLACE, path);
  } catch {
    // Then they land on their home page.
  }
}
export function takePlace(): string | null {
  try {
    const path = sessionStorage.getItem(PLACE);
    sessionStorage.removeItem(PLACE);
    return path?.startsWith("/") && !path.startsWith("//") ? path : null;
  } catch {
    return null;
  }
}

// Sent when the connection is back after the "No connection" screen, so a list that
// failed to load can try again by itself.
export const BACK_ONLINE = "requital:back-online";
