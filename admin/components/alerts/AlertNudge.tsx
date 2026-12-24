"use client";

import { useState } from "react";
import { BellOff, BellRing } from "lucide-react";
import { phoneSettings } from "@/lib/native";
import { useAlerts } from "@/lib/useAlerts";
import { useIsApp } from "@/lib/useIsApp";
import { useToast } from "@/components/ui/Toast";
import { CARD, MAIN, SOFT, TILE, TITLE } from "@/components/phone/look";

const LATER = "requital_alerts_later";
const wasPutOff = () => {
  try {
    return localStorage.getItem(LATER) === "1";
  } catch {
    return false;
  }
};

/** On the first screen of the app until alerts are settled: on, or deliberately left off. */
export default function AlertNudge({ who, className = "mt-4" }: { who: "rider" | "staff"; className?: string }) {
  const app = useIsApp();
  const { phone, turn } = useAlerts(app);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(wasPutOff);
  if (!app || !phone || !["off", "blocked", "quiet"].includes(phone)) return null;
  // Blocked is said every time: the person may think they are covered.
  if (phone === "off" && later) return null;
  const fix = phone !== "off";
  const Icon = fix ? BellOff : BellRing;
  async function go() {
    if (fix) return void phoneSettings("alerts");
    setBusy(true);
    try {
      await turn(true);
    } catch {
      toast("No connection. Try again", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${CARD} p-4 ${className}`} data-testid="alert-nudge">
      <div className="flex items-start gap-3">
        <span className={`${TILE} size-11 rounded-[14px]`}>
          <Icon className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className={`text-[17px] font-bold ${TITLE}`}>{phone === "blocked" ? "This phone blocks new order alerts" : phone === "quiet" ? "Alerts arrive without a sound" : "Hear new orders with the app closed"}</h2>
          <p className={`mt-1 text-[15px] ${SOFT}`}>
            {fix ? "Open the phone's settings, allow Requital to alert you, and come back." : who === "rider" ? "Your phone rings for a new order, also when it is locked." : "Your phone rings for each new order, also when it is locked. You choose which ones."}
          </p>
        </div>
      </div>
      <button type="button" disabled={busy} onClick={() => void go()} className={`${MAIN} mt-4 min-h-[52px] rounded-[14px] text-base`}>
        {fix ? "Open the phone's settings" : "Turn on alerts"}
      </button>
      {!fix && who === "staff" && (
        <button
          type="button"
          className={`mt-1 min-h-11 w-full cursor-pointer text-[15px] font-semibold ${SOFT}`}
          onClick={() => {
            try {
              localStorage.setItem(LATER, "1");
            } catch {
              // Asked again next time.
            }
            setLater(true);
          }}
        >
          Not now
        </button>
      )}
    </section>
  );
}
