"use client";

import Link from "next/link";
import { useState } from "react";
import { BellRing, ChevronRight, LogOut, MapPin, Moon, ShieldCheck, Store, Volume2 } from "lucide-react";
import { rider } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { isNoAnswer, joined } from "@/lib/rider";
import { turnPushOff, turnPushOn } from "@/lib/push";
import { testRing } from "@/lib/ring";
import { useTheme } from "@/lib/theme";
import { confirmDialog } from "@/lib/dialogs";
import { useToast } from "@/components/ui/Toast";
import { useRider } from "@/components/rider/RiderProvider";
import { InstallSteps } from "@/components/rider/PushCard";
import AlertRows, { AlertChoiceRows } from "@/components/alerts/AlertRows";
import { ROW, ROW_ACTION, RowText, SwitchRow } from "@/components/phone/rows";
import RiderLink from "@/components/rider/RiderLink";
import { useCarrying, WhySheet } from "@/components/rider/PlaceSharing";
import { CARD, RiderScreen, SOFT, TITLE } from "@/components/rider/parts";
import { appHas11, phoneSettings } from "@/lib/native";
import { agreeToShare, sharingChoice, stopSharing, useSharing } from "@/lib/place-sharing";
import { useAlerts } from "@/lib/useAlerts";
import { useIsApp } from "@/lib/useIsApp";

const PUSH_TEXT = {
  on: "This phone rings for a new order, also when it is locked",
  off: "Off. You only hear a new order while Requital is open",
  blocked: "This phone blocks them. Allow notifications for Requital in the phone's settings",
  install: "An iPhone needs Requital on the Home Screen for that",
};

