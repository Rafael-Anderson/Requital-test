import { describe, expect, it } from "vitest";
import { assignmentTag, orderTypeLabel, sliderCashLine } from "./delivery-assignment";
import type { DeliveryAssignment } from "./types";

const slider = (status: string, extra: Partial<Extract<DeliveryAssignment, { kind: "slider" }>> = {}): DeliveryAssignment => ({
  kind: "slider",
  status,
  riderFirstName: "Omar",
  unknownStatus: null,
  failureReason: null,
  codCollectedBySlider: null,
  ...extra,
});

describe("assignmentTag", () => {
  it("is nothing when nobody is assigned", () => {
    expect(assignmentTag(null)).toBeNull();
    expect(assignmentTag(undefined)).toBeNull();
  });

  it("dispatched to Slider with no rider yet reads Awaiting rider", () => {
    expect(assignmentTag(slider("searching_rider", { riderFirstName: null }))).toMatchObject({
      text: "Awaiting rider",
      tone: "warning",
      icon: "rider",
    });
  });

  it.each([
    ["rider_assigned", "Rider: Omar"],
    ["heading_to_pickup", "Rider: Omar · To shop"],
    ["at_pickup", "Rider: Omar · At shop"],
    ["picked_up", "Rider: Omar · Picked up"],
    ["in_transit", "Rider: Omar · On the way"],
    ["at_dropoff", "Rider: Omar · Arrived"],
  ])("%s reads %s", (status, text) => {
    expect(assignmentTag(slider(status))).toMatchObject({ text, tone: "accent", icon: "rider" });
  });

  it("a rider with no name still shows the stage", () => {
    expect(assignmentTag(slider("in_transit", { riderFirstName: null }))?.text).toBe("Rider assigned · On the way");
  });

  it("finished and failed states", () => {
    expect(assignmentTag(slider("delivered"))).toMatchObject({ text: "Delivered by Slider", tone: "accent" });
    expect(assignmentTag(slider("return_trip_started", { failureReason: "Rider returning" }))).toMatchObject({
      text: "Delivery failed",
      tone: "danger",
      title: "Rider returning",
    });
    expect(assignmentTag(slider("cancelled"))).toMatchObject({ text: "Slider cancelled", tone: "danger" });
  });

  it("an unknown Slider status is shown, not guessed", () => {
    const t = assignmentTag(slider("rider_assigned", { unknownStatus: "rider_on_break" }));
    expect(t).toMatchObject({ text: "Slider: unknown status", tone: "warning" });
    expect(t?.title).toContain("rider_on_break");
  });

  it("an in-house driver shows the driver's name and the run state", () => {
    expect(assignmentTag({ kind: "driver", driverFirstName: "Rashid", runStatus: "dispatched" })).toMatchObject({
      text: "Driver: Rashid · On the way",
      icon: "driver",
      tone: "accent",
    });
    expect(assignmentTag({ kind: "driver", driverFirstName: "Rashid", runStatus: "draft" })).toMatchObject({
      text: "Driver: Rashid · Not sent yet",
      tone: "neutral",
    });
  });
});

describe("sliderCashLine", () => {
  it("only for cash recorded as collected by the Slider rider", () => {
    expect(sliderCashLine(slider("delivered", { codCollectedBySlider: { amount: "120", currency: "AED" } }))).toEqual({
      amount: "120",
    });
    expect(sliderCashLine(slider("delivered"))).toBeNull();
    expect(sliderCashLine({ kind: "driver", driverFirstName: "R", runStatus: "dispatched" })).toBeNull();
  });
});

describe("an order the marketplace's own rider collects", () => {
  const order = { orderType: "pickup", deliveryAssignment: { kind: "marketplace" as const, provider: "deliveroo", riderStatus: null } };

  it("says so instead of Pickup", () => {
    expect(orderTypeLabel(order)).toBe("Deliveroo rider collects");
    expect(orderTypeLabel({ orderType: "pickup", deliveryAssignment: null })).toBe("Pickup");
    expect(orderTypeLabel({ orderType: null })).toBeNull();
  });

  it("shows where the rider is", () => {
    expect(assignmentTag(order.deliveryAssignment)?.text).toBe("Deliveroo rider");
    expect(assignmentTag({ ...order.deliveryAssignment, riderStatus: "rider_arrived" })?.text).toBe("Deliveroo: Rider nearby");
  });
});
