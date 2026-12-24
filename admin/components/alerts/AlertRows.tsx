"use client";

import { useEffect, useState } from "react";
import { BellRing, VolumeX } from "lucide-react";
import { alerts as api } from "@/lib/api";
import { minutesLeft, TOPIC_TEXT, type AlertTopic, type PhoneAlerts } from "@/lib/alerts";
import { appPlatform, phoneSettings } from "@/lib/native";
import { isNoAnswer } from "@/lib/rider";
import { useAlerts } from "@/lib/useAlerts";
import { useToast } from "@/components/ui/Toast";
import { TITLE } from "@/components/phone/look";
import { ROW, ROW_ACTION, RowText, SwitchRow } from "@/components/phone/rows";

const TEXT: Record<PhoneAlerts, string> = {
  on: "This phone rings, also when it is locked or the app is closed",
  quiet: "This phone shows them, but without a sound",
  off: "Off. You only hear something while the app is open",
  blocked: "This phone blocks alerts from Requital. You will not hear new orders",
  unavailable: "Requital is still setting this up. Until then the app rings only while it is open",
  failed: "This phone cannot receive alerts. It needs Google Play services and a connection",
  old: "This version of the app rings only while it is open. Update the app for alerts",
};

function useTry() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast(isNoAnswer(err) ? "No connection. Try again" : err instanceof Error ? err.message : "That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, toast };
}

/** How to allow them again: only the phone's own settings can. */
export function UnblockSteps() {
  const ios = appPlatform() === "ios";
  const steps = ["Tap the button below", ios ? "Tap Notifications" : "Switch on All Requital notifications", ios ? "Switch on Allow Notifications" : "Come back to this app"];
  return (
    <div className="px-4 pb-4">
      <ol className={`space-y-2.5 text-[15px] ${TITLE}`}>
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center text-[17px] font-extrabold text-accent dark:text-brand-mint" aria-hidden="true">
              {i + 1}
            </span>
            {s}
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => void phoneSettings("alerts")} className="mt-4 flex min-h-[52px] w-full cursor-pointer items-center justify-center rounded-[14px] bg-accent px-4 text-base font-bold text-white active:bg-accent-hover">
        Open the phone&apos;s settings
      </button>
    </div>
  );
}

/** Alerts on this phone, in the app. */
export default function AlertRows() {
  const { settings, phone, failed, reload, turn } = useAlerts();
  const { busy, run, toast } = useTry();
  if (!settings || !phone) {
    return (
      <div className={ROW}>
        <RowText icon={BellRing} title="Alerts on this phone" text={failed ? "Could not check this phone" : "Checking this phone"} />
        {failed && (
          <button type="button" className="min-h-11 shrink-0 cursor-pointer px-2 text-[15px] font-bold text-accent-text dark:text-brand-mint" onClick={() => void reload()}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const on = phone === "on" || phone === "quiet";
  return (
    <>
      <div>
        {on || phone === "off" ? (
          <SwitchRow icon={BellRing} title="Alerts on this phone" text={TEXT[phone]} on={on} disabled={busy} onChange={(want) => void run(() => turn(want))} />
        ) : (
          <div className={ROW}>
            <RowText icon={BellRing} title="Alerts on this phone" text={TEXT[phone]} />
          </div>
        )}
        {phone === "blocked" && <UnblockSteps />}
        {phone === "quiet" && (
          <button type="button" className={ROW_ACTION} onClick={() => void phoneSettings("alerts")}>
            Turn the sound on in the phone&apos;s settings
          </button>
        )}
        {on && (
          <button
            type="button"
            disabled={busy}
            className={ROW_ACTION}
            onClick={() =>
              void run(async () => {
                const { sent } = await api.test();
                toast(sent ? "Sent. Lock your phone now: it rings in a few seconds" : "It could not be sent to this phone", sent ? "success" : "error");
              })
            }
          >
            Send a test
          </button>
        )}
      </div>
      {on && <AlertChoiceRows />}
    </>
  );
}

const MUTES = [
  { minutes: 60, label: "1 hour" },
  { minutes: 8 * 60, label: "8 hours" },
  { minutes: 24 * 60, label: "24 hours" },
];

/** What this person wants to hear, on every device they use. */
export function AlertChoiceRows() {
  const { settings, mutedUntil, choose } = useAlerts();
  const { busy, run } = useTry();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  if (!settings) return null;
  const left = Math.max(0, (mutedUntil - now) / 1000);
  const flip = (topic: AlertTopic, on: boolean) => run(() => choose({ off: on ? settings.off.filter((t) => t !== topic) : [...settings.off, topic] }));
  return (
    <>
      <div role="group" aria-label="What you want to hear">
        {settings.topics.map((t) => (
          <SwitchRow key={t} title={TOPIC_TEXT[t].title} text={TOPIC_TEXT[t].text} on={!settings.off.includes(t)} disabled={busy} onChange={(on) => void flip(t, on)} />
        ))}
      </div>
      <div className="pb-4">
        <div className={ROW}>
          <RowText icon={VolumeX} title={left > 0 ? `Muted for ${minutesLeft(left)}` : "Mute for a while"} text={left > 0 ? "Nothing rings on any of your devices" : "On all your devices. It ends by itself"} />
        </div>
        <div className="flex gap-2 px-4">
          {left > 0 ? (
            <button type="button" disabled={busy} className={CHIP} onClick={() => void run(() => choose({ muteMinutes: 0 }))}>
              Turn alerts back on
            </button>
          ) : (
            MUTES.map((m) => (
              <button key={m.minutes} type="button" disabled={busy} aria-label={`Mute for ${m.label}`} className={CHIP} onClick={() => void run(() => choose({ muteMinutes: m.minutes }))}>
                {m.label}
              </button>
            ))
          )}
        </div>
      </div>
    </>
  );
}
const CHIP = `min-h-12 flex-1 cursor-pointer rounded-[14px] bg-border-light px-2 text-[15px] font-bold disabled:opacity-50 dark:bg-white/10 ${TITLE}`;
