"use client";

import { useEffect, useState } from "react";
import { staffPush } from "@/lib/api";
import { readPush, turnPushOff, turnPushOn, type PushState } from "@/lib/push";
import { InstallSteps } from "@/components/rider/PushCard";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Toggle from "@/components/ui/Toggle";
import AlertRows, { AlertChoiceRows } from "@/components/alerts/AlertRows";
import { useIsApp } from "@/lib/useIsApp";
import { useAlerts } from "@/lib/useAlerts";
import { CARD } from "@/components/phone/look";
import { useToast } from "@/components/ui/Toast";

const TEXT: Record<PushState, string> = {
  on: "This device tells you about every new order for your branches, also when it is locked.",
  off: "Get a notification for every new order for your branches, also when this device is locked. Only you decide this, for this device.",
  install: "An iPhone or iPad needs Requital on the Home Screen for this.",
  blocked: "Notifications are blocked for Requital. Allow them in this device's settings, then open this page again.",
  unavailable: "This browser cannot show notifications, or they are not available from Requital yet. The app still plays a sound while it is open.",
};

// New orders on this phone or computer. Off until the person turns it on here.
export default function StaffPushCard() {
  return useIsApp() ? (
    <div className={`${CARD} divide-y divide-border-light dark:divide-white/10`}>
      <AlertRows />
    </div>
  ) : (
    <BrowserCard />
  );
}

function Choices() {
  useAlerts();
  return (
    <div className="-mx-4 mt-3 border-t border-border-light pt-2 dark:border-white/10">
      <AlertChoiceRows />
    </div>
  );
}

function BrowserCard() {
  const toast = useToast();
  const [key, setKey] = useState<string | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    staffPush
      .key()
      .then(async (r) => {
        const now = await readPush(r.key, staffPush);
        if (!live) return;
        setKey(r.key);
        setPush(now);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [tries]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch {
      toast("That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  }

  const canSwitch = push === "on" || push === "off";
  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">New orders on this device</h3>
          <p id="staff-push-help" className="mt-1 text-xs text-text-faint">
            {failed ? "Could not check this device." : push ? TEXT[push] : "Checking this device…"}
          </p>
        </div>
        {canSwitch && !failed && (
          <Toggle
            label="New orders on this device"
            describedBy="staff-push-help"
            checked={push === "on"}
            disabled={busy}
            onChange={(on) => void run(async () => setPush(on ? await turnPushOn(key!, staffPush) : await turnPushOff(staffPush)))}
          />
        )}
      </div>
      {failed && (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setTries((n) => n + 1)}>
          Try again
        </Button>
      )}
      {push === "install" && <InstallSteps />}
      {push === "on" && !failed && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const { sent } = await staffPush.pushTest();
              toast(sent ? "Sent. It arrives in a few seconds" : "It could not be sent to this device", sent ? "success" : "error");
            })
          }
        >
          Send a test
        </Button>
      )}
      {push === "on" && !failed && <Choices />}
    </Card>
  );
}
