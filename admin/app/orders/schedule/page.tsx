"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import OrdersTabs from "@/components/OrdersTabs";
import { SOFT, TITLE } from "@/components/phone/look";
import BackButton from "@/components/ui/BackButton";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import SegmentedToggle from "@/components/ui/SegmentedToggle";
import Select from "@/components/ui/Select";
import Skeleton from "@/components/ui/Skeleton";
import { canOpen, isOnePlace } from "@/lib/access";
import { getFullness } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { addDays, dayName, nearDayName, WAYS, type DayLoad, type FullnessAnswer, type Way } from "@/lib/order-limits";
import { useOutletFilter } from "@/lib/outlet-context";

const DAYS = 14;
const POLL_MS = 60_000;
const LIMITS_PAGE = "/settings/fulfilment/order-limits";

// How full the next days are, for one branch: every order counts, wherever it was sold.
export default function HowFullPage() {
  const { user } = useAuth();
  const { outlets, selectedOutletId, loading } = useOutletFilter();
  const [picked, setPicked] = useState<number | null>(null);
  const [way, setWay] = useState<Way>("delivery");
  const [from, setFrom] = useState<string | undefined>();
  const [data, setData] = useState<FullnessAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const outletId = picked ?? selectedOutletId ?? outlets[0]?.id ?? null;

  const latest = useRef(0);
  const load = useCallback(() => {
    if (!outletId) return;
    const mine = ++latest.current;
    getFullness(outletId, from, DAYS)
      .then((d) => {
        if (mine !== latest.current) return;
        setData(d);
        setFailed(false);
      })
      .catch(() => mine === latest.current && setFailed(true));
  }, [outletId, from]);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const first = data?.days[0]?.day;
  return (
    <PageShell>
      <BackButton href="/orders" />
      <PageTitle className="mb-4 text-2xl font-semibold">How full each day is</PageTitle>
      <OrdersTabs />
      <div className="mt-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedToggle value={way} onChange={setWay} options={WAYS} />
          {!isOnePlace(user) && outlets.length > 1 && outletId && (
            <div className="w-full sm:w-56">
              <Select aria-label="Branch" value={outletId} onChange={(e) => setPicked(Number(e.target.value))}>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {data && first && (
            <div className="flex items-center gap-2 max-md:w-full max-md:justify-between sm:ms-auto">
              <Button aria-label="Earlier days" className="max-md:size-11" onClick={() => setFrom(addDays(first, -DAYS))}>
                <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </Button>
              <span className={`text-sm font-semibold ${TITLE}`}>
                {dayName(first)} to {dayName(addDays(first, DAYS - 1))}
              </span>
              <Button aria-label="Later days" className="max-md:size-11" onClick={() => setFrom(addDays(first, DAYS))}>
                <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>

        {failed && !data ? (
          <Card>
            <LoadFailed what="the days" onRetry={load} />
          </Card>
        ) : !loading && !outletId ? (
          <Card>
            <EmptyState title="Add a branch first" />
          </Card>
        ) : !data ? (
          <div role="status" aria-label="Loading the days" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <Skeleton key={n} className="h-28 w-full rounded-[18px]" />
            ))}
          </div>
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.days.map((d) => (
                <Day key={`${d.day}-${way}`} day={d.day} today={data.today} load={d[way]} />
              ))}
            </ul>
            <p className={`text-sm ${SOFT}`}>
              An order without a date counts on the day it came in.{" "}
              {canOpen(user, LIMITS_PAGE) && (
                <Link href={LIMITS_PAGE} className="text-accent-text underline underline-offset-2 dark:text-accent">
                  Change your order limits
                </Link>
              )}
            </p>
          </>
        )}
      </div>
    </PageShell>
  );
}

function Count({ orders, limit, big }: { orders: number; limit: number | null; big?: boolean }) {
  const full = limit !== null && orders >= limit;
  return (
    <span className={`shrink-0 tabular-nums ${big ? "text-base font-bold" : "text-sm font-semibold"} ${full ? "text-danger-text dark:text-red-400" : TITLE}`}>
      {limit === null ? `${orders} ${orders === 1 ? "order" : "orders"}` : `${orders} of ${limit}`}
      {full && (orders > limit ? ", over" : ", full")}
    </span>
  );
}

function Bar({ orders, limit }: { orders: number; limit: number }) {
  const share = Math.min(100, Math.round((orders / limit) * 100));
  return (
    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-border-light dark:bg-white/10" aria-hidden="true">
      <span className={`block h-full rounded-full ${share >= 100 ? "bg-red-500" : share >= 80 ? "bg-amber-500" : "bg-accent"}`} style={{ width: `${share}%` }} />
    </span>
  );
}

function Day({ day, today, load }: { day: string; today: string; load: DayLoad }) {
  const [open, setOpen] = useState(false);
  // Closed up, only the times that already have orders; opened, the free ones as well.
  const all = load.slots.filter((s) => s.limit !== null || s.orders > 0);
  const busy = all.filter((s) => s.orders > 0);
  const slots = open ? all : busy;
  const head = (
    <span className="flex w-full min-w-0 items-center gap-3">
      <span className="min-w-0 flex-1 text-start">
        <span className={`block text-base font-bold ${TITLE}`}>{nearDayName(day, today)}</span>
        {load.name && <span className={`block truncate text-sm ${SOFT}`}>{load.name}</span>}
      </span>
      {load.closed && <span className="shrink-0 rounded-full bg-border-light px-2.5 py-1 text-sm font-semibold text-text-secondary dark:bg-white/10 dark:text-zinc-200">Closed</span>}
      {(!load.closed || load.orders > 0) && <Count big orders={load.orders} limit={load.closed ? null : load.limit} />}
    </span>
  );
  return (
    <li className="min-w-0">
      <Card className="h-full !p-4">
        {all.length > busy.length ? (
          <button type="button" aria-expanded={open} title={open ? "Show only times with orders" : "Show every time"} onClick={() => setOpen((v) => !v)} className="flex min-h-11 w-full cursor-pointer items-center gap-2">
            {head}
            <ChevronDown className={`size-5 shrink-0 transition-transform ${SOFT} ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        ) : (
          <div className="flex min-h-11 items-center">{head}</div>
        )}
        {!load.closed && load.limit !== null && load.limit > 0 && <Bar orders={load.orders} limit={load.limit} />}
        {(slots.length > 0 || load.otherTimes > 0) && (
          <ul className="mt-3 space-y-2.5 border-t border-border-light pt-3 dark:border-white/10">
            {slots.map((s) => (
              <li key={s.slot}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className={`text-sm tabular-nums ${SOFT}`}>{s.slot}</span>
                  <Count orders={s.orders} limit={s.limit} />
                </span>
                {s.limit !== null && s.limit > 0 && <Bar orders={s.orders} limit={s.limit} />}
              </li>
            ))}
            {load.otherTimes > 0 && (
              <li className="flex items-baseline justify-between gap-3">
                <span className={`text-sm ${SOFT}`}>No time, or another time</span>
                <Count orders={load.otherTimes} limit={null} />
              </li>
            )}
          </ul>
        )}
      </Card>
    </li>
  );
}
