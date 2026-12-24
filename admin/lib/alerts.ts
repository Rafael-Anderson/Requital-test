// Alerts in the phone app, and what a person wants to hear on every device. The topics
// are mirrored by hand from backend/src/push/alert-topics.ts.
import { alerts } from "./api";
import { alertAsk, alertOff, alertOn, alertState, appHas11, appPlatform, isApp, type GoogleApp } from "./native";

export type AlertTopic = "marketplace" | "orders" | "offers" | "deliveries";
export interface AlertChoices {
  // The topics this person switched off.
  off: AlertTopic[];
  mutedSeconds: number;
}
export interface AlertSettings extends AlertChoices {
  // What the Android app needs to be reachable; null until Requital has set it up.
  android: GoogleApp | null;
  ios: boolean;
  // Only what this person can be told about.
  topics: AlertTopic[];
}

export const TOPIC_TEXT: Record<AlertTopic, { title: string; text: string }> = {
  marketplace: { title: "Marketplace orders", text: "Deliveroo, Talabat, noon. These have a time limit" },
  orders: { title: "Your shop's orders", text: "Website, Shopify and orders taken by hand" },
  offers: { title: "New orders to deliver", text: "Rings when an order is offered to you" },
  deliveries: { title: "Changes to your deliveries", text: "An order given to you or taken back" },
};

export type PhoneAlerts =
  | "old" // an app from before alerts
  | "unavailable" // not set up by Requital yet
  | "failed" // this phone cannot, for example without Google's services
  | "blocked"
  | "off"
  | "quiet" // on, but the phone shows them without a sound
  | "on";

const ready = (s: AlertSettings) => (appPlatform() === "ios" ? s.ios : s.android !== null);

async function register(s: AlertSettings, loud: boolean): Promise<PhoneAlerts> {
  const ios = appPlatform() === "ios";
  let device;
  try {
    device = await alertOn(ios ? null : s.android);
  } catch {
    return "failed";
  }
  await alerts.deviceOn({ platform: ios ? "ios" : "android", address: device.address, ...(device.test ? { test: true } : {}) });
  return loud ? "on" : "quiet";
}

/** What this phone is set to now. When it is on, its address is saved again for this login. */
export async function readPhoneAlerts(settings: AlertSettings): Promise<PhoneAlerts> {
  if (!isApp() || !appHas11()) return "old";
  if (!ready(settings)) return "unavailable";
  const now = await alertState();
  if (!now) return "failed";
  if (now.permission === "blocked") return "blocked";
  return now.on && now.permission === "on" ? register(settings, now.loud) : "off";
}

export async function turnAlertsOn(settings: AlertSettings): Promise<PhoneAlerts> {
  const now = await alertAsk();
  if (!now) return "failed";
  if (now.permission !== "on") return now.permission === "blocked" ? "blocked" : "off";
  return register(settings, now.loud);
}

export async function turnAlertsOff(): Promise<PhoneAlerts> {
  await alerts.deviceOff();
  await alertOff();
  return "off";
}

/** Once per opening of the app: a phone that changed its address is found again. */
export async function keepAlerts() {
  if (!appHas11() || !(await alertState())?.on) return;
  await readPhoneAlerts(await alerts.get());
}

export const minutesLeft = (seconds: number) => {
  const m = Math.ceil(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
};
