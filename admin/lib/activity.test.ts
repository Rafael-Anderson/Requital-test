import { describe, expect, it } from "vitest";
import { actionLabel, describeChange, subjectOf } from "./activity";
import type { AuditLogEntry } from "./types";

const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
  id: 1,
  action: "order.status_changed",
  entityType: "order",
  entityId: 9,
  before: null,
  after: null,
  metadata: null,
  actorId: 1,
  actorName: "Layla",
  createdAt: "2026-02-14T08:00:00Z",
  ...over,
});

describe("the activity log in plain words", () => {
  it("names a known action, and spells out one it does not know", () => {
    expect(actionLabel("staff.switched_off")).toBe("Turned off team member");
    expect(actionLabel("brand_new.thing_done")).toBe("Brand new thing done");
  });

  it("calls things what people call them and never shows our own id as an order number", () => {
    expect(subjectOf(entry({ entityName: "1024" }))).toBe("Order #1024");
    expect(subjectOf(entry({ entityName: null }))).toBe("Order");
    expect(subjectOf(entry({ entityType: "auth", entityName: null }))).toBe("");
    expect(subjectOf(entry({ entityType: "product", entityName: "Red roses" }))).toBe("Red roses");
  });

  it("says which marketplace order it was", () => {
    const of = (over: Partial<AuditLogEntry>) => subjectOf(entry({ action: "channel_order.cleared_late", entityType: "channelorder", ...over }));
    expect(of({ entityName: "5521", after: { provider: "deliveroo", externalOrderId: "gb:abc" } })).toBe("Deliveroo order 5521");
    expect(of({ entityName: null, after: { provider: "talabat", externalOrderId: "T-9" } })).toBe("Talabat order T-9");
    expect(of({ entityName: null, after: null })).toBe("Marketplace order");
  });

  it("shows only what changed, and keeps ids and unknown fields out", () => {
    expect(
      describeChange(
        entry({ before: { role: "manager", canDeliver: true, outletId: 3 }, after: { role: "order_manager", canDeliver: true, outletId: 4 } }),
        "AED",
      ),
    ).toBe("Role: Manager to Order manager");
    expect(describeChange(entry({ after: { connectionId: 12, webhookSecret: true } }), "AED")).toBe("");
  });

  it("shows money in the entry's own currency, with its own decimals", () => {
    expect(describeChange(entry({ after: { currency: "KWD", expected: "10.505", received: "10.5" } }), "AED")).toBe(
      "Expected: 10.505 KWD, Received: 10.500 KWD",
    );
  });

  it("says what a deleted thing was", () => {
    expect(describeChange(entry({ before: { code: "ROSE10" } }), "AED")).toBe("Code: ROSE10");
  });
});