export default function MePage() {
  const { user, logout } = useAuth();
  const app = useIsApp();
  const { me, push, setPush, queue } = useRider();
  const { isDark, setTheme } = useTheme();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pushKey = me?.pushKey ?? null;

  async function act(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast(isNoAnswer(err) ? "No connection. Try again" : err instanceof Error ? err.message : "That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const n = queue.waiting;
    const message = n
      ? `${n === 1 ? "One step" : `${n} steps`} on this phone ${n === 1 ? "has" : "have"} not reached the shop yet. If you sign out now, ${n === 1 ? "it is" : "they are"} lost. Wait for a signal first.`
      : "This phone stops ringing for new orders.";
    if (!(await confirmDialog({ title: n ? "Sign out and lose them?" : "Sign out?", message, confirmLabel: n ? "Sign out anyway" : "Sign out" }))) return;
    setBusy(true);
    try {
      await logout();
    } catch {
      toast("No connection. You are still signed in", "error");
      setBusy(false);
    }
  }

  return (
    <RiderScreen>
      <h1 className={`px-1 text-[25px] font-extrabold leading-tight tracking-[-0.02em] ${TITLE}`}>{user?.name}</h1>
      <p className={`mt-1 px-1 text-[15px] ${SOFT}`}>{joined([user?.shopName, user?.role === "rider" && "Rider"])}</p>

      {me && (
        <dl className={`${CARD} mt-4 divide-y divide-border-light px-4 dark:divide-white/10`}>
          <div className="py-3.5">
            <dt className={`text-sm ${SOFT}`}>{me.outlets.length === 1 ? "Branch" : "Branches"}</dt>
            <dd className={`mt-0.5 text-base font-bold ${TITLE}`}>{me.outlets.map((o) => o.name).join(", ") || "None yet"}</dd>
          </div>
          <div className="py-3.5">
            <dt className={`text-sm ${SOFT}`}>Areas</dt>
            <dd className={`mt-0.5 text-base font-bold ${TITLE}`}>{me.areas.join(", ") || "All areas"}</dd>
          </div>
        </dl>
      )}

      <div className={`${CARD} mt-4 divide-y divide-border-light dark:divide-white/10`}>
        {app && <AlertRows />}
        {app && <SharingRow />}
        {push && push !== "unavailable" && (
          <div>
            {push === "on" || push === "off" ? (
              <SwitchRow
                icon={BellRing}
                title="Notifications"
                text={PUSH_TEXT[push]}
                on={push === "on"}
                disabled={busy}
                onChange={(on) => void act(async () => setPush(on ? await turnPushOn(pushKey!) : await turnPushOff()))}
              />
            ) : (
              <div className={ROW}>
                <RowText icon={BellRing} title="Notifications" text={PUSH_TEXT[push]} />
              </div>
            )}
            {push === "install" && (
              <div className="px-4 pb-4">
                <InstallSteps />
              </div>
            )}
            {push === "on" && (
              <button
                type="button"
                disabled={busy}
                className={ROW_ACTION}
                onClick={() =>
                  void act(async () => {
                    await rider.pushTest();
                    toast("Sent. It arrives in a few seconds");
                  })
                }
              >
                Send a test
              </button>
            )}
            {push === "on" && <Choices />}
          </div>
        )}
        <button
          type="button"
          className={`${ROW} cursor-pointer`}
          onClick={() => void testRing().then((ok) => toast(ok ? "Did you hear it? If not, turn the volume up" : "This phone did not play it. Turn the volume up and try again", ok ? "success" : "error"))}
        >
          <RowText icon={Volume2} title="Try the sound" text="The one you hear for a new order" />
        </button>
        <SwitchRow icon={Moon} title="Dark screen" on={isDark} onChange={(on) => setTheme(on)} />
        <RiderLink href="/deliveries/security" className={ROW}>
          <RowText icon={ShieldCheck} title="Password and security">
            <ChevronRight className={`size-5 rtl:rotate-180 ${SOFT}`} aria-hidden="true" />
          </RowText>
        </RiderLink>
        {user && user.role !== "rider" && (
          <Link href="/" className={ROW}>
            <RowText icon={Store} title="Back to the shop">
              <ChevronRight className={`size-5 rtl:rotate-180 ${SOFT}`} aria-hidden="true" />
            </RowText>
          </Link>
        )}
      </div>

      <button type="button" disabled={busy} onClick={() => void signOut()} className={`${CARD} mt-4 flex min-h-[58px] w-full cursor-pointer items-center justify-center gap-2 text-base font-bold text-danger-text disabled:opacity-50 dark:text-red-400`}>
        <LogOut className="size-5" aria-hidden="true" />
        Sign out
      </button>
    </RiderScreen>
  );
}

function Choices() {
  useAlerts();
  return <AlertChoiceRows />;
}

const SHARING_TEXT = {
  on: "On now. It stops when this delivery ends",
  off: "Your shop sees where you are, only while you carry an order",
  unknown: "Your shop sees where you are, only while you carry an order",
  blocked: "This phone does not let Requital see where you are",
  gps: "The location switch of this phone is off",
};

// The rider's place during a delivery: their own choice, and never in the way of one.
function SharingRow() {
  const sharing = useSharing();
  const carrying = useCarrying();
  const [on, setOn] = useState(() => sharingChoice() === true);
  const [why, setWhy] = useState(false);
  if (!appHas11()) return null;
  const stuck = on && (sharing === "blocked" || sharing === "gps");
  return (
    <div>
      <SwitchRow
        icon={MapPin}
        title="Show my place to the shop"
        text={SHARING_TEXT[on ? sharing : "off"]}
        on={on}
        onChange={(want) => {
          if (want) return setWhy(true);
          setOn(false);
          void stopSharing();
        }}
      />
      {stuck && (
        <button type="button" className={ROW_ACTION} onClick={() => void phoneSettings(sharing === "gps" ? "gps" : "app")}>
          Open the phone&apos;s settings
        </button>
      )}
      {why && (
        <WhySheet
          onClose={() => setWhy(false)}
          onYes={() => {
            setWhy(false);
            setOn(true);
            void agreeToShare(carrying === true);
          }}
        />
      )}
    </div>
  );
}
