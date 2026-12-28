"use client";

import OtherCurrencies from "@/components/OtherCurrencies";
import { useCallback, useEffect, useState, type ReactNode, useRef } from "react";
import Link from "next/link";
import { Calculator, BarChart3, ChevronRight, Package, Plus, Tag, type LucideIcon } from "lucide-react";
import AlertNudge from "@/components/alerts/AlertNudge";
import BranchBar from "@/components/BranchBar";
import CurrencySymbol from "@/components/CurrencySymbol";
import GetReady from "@/components/home/GetReady";
import Sparkline from "@/components/home/Sparkline";
import { CARD, SOFT, TITLE } from "@/components/phone/look";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import Skeleton from "@/components/ui/Skeleton";
import { canOpen } from "@/lib/access";
import { getHome } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useTillOn } from "@/lib/useTill";
import { wholeMinutesLeft } from "@/lib/channels";
import { formatAmount } from "@/lib/money";
import { waited } from "@/lib/order-view";
import { useOutletFilter } from "@/lib/outlet-context";
import type { HomeAnswer } from "@/lib/types";

const REFRESH_MS = 20_000;

// `later`: left out while a new shop is still getting ready to open.
const TILL = { href: "/pos", label: "Till", icon: Calculator };
const QUICK: { href: string; page?: string; label: string; icon: LucideIcon; later?: boolean }[] = [
  { href: "/orders/draft-orders/new", label: "New order", icon: Plus },
  { href: "/products/new", label: "Product", icon: Package },
  { href: "/products/discounts?new=1", label: "Discount", icon: Tag, later: true },
  { href: "/reports", label: "Reports", icon: BarChart3, later: true },
];

