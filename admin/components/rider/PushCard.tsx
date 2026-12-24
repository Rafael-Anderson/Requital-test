"use client";

import { useState } from "react";
import { BellRing, Share, SquarePlus } from "lucide-react";
import { turnPushOn } from "@/lib/push";
import AlertNudge from "@/components/alerts/AlertNudge";
import { useIsApp } from "@/lib/useIsApp";
import { useToast } from "@/components/ui/Toast";
import { useRider } from "@/components/rider/RiderProvider";
import { CARD, MAIN, SOFT, TILE, TITLE } from "@/components/rider/parts";

// iPhones only allow notifications for an app on the Home Screen.
export function InstallSteps() {
  const step = "flex items-center gap-3 text-[15px]";
  const mark = `${TILE} size-9 rounded-xl`;
  return (
    <ol className={`mt-4 space-y-3 ${TITLE}`}>
      <li className={step}>
        <span className={mark}>
          <Share className="size-[18px]" aria-hidden="true" />
        </span>
        <span>
          Tap <b>Share</b> at the bottom of Safari
        </span>
      </li>
      <li className={step}>
        <span className={mark}>
          <SquarePlus className="size-[18px]" aria-hidden="true" />
        </span>
        <span>
          Choose <b>Add to Home Screen</b>
        </span>
      </li>
      <li className={step}>
        <span className={mark}>
          <BellRing className="size-[18px]" aria-hidden="true" />
        </span>
        <span>Open Requital from the new icon and turn notifications on</span>
      </li>
    </ol>
  );
}

// Asked on the first screen until it is settled one way or the other.
export function PushCard() {
  const { me, push, setPush } = useRider();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const app = useIsApp();
  if (app) return <AlertNudge who="rider" />;
  if (!me?.pushKey || (push !== "off" && push !== "install")) return null;
  const key = me.pushKey;
  async function turnOn() {
    setBusy(true);
    try {
      setPush(await turnPushOn(key));
    } catch {
      toast("That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${CARD} mt-4 p-4`}>
      <h2 className={`text-[17px] font-bold ${TITLE}`}>{push === "install" ? "Hear new orders with the phone locked" : "Turn on notifications"}</h2>
      <p className={`mt-1 text-[15px] ${SOFT}`}>
        {push === "install" ? "An iPhone needs Requital on the Home Screen for that." : "So you hear a new order when the phone is locked or another app is open."}
      </p>
      {push === "install" ? (
        <InstallSteps />
      ) : (
        <button type="button" disabled={busy} onClick={turnOn} className={`${MAIN} mt-4 min-h-[52px] rounded-[14px] text-base`}>
          Turn on
        </button>
      )}
    </section>
  );
}
