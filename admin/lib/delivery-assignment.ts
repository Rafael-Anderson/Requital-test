import { providerLabel } from "./channels";
import { riderLabel } from "./deliveroo";
import type { DeliveryAssignment } from "./types";

export type AssignmentTone = "accent" | "warning" | "danger" | "neutral";

export interface AssignmentTag {
  text: string;
  // The full line for a tooltip / screen readers (the pill truncates).
  title: string;
  tone: AssignmentTone;
  icon: "rider" | "driver";
}

// The live stage after the rider's name, in Slider's own order.
const SLIDER_STAGE: Record<string, string> = {
  heading_to_pickup: "To shop",
  at_pickup: "At shop",
  picked_up: "Picked up",
  in_transit: "On the way",
  at_dropoff: "Arrived",
};

// The order type of a marketplace order its own rider collects: stored as
// "pickup" (the shop does not deliver it), but no customer comes for it.
export function marketplaceCourierLabel(provider: string): string {
  return `${providerLabel(provider)} rider collects`;
}

export function orderTypeLabel(order: {
  orderType?: string | null;
  deliveryAssignment?: DeliveryAssignment | null;
}): string | null {
  const a = order.deliveryAssignment;
  if (a?.kind === "marketplace") return marketplaceCourierLabel(a.provider);
  return order.orderType ? order.orderType.charAt(0).toUpperCase() + order.orderType.slice(1) : null;
}

// The compact delivery tag on an order card and in the order detail. Null when
// nobody is assigned. Pure, so every state is tested without rendering.
export function assignmentTag(a: DeliveryAssignment | null | undefined): AssignmentTag | null {
  if (!a) return null;
  if (a.kind === "driver") {
    if (a.accepted) {
      const stage = a.runStatus === "draft" ? "Accepted" : "On the way";
      return {
        text: `Rider: ${a.driverFirstName} · ${stage}`,
        title: `${a.driverFirstName} has this order, ${stage === "Accepted" ? "not picked up yet" : "on the way"}`,
        tone: "accent",
        icon: "rider",
      };
    }
    const stage = a.runStatus === "draft" ? "Not sent yet" : "On the way";
    return {
      text: `Driver: ${a.driverFirstName} · ${stage}`,
      title: `In-house driver ${a.driverFirstName}, ${stage.toLowerCase()}`,
      tone: a.runStatus === "draft" ? "neutral" : "accent",
      icon: "driver",
    };
  }
  if (a.kind === "marketplace") {
    const name = providerLabel(a.provider);
    return {
      text: a.riderStatus ? `${name}: ${riderLabel(a.riderStatus)}` : `${name} rider`,
      title: `A ${name} rider collects this order at the shop`,
      tone: "accent",
      icon: "rider",
    };
  }
  if (a.unknownStatus) {
    return {
      text: "Slider: unknown status",
      title: `Slider reported a status Requital does not know: ${a.unknownStatus}`,
      tone: "warning",
      icon: "rider",
    };
  }
  switch (a.status) {
    case "searching_rider":
      return { text: "Awaiting rider", title: "Sent to Slider, waiting for a rider", tone: "warning", icon: "rider" };
    case "delivered":
      return { text: "Delivered by Slider", title: "Slider delivered this order", tone: "accent", icon: "rider" };
    case "return_trip_started":
      return {
        text: "Delivery failed",
        title: a.failureReason ?? "The Slider rider could not deliver and is returning the order",
        tone: "danger",
        icon: "rider",
      };
    case "cancelled":
      return {
        text: "Slider cancelled",
        title: a.failureReason ?? "The Slider delivery was cancelled",
        tone: "danger",
        icon: "rider",
      };
    default: {
      const stage = SLIDER_STAGE[a.status];
      const who = a.riderFirstName ? `Rider: ${a.riderFirstName}` : "Rider assigned";
      return {
        text: stage ? `${who} · ${stage}` : who,
        title: `Slider ${a.riderFirstName ? `rider ${a.riderFirstName}` : "rider"}${stage ? `, ${stage.toLowerCase()}` : ""}`,
        tone: "accent",
        icon: "rider",
      };
    }
  }
}

// "Cash collected by Slider rider: <amount>" for a COD order Slider delivered.
export function sliderCashLine(a: DeliveryAssignment | null | undefined): { amount: string | null } | null {
  if (!a || a.kind !== "slider" || !a.codCollectedBySlider) return null;
  return { amount: a.codCollectedBySlider.amount };
}