// The phone's home: how today is going, what needs somebody now, and the four things
// people start most. Everything else is one tap away in the bar and under More.
export default function PhoneHome({ greeting, published, gettingReady, onReady, onOpened }: { greeting: string; published: boolean; gettingReady: boolean; onReady: () => void; onOpened: () => void }) {
  const { user } = useAuth();
  const tillOn = useTillOn();
  const { selectedOutletId } = useOutletFilter();
  const [home, setHome] = useState<HomeAnswer | null>(null);
  const [failed, setFailed] = useState(false);

  // `latest` drops the answer for a branch that is no longer the chosen one.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    getHome(selectedOutletId ?? undefined)
      .then((answer) => {
        if (mine !== latest.current) return;
        setHome(answer);
        setFailed(false);
      })
      // Keeps the last numbers on screen; the next poll tries again.
      .catch(() => mine === latest.current && setFailed(true));
  }, [selectedOutletId]);
  useEffect(() => {
    refresh();
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const allowed = QUICK.filter((q) => canOpen(user, q.href) && !(gettingReady && q.later));
  const quick = tillOn ? [TILL, ...allowed].slice(0, 4) : allowed;
  const { toAccept, ready, low, sales } = home ?? {};
  // No zeros for a shop that has not opened: its list is the thing to look at.
  const quiet = gettingReady && !toAccept?.count && !sales?.orders;
  const oldest = toAccept?.oldestAt ? waited(toAccept.oldestAt) : null;

  const left = toAccept?.acceptBy ? wholeMinutesLeft(toAccept.acceptBy) : null;

  return (
    <PageShell>
      <div className="mb-1 flex items-center">
        <PageTitle>{greeting}</PageTitle>
      </div>
      <div className={`mb-4 flex items-center justify-between gap-3 text-[15px] ${SOFT}`}>
        <span>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</span>
        <span className={`flex items-center gap-1.5 text-sm font-semibold ${published ? "text-accent-text dark:text-brand-mint" : ""}`}>
          <span className={`size-2 rounded-full ${published ? "bg-accent dark:bg-brand-mint" : "bg-text-faint"}`} aria-hidden="true" />
          {published ? "Live" : "Not published"}
        </span>
      </div>
      <BranchBar />
      {user && user.role !== "viewer" && !gettingReady && <AlertNudge who="staff" className="mb-4" />}

      {gettingReady && (
        <div className="mb-4">
          <GetReady onOver={onReady} onOpened={onOpened} />
        </div>
      )}
      {quiet ? null : !home ? (
        failed ? (
          <div className={CARD}>
            <LoadFailed what="today" onRetry={refresh} />
          </div>
        ) : (
          <div role="status" aria-label="Loading today" className="space-y-4">
            <Skeleton className="h-[226px] w-full rounded-[22px]" />
            <Skeleton className="h-[190px] w-full rounded-[18px]" />
          </div>
        )
      ) : (
        <div className="space-y-4">
          {failed && (
            <p role="status" className="rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              No answer from the server. These are the last numbers we had.
            </p>
          )}
          {sales && (
            <Link href="/dashboard" aria-label="Sales today, open the dashboard" className="block rounded-[22px] bg-[#0A1618] p-5 text-white transition-transform active:scale-[0.99] dark:border dark:border-white/10">
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-white/75">Sales today</span>
                {sales.change !== null && sales.change !== 0 && (
                  <span className="font-bold text-brand-mint">
                    {Math.abs(sales.change)}% {sales.change > 0 ? "up" : "down"} on last {new Date().toLocaleDateString("en-GB", { weekday: "short", timeZone: home.timezone })}
                  </span>
                )}
              </span>
              <Amount value={sales.revenue} currency={home.currency} />
              <OtherCurrencies of={sales.otherCurrencies} className="mt-1 text-sm text-white/75" />
              <Sparkline values={sales.byHour} />
              <span className="mt-3 flex justify-between gap-3 border-t border-white/15 pt-3">
                <Fact value={String(sales.orders)} name="Orders" />
                <Fact value={sales.average === null ? "0" : formatAmount(sales.average, home.currency)} name="Average" />
                <Fact value={String(sales.delivered)} name="Delivered" />
              </span>
            </Link>
          )}
          {(toAccept || ready || low) && (
            <ul className={`${CARD} px-3.5`}>
              {toAccept && (
                <Todo href="/orders?show=new" count={toAccept.count} tone={toAccept.count ? "full" : "quiet"} title="Orders to accept" hint={left ? `${left} left for the first one` : oldest ? `Oldest came in ${oldest.text} ago` : "Nothing is waiting"}>
                  {toAccept.count > 0 && <span className="flex min-h-11 items-center rounded-xl bg-accent px-4 text-[15px] font-bold text-white">Open</span>}
                </Todo>
              )}
              {!!toAccept?.late && <Todo href="/orders/marketplace" count={toAccept.late} tone="quiet" title="Time to accept has passed" hint="Check them in the marketplace" />}
              {ready && ready.count > 0 && (
                <Todo href="/orders?show=prep" count={ready.count} tone="amber" title="Ready, no rider yet" hint={ready.ridersOnline === 0 ? "No rider is online" : `${ready.ridersOnline} ${ready.ridersOnline === 1 ? "rider" : "riders"} online now`} />
              )}
              {low && low.count > 0 && <Todo href="/inventory?low=1" count={low.count} tone="quiet" title="Running low" hint={low.first ? `${low.first.name}, ${low.first.left} left` : ""} />}
            </ul>
          )}
        </div>
      )}
      {quick.length > 0 && (
        <ul className="mt-4 flex gap-2.5">
          {quick.map(({ href, label, icon: Icon }) => (
            <li key={href} className="min-w-0 flex-1">
              <Link href={href} className={`${CARD} flex min-h-[92px] flex-col items-center justify-center gap-2 px-1 py-3 text-center transition-transform active:scale-[0.97]`}>
                <span className="flex size-[42px] items-center justify-center rounded-xl bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint">
                  <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
                </span>
                <span className={`text-[13px] font-bold leading-tight ${TITLE}`}>{label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

// The one big number. A long one gets smaller instead of leaving the card.
function Amount({ value, currency }: { value: number; currency: string }) {
  const text = formatAmount(value, currency);
  const size = text.length > 13 ? "text-[27px]" : text.length > 10 ? "text-[33px]" : "text-[40px]";
  return (
    <span className={`mt-1 flex items-baseline gap-2 font-extrabold leading-tight tracking-[-0.03em] tabular-nums ${size}`}>
      {text}
      <span className="text-[0.75em] font-bold tracking-normal text-brand-mint">{currency === "AED" ? <CurrencySymbol code="AED" /> : currency}</span>
    </span>
  );
}

function Fact({ value, name }: { value: string; name: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate text-[19px] font-extrabold tabular-nums">{value}</span>
      <span className="block text-[13px] text-white/75">{name}</span>
    </span>
  );
}

const TONE = {
  full: "bg-accent text-white",
  amber: "bg-warning-bg text-warning-text dark:bg-amber-500/20 dark:text-amber-300",
  quiet: "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint",
};

function Todo({ href, count, tone, title, hint, children }: { href: string; count: number; tone: keyof typeof TONE; title: string; hint: string; children?: ReactNode }) {
  return (
    <li className="border-t border-border-light first:border-t-0 dark:border-white/10">
      <Link href={href} className="flex min-h-[72px] items-center gap-3.5 py-2.5">
        <span className={`flex size-[42px] shrink-0 items-center justify-center rounded-xl text-[17px] font-extrabold tabular-nums ${TONE[tone]}`}>{count > 99 ? "99+" : count}</span>
        <span className="min-w-0 flex-1">
          <span className={`block text-base font-bold ${TITLE}`}>{title}</span>
          <span className={`block truncate text-sm ${SOFT}`}>{hint}</span>
        </span>
        {children || <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />}
      </Link>
    </li>
  );
}
