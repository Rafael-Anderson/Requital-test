"use client";

import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Banknote, ChevronLeft, CloudUpload, Home, Motorbike, User, WifiOff, type LucideIcon } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import Money from "@/components/Money";
import { clockTime } from "@/lib/rider";
import { useGo } from "@/lib/useGo";
import { useIsApp } from "@/lib/useIsApp";
import PhoneBar from "@/components/phone/PhoneBar";
import RiderLink from "@/components/rider/RiderLink";
import { CARD, MAIN, PLAIN, SOFT, TILE, TITLE } from "@/components/phone/look";
import { useToast } from "@/components/ui/Toast";
import { useRider } from "@/components/rider/RiderProvider";

// The building blocks of the rider's screens, from the approved phone design
// (docs/plans/mobile-design/approved.webp).
export { CARD, MAIN, PLAIN, SOFT, TILE, TITLE };

export function OnlineSwitch() {
  const { me, setOnline } = useRider();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const on = me.isOnline;
  async function change() {
    setBusy(true);
    try {
      await setOnline(!on);
    } catch (err) {
      toast(err instanceof Error ? err.message : "That did not work. Try again", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Online" disabled={busy} onClick={change} className="-me-1 flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl px-1">
      <span className={`text-base font-bold ${on ? "text-[#157a55] dark:text-emerald-400" : SOFT}`}>{on ? "Online" : "Offline"}</span>
      <span className={`relative h-[30px] w-[50px] rounded-full transition-colors ${on ? "bg-success" : "bg-[#aab2b0] dark:bg-zinc-600"} ${busy ? "opacity-60" : ""}`}>
        <span className={`absolute top-[3px] size-6 rounded-full bg-white shadow-sm transition-[inset-inline-start] ${on ? "start-[23px]" : "start-[3px]"}`} />
      </span>
    </button>
  );
}

export function NoConnection() {
  const { me, noConnection, savedAt, queue } = useRider();
  const app = useIsApp();
  const n = queue.waiting;
  if (!noConnection && !n) return null;
  const steps = `${n} ${n === 1 ? "step waits" : "steps wait"} on this phone`;
  const asOf = savedAt !== null && me ? `. Deliveries as saved ${clockTime(new Date(savedAt), me.timezone)}` : "";
  const Icon = noConnection ? WifiOff : CloudUpload;
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-warning-bg px-4 py-2.5 text-center text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {!noConnection ? `Sending. ${steps}` : n ? `No connection. ${steps}${asOf}` : asOf ? `No connection${asOf}. You can carry on with them` : app ? "No connection. You can carry on with your deliveries" : "No connection. Trying again by itself"}
    </div>
  );
}

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/deliveries", label: "Today", icon: Home },
  { href: "/deliveries/orders", label: "My orders", icon: Motorbike },
  { href: "/deliveries/cash", label: "Cash", icon: Banknote },
  { href: "/deliveries/me", label: "Me", icon: User },
];

function BottomBar() {
  return <PhoneBar label="Rider" items={TABS} active={usePathname()} link={RiderLink} />;
}

// The four main screens. The switch is on every one: going offline must never
// need a second tap to find.
export function RiderScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="sticky top-0 z-10 border-b border-border bg-white pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <div className="mx-auto flex h-16 max-w-md items-center justify-between px-5">
          <RequitalLogo variant="wordmark-r" className="h-[21px]" />
          <OnlineSwitch />
        </div>
        <NoConnection />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-[calc(100px+env(safe-area-inset-bottom))] pt-5">{children}</main>
      <BottomBar />
    </div>
  );
}

export function InnerScreen({ title, back, children }: { title: string; back: string; children: ReactNode }) {
  const go = useGo();
  return (
    <div className="flex min-h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="sticky top-0 z-10 border-b border-border bg-white pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <div className="mx-auto flex h-16 max-w-md items-center gap-2 px-3">
          <button type="button" aria-label="Back" onClick={() => go(back)} className={`flex size-12 cursor-pointer items-center justify-center rounded-full ${TITLE}`}>
            <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden="true" />
          </button>
          <h1 className={`text-lg font-bold ${TITLE}`}>{title}</h1>
        </div>
        <NoConnection />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-[calc(32px+env(safe-area-inset-bottom))] pt-5">{children}</main>
    </div>
  );
}

// The one dark card of a screen: the key numbers.
export function InkCard({ children }: { children: ReactNode }) {
  return <section className="rounded-[18px] bg-brand-ink px-5 py-4 text-white dark:bg-platform-surface">{children}</section>;
}

// One amount per currency, never added together. Nothing held shows a zero in
// the shop's own currency.
export function Amounts({ held, currency }: { held: { currency: string; amount: string }[]; currency: string | null }) {
  const list = held.length ? held : currency ? [{ currency, amount: "0" }] : [];
  if (!list.length) return <>0</>;
  return (
    <>
      {list.map((h) => (
        <span key={h.currency} className="block whitespace-nowrap">
          <Money amount={h.amount} currency={h.currency} />
        </span>
      ))}
    </>
  );
}

export function EmptyCard({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children?: ReactNode }) {
  return (
    <div className={`${CARD} flex flex-col items-center px-6 py-7 text-center`}>
      <span className={`${TILE} size-[58px] rounded-full`}>
        <Icon className="size-7" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <p className={`mt-4 text-lg font-bold ${TITLE}`}>{title}</p>
      <p className={`mt-1 text-[15px] ${SOFT}`}>{text}</p>
      {children}
    </div>
  );
}
