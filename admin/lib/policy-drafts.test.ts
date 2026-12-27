import { expect, it } from "vitest";
import { draftPolicy } from "./policy-drafts";
import { POLICY_PAGE_TYPES } from "./types";

const facts = { name: "Rose & <Co>", email: "a@b.com", phone: "+971501234567", address: "Dubai", country: "United Arab Emirates" };

it("writes a text for every policy, with the shop's own details made safe", () => {
  for (const type of POLICY_PAGE_TYPES) {
    const text = draftPolicy(type, facts);
    expect(text).toContain("Rose &amp; &lt;Co&gt;");
    expect(text).toContain("a@b.com");
  }
  expect(draftPolicy("TERMS", facts)).toContain("the laws of the United Arab Emirates.");
});

it("promises no number of days, hours or percent, and leaves no gap to fill", () => {
  for (const type of POLICY_PAGE_TYPES) {
    const text = draftPolicy(type, { name: "Shop" });
    expect(text.replace(/<\/?h2>/g, "")).not.toMatch(/\d|\[|\]|guarantee|undefined|null|\u2014/i);
  }
});
