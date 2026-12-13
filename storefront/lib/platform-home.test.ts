import { describe, expect, it } from "vitest";
import { isPlatformHost, platformHomeDecision } from "./platform-home";

describe("platformHomeDecision", () => {
  it("answers null for every host that is not requital.io or www", () => {
    for (const h of ["acme.requital.io", "admin.requital.io", "api.requital.io", "example.com", "localhost", "requital.io.example.com"]) {
      expect(platformHomeDecision(h, "/", "")).toBeNull();
      expect(isPlatformHost(h)).toBe(false);
    }
  });
  it("treats the host case-insensitively", () => {
    expect(platformHomeDecision("Requital.IO", "/", "")).toEqual({ kind: "rewrite", to: "/landing-assets/index.html" });
  });
  it("passes the page's own assets and Next's static files through", () => {
    expect(platformHomeDecision("requital.io", "/landing-assets/og.png", "")).toEqual({ kind: "pass" });
    expect(platformHomeDecision("requital.io", "/_next/static/x.js", "")).toEqual({ kind: "pass" });
  });
});
