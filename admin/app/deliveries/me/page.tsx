"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { BellRing, ChevronRight, LogOut, Moon, ShieldCheck, Store, Volume2, type LucideIcon } from "lucide-react";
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
import { CARD, RiderScreen, SOFT, TILE, TITLE } from "@/components/rider/parts";

const ROW = "flex min-h-[66px] w-full items-center gap-3 px-4 py-3 text-start";

function RowText({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text?: string; children?: ReactNode }) {
  return (
    <>
      <span className={`${TILE} size-10 rounded-xl`}>
        <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-base font-bold ${TITLE}`}>{title}</span>
        {text && <span className={`block text-sm ${SOFT}`}>{text}</span>}
      </span>
      {children}
    </>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-[#aab2b0] dark:bg-zinc-600"}`}>
      <span className={`absolute top-[3px] size-6 rounded-full bg-white shadow-sm transition-[inset-inline-start] ${on ? "start-[23px]" : "start-[3px]"}`} />
    </span>
  );
}

const PUSH_TEXT = {
  on: "This phone rings for a new order, also when it is locked",
  off: "Off. You only hear a new order while Requital is open",
  blocked: "This phone blocks them. Allow notifications for Requital in the phone's settings",
  install: "An iPhone needs Requital on the Home Screen for that",
};

export default function MePage() {
  const { user, logout } = useAuth();
  const { me, push, setPush } = useRider();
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
    if (!(await confirmDialog({ title: "Sign out?", message: "This phone stops ringing for new orders.", confirmLabel: "Sign out" }))) return;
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
        {push && push !== "unavailable" && (
          <div>
            {push === "on" || push === "off" ? (
              <button
                type="button"
                role="switch"
                aria-checked={push === "on"}
                aria-label="Notifications"
                disabled={busy}
                className={`${ROW} cursor-pointer`}
                onClick={() => void act(async () => setPush(push === "on" ? await turnPushOff() : await turnPushOn(pushKey!)))}
              >
                <RowText icon={BellRing} title="Notifications" text={PUSH_TEXT[push]}>
                  <Switch on={push === "on"} />
                </RowText>
              </button>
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
                className="min-h-12 w-full cursor-pointer px-4 pb-3 ps-[68px] text-start text-[15px] font-bold text-accent-text dark:text-brand-mint"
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
          </div>
        )}
        <button
          type="button"
          className={`${ROW} cursor-pointer`}
          onClick={() => void testRing().then((ok) => toast(ok ? "Did you hear it? If not, turn the volume up" : "This phone did not play it. Turn the volume up and try again", ok ? "success" : "error"))}
        >
          <RowText icon={Volume2} title="Try the sound" text="The one you hear for a new order" />
        </button>
        <button type="button" role="switch" aria-checked={isDark} aria-label="Dark screen" className={`${ROW} cursor-pointer`} onClick={() => setTheme(!isDark)}>
          <RowText icon={Moon} title="Dark screen">
            <Switch on={isDark} />
          </RowText>
        </button>
        <Link href="/deliveries/security" className={ROW}>
          <RowText icon={ShieldCheck} title="Password and security">
            <ChevronRight className={`size-5 rtl:rotate-180 ${SOFT}`} aria-hidden="true" />
          </RowText>
        </Link>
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
