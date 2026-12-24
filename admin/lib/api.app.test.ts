import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logout, me, onNoAnswer, onUnauthorized } from "./api";
import { inTheApp, notInTheApp } from "./native-test";

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const paths = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);

let signedOut: ReturnType<typeof vi.fn<() => void>>;
let stop: () => void;
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  signedOut = vi.fn<() => void>();
  stop = onUnauthorized(signedOut);
});
afterEach(() => {
  stop();
  notInTheApp();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("signing out", () => {
  // The refresh cookie's Path is /auth/refresh: a browser sends it nowhere else.
  it("calls the route the refresh cookie reaches", async () => {
    fetchMock.mockResolvedValue(answer(201));
    await logout();
    expect(paths()).toEqual(["/auth/refresh/logout"]);
  });

  it("brings the token along in the app", async () => {
    const phone = inTheApp();
    fetchMock.mockImplementation(async () => {
      phone.calls.push("request");
      return answer(201);
    });
    await logout();
    expect(phone.calls).toEqual(["RequitalShell.arm", "request", "RequitalShell.stow"]);
  });
});

describe("a session that has to be renewed", () => {
  const renewalSays = (renewal: () => Promise<Response>) =>
    fetchMock.mockImplementation((url: string) => (String(url).endsWith("/auth/refresh") ? renewal() : Promise.resolve(answer(401))));

  it("in a browser: any failure ends at the login screen, as it always did", async () => {
    renewalSays(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(me()).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a server that is restarting", async () => answer(502)],
    ["too many phones on one address", async () => answer(429)],
  ])("in the app: %s does not sign anyone out", async (_why, renewal) => {
    const phone = inTheApp();
    renewalSays(renewal);
    await expect(me()).rejects.toThrow();
    expect(signedOut).not.toHaveBeenCalled();
    expect(phone.calls).toEqual(["RequitalShell.arm", "RequitalShell.stow"]);
  });

  it("in the app: a clear no does", async () => {
    inTheApp();
    renewalSays(async () => answer(401));
    await expect(me()).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();
  });
});

it("says when a request got no answer, and not when the page itself gave up on it", async () => {
  const lost = vi.fn();
  const off = onNoAnswer(lost);
  fetchMock.mockRejectedValueOnce(new DOMException("stopped", "AbortError"));
  await expect(me()).rejects.toThrow();
  expect(lost).not.toHaveBeenCalled();
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(me()).rejects.toThrow("Failed to fetch");
  expect(lost).toHaveBeenCalledOnce();
  off();
});
