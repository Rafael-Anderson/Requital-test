"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Banknote, ChevronLeft, Home, Motorbike, User, WifiOff, type LucideIcon } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import Money from "@/components/Money";
import { useToast } from "@/components/ui/Toast";
import { useRider } from "@/components/rider/RiderProvider";

// The building blocks of the rider's screens, from the approved phone design
// (docs/plans/mobile-design/approved.webp).
export const CARD = "rounded-[18px] border border-border bg-white dark:border-white/10 dark:bg-zinc-900";
export const MAIN =
  "flex min-h-[62px] w-full cursor-pointer items-center justify-center gap-2 rounded-[18px] bg-accent px-4 text-lg font-bold text-white transition-[background-color,transform] active:scale-[0.985] active:bg-accent-hover disabled:cursor-default disabled:opacity-50";
export const PLAIN =
  "flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-border-light px-4 text-base font-semibold text-text-secondary transition-colors active:bg-border disabled:opacity-50 dark:bg-white/10 dark:text-zinc-200";
export const TILE = "flex shrink-0 items-center justify-center bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint";
export const TITLE = "text-text-primary dark:text-zinc-50";
export const SOFT = "text-text-muted dark:text-zinc-400";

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
  const { noConnection } = useRider();
  if (!noConnection) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-warning-bg px-4 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      No connection. Trying again by itself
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
  const path = usePathname();
  return (
    <nav aria-label="Rider" className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-white pb-[env(safe-area-inset-bottom)] dark:border-white/10 dark:bg-zinc-900">
      <ul className="mx-auto flex h-[74px] max-w-md items-center px-3">
        {TABS.map(({ href, label, icon: Icon }) => {
          const on = path === href;
          return (
            <li key={href} className="flex-1">
              <Link href={href} aria-current={on ? "page" : undefined} className={`flex h-[62px] flex-col items-center justify-center gap-1 text-[12.5px] font-semibold ${on ? "text-accent-text dark:text-brand-mint" : SOFT}`}>
                <span className={`flex h-[30px] w-[54px] items-center justify-center rounded-full transition-colors ${on ? "bg-accent-tint dark:bg-accent/25" : ""}`}>
                  <Icon className="size-[21px]" strokeWidth={1.9} aria-hidden="true" />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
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
  const router = useRouter();
  return (
    <div className="flex min-h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="sticky top-0 z-10 border-b border-border bg-white pt-[env(safe-area-inset-top)] dark:border-white/10 dark:bg-zinc-900">
        <div className="mx-auto flex h-16 max-w-md items-center gap-2 px-3">
          <button type="button" aria-label="Back" onClick={() => router.push(back)} className={`flex size-12 cursor-pointer items-center justify-center rounded-full ${TITLE}`}>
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
