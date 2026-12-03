import { afterEach, describe, expect, it } from "vitest";
import { alwaysProbesSession, setSessionHint, shouldProbeSession } from "./session-hint";

afterEach(() => window.localStorage.clear());

describe("session hint (no 401 probe for shoppers who never signed in)", () => {
  it("does not probe on a public page without a sign-in from this browser", () => {
    expect(shouldProbeSession("acme", "/acme/products/rose")).toBe(false);
  });
  it("probes once this browser signed in to this shop, and stops after sign-out", () => {
    setSessionHint("acme", true);
    expect(shouldProbeSession("acme", "/")).toBe(true);
    expect(shouldProbeSession("other", "/")).toBe(false);
    setSessionHint("acme", false);
    expect(shouldProbeSession("acme", "/")).toBe(false);
  });
  it("always probes on account and checkout pages", () => {
    expect(alwaysProbesSession("/acme/account/orders")).toBe(true);
    expect(alwaysProbesSession("/checkout")).toBe(true);
    expect(alwaysProbesSession("/acme/accounting-tips")).toBe(false);
  });
});
