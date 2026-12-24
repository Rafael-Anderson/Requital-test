"use client";

import CreateButton from "@/components/phone/CreateButton";
import PageTitle from "@/components/ui/PageTitle";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Banknote, Check, Motorbike, Pencil, Phone, Plus } from "lucide-react";
import { getRiderBoard } from "@/lib/api";
import { canOpen } from "@/lib/access";
import { useAuth } from "@/lib/auth-context";
import { useOutletFilter } from "@/lib/outlet-context";
import { relativeTime } from "@/lib/format";
import { currencyDecimals, formatMoney } from "@/lib/money";
import { initials, type BoardRider, type CashHeld, type RiderBoard } from "@/lib/riders";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import LoadFailed from "@/components/ui/LoadFailed";
import Money from "@/components/Money";
import PageShell from "@/components/ui/PageShell";
import Skeleton from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import OrdersTabs from "@/components/OrdersTabs";
import OnTheWay from "@/components/riders/OnTheWay";
import CashReceivedModal from "@/components/riders/CashReceivedModal";

const POLL_MS = 15_000;
const CARD = "rounded-[18px] border border-border bg-surface dark:border-white/10 dark:bg-zinc-900";
const TITLE = "text-text-primary dark:text-zinc-50";
const SOFT = "text-text-muted dark:text-zinc-400";

const seen = (r: BoardRider) => {
  if (!r.active) return "Switched off";
  if (!r.userId) return "No login yet";
  if (r.invitePending) return "Invite not used yet";
  if (r.isOnline) return "Online";
  return r.lastSeenAt ? `Offline, last seen ${relativeTime(r.lastSeenAt)}` : "Offline";
};
const areas = (r: BoardRider) => (r.areas.length ? r.areas.join(", ") : "Every area");

// One total per currency, in whole minor units: never one sum across currencies.
function totals(riders: BoardRider[]): CashHeld[] {
  const by = new Map<string, CashHeld>();
  for (const h of riders.flatMap((r) => r.cashHeld)) {
    const unit = 10 ** currencyDecimals(h.currency);
    const t = by.get(h.currency) ?? { currency: h.currency, amount: "0", deliveries: 0 };
    by.set(h.currency, {
      ...t,
      amount: ((Math.round(Number(t.amount) * unit) + Math.round(Number(h.amount) * unit)) / unit).toFixed(currencyDecimals(h.currency)),
      deliveries: t.deliveries + h.deliveries,
    });
  }
  return [...by.values()];
}

function Avatar({ rider }: { rider: BoardRider }) {
  return (
    <span className={`relative flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-tint text-sm font-bold text-accent-text dark:bg-accent/20 dark:text-brand-mint ${rider.active ? "" : "opacity-50"}`}>
      {initials(rider.name)}
      {rider.isOnline && <span className="absolute -bottom-0.5 -end-0.5 size-3.5 rounded-full border-2 border-surface bg-success dark:border-zinc-900" />}
    </span>
  );
}

function Fact({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="min-w-0">
      <dd className="text-[22px] font-extrabold leading-tight tabular-nums md:text-2xl">{value}</dd>
      <dt className="mt-0.5 text-[13px] text-white/70">{label}</dt>
    </div>
  );
}

export default function RiderBoardView({ reloadKey, onAdd, onEdit }: { reloadKey: number; onAdd: () => void; onEdit: (r: BoardRider) => void }) {
  const { user } = useAuth();
  const { selectedOutletId, outlets } = useOutletFilter();
  const [board, setBoard] = useState<RiderBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [taking, setTaking] = useState<{ rider: BoardRider; held: CashHeld } | null>(null);
  const [all, setAll] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(() => {
    const mine = ++latest.current;
    getRiderBoard(selectedOutletId)
      .then((b) => {
        if (mine !== latest.current) return;
        setBoard(b);
        setFailed(false);
      })
      .catch(() => mine === latest.current && setFailed(true));
  }, [selectedOutletId]);

  useEffect(() => {
    refresh();
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [refresh, reloadKey]);

  const riders = [...(board?.riders ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || Number(b.isOnline) - Number(a.isOnline) || a.name.localeCompare(b.name));
  const held = totals(riders);
  const branches = (r: BoardRider) => r.outletIds.map((id) => outlets.find((o) => o.id === id)?.name).filter(Boolean).join(", ");
  const manyBranches = outlets.length > 1;
  const handovers = board?.handovers ?? [];
  const shown = all ? handovers : handovers.slice(0, 8);

  const cash = (r: BoardRider, wide: boolean) =>
    r.cashHeld.map((h) => (
      <div key={h.currency} className={wide ? "flex items-center justify-end gap-3" : "mt-3 flex items-center justify-between gap-3 border-t border-border-light pt-3 dark:border-white/10"}>
        <span className="min-w-0">
          <span className={`block font-bold tabular-nums ${wide ? "" : "text-[17px]"} ${TITLE}`}>
            <Money amount={h.amount} currency={h.currency} />
          </span>
          <span className={`block text-xs ${SOFT}`}>
            {wide ? "" : "Cash held, "}
            {h.deliveries} {h.deliveries === 1 ? "delivery" : "deliveries"}
          </span>
        </span>
        <Button variant={wide ? "secondary" : "primary"} size={wide ? "sm" : undefined} className={wide ? "shrink-0" : "min-h-12 shrink-0 rounded-[14px]"} aria-label={`Cash received from ${r.name}`} onClick={() => setTaking({ rider: r, held: h })}>
          Cash received
        </Button>
      </div>
    ));
  const edit = (r: BoardRider) =>
    !r.userId && (
      <button type="button" aria-label={`Edit ${r.name}`} onClick={() => onEdit(r)} className={`flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-black/5 md:size-9 dark:hover:bg-white/10 ${SOFT}`}>
        <Pencil className="size-4" aria-hidden="true" />
      </button>
    );

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/orders" />} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <PageTitle className="text-2xl font-semibold">Riders</PageTitle>
        {/* Accounts live in one place: the Team page. Someone who cannot open it
            can still add a driver without a login, as before. */}
        {canOpen(user, "/settings/users") ? (
          <CreateButton label="Add a rider" href="/settings/users"><Link href="/settings/users" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover">
            <Plus className="size-4" aria-hidden="true" />
            Add a rider
          </Link></CreateButton>
        ) : (
          <CreateButton label="Add driver" onClick={onAdd}><Button variant="primary" onClick={onAdd}>
            <Plus className="-mt-0.5 me-1 inline size-4" />
            Add driver
          </Button></CreateButton>
        )}
      </div>
      <OrdersTabs />

      {!board ? (
        failed ? (
          <div className={CARD}>
            <LoadFailed what="riders" onRetry={refresh} />
          </div>
        ) : (
          <div role="status" aria-label="Loading" className="space-y-3">
            <Skeleton className="h-[94px] w-full rounded-[18px]" />
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[88px] w-full rounded-[18px]" />
            ))}
          </div>
        )
      ) : (
        <>
          {failed && (
            <p role="status" className="mb-3 rounded-xl bg-warning-bg px-3 py-2.5 text-sm font-semibold text-warning-text dark:bg-amber-500/15 dark:text-amber-300">
              No answer from the server. This is the last known state
            </p>
          )}
          {riders.length === 0 ? (
            <div className={CARD}>
              <EmptyState title="No riders yet" description="Add a rider on Team and roles, send them the invite link, and they show here." />
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-[18px] bg-brand-ink px-5 py-4 text-white md:grid-cols-4 dark:bg-platform-surface">
                <Fact label="Online now" value={riders.filter((r) => r.isOnline).length} />
                <Fact label="Orders with riders" value={riders.reduce((n, r) => n + r.activeOrders, 0)} />
                <Fact label="Delivered today" value={riders.reduce((n, r) => n + r.deliveredToday, 0)} />
                <Fact
                  label="Cash held"
                  value={
                    held.length
                      ? held.map((h) => (
                          <span key={h.currency} className="block whitespace-nowrap">
                            <Money amount={h.amount} currency={h.currency} />
                          </span>
                        ))
                      : "None"
                  }
                />
              </dl>
              <OnTheWay outletId={selectedOutletId} />

              <ul aria-label="Riders" className="mt-4 space-y-3 md:hidden">
                {riders.map((r) => (
                  <li key={r.id} className={`${CARD} p-4`}>
                    <div className="flex items-center gap-3">
                      <Avatar rider={r} />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-[17px] font-bold ${TITLE}`}>{r.name}</p>
                        <p className={`truncate text-sm ${r.isOnline ? "font-semibold text-[#157a55] dark:text-emerald-400" : SOFT}`}>{seen(r)}</p>
                      </div>
                      {edit(r)}
                      <a href={`tel:${r.phone}`} aria-label={`Call ${r.name}`} className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint">
                        <Phone className="size-[18px]" aria-hidden="true" />
                      </a>
                    </div>
                    <p className={`mt-3 text-[15px] ${TITLE}`}>
                      <strong>{r.activeOrders}</strong> {r.activeOrders === 1 ? "order" : "orders"} now, <strong>{r.deliveredToday}</strong> delivered today
                    </p>
                    <p className={`mt-0.5 text-sm ${SOFT}`}>{[areas(r), manyBranches && branches(r)].filter(Boolean).join(" · ")}</p>
                    {cash(r, false)}
                  </li>
                ))}
              </ul>

              <Table className="mt-4 hidden md:block">
                <THead>
                  <tr>
                    <TH>Rider</TH>
                    <TH>Areas</TH>
                    <TH className="w-28">Orders now</TH>
                    <TH className="w-32">Delivered today</TH>
                    <TH className="w-72 text-end">Cash held</TH>
                    <TH className="w-12" />
                  </tr>
                </THead>
                <TBody>
                  {riders.map((r) => (
                    <TR key={r.id}>
                      <TD>
                        <div className="flex items-center gap-3">
                          <Avatar rider={r} />
                          <div className="min-w-0">
                            <span className={`block font-semibold ${TITLE}`}>{r.name}</span>
                            <span className={`block text-xs ${r.isOnline ? "font-semibold text-[#157a55] dark:text-emerald-400" : SOFT}`}>{seen(r)}</span>
                            <span className={`block text-xs ${SOFT}`}>{r.phone}</span>
                          </div>
                        </div>
                      </TD>
                      <TD className={SOFT}>
                        {areas(r)}
                        {manyBranches && <span className="block text-xs">{branches(r)}</span>}
                      </TD>
                      <TD className="tabular-nums">{r.activeOrders}</TD>
                      <TD className="tabular-nums">{r.deliveredToday}</TD>
                      <TD>{r.cashHeld.length ? cash(r, true) : <span className={`block text-end ${SOFT}`}>None</span>}</TD>
                      <TD>{edit(r)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </>
          )}

          {(riders.length > 0 || handovers.length > 0) && (
            <section className="mt-7">
              <h2 className={`text-[17px] font-bold ${TITLE}`}>Cash received</h2>
              {handovers.length === 0 ? (
                <div className={`${CARD} mt-3 flex items-center gap-3 p-4`}>
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent dark:bg-accent/20 dark:text-brand-mint">
                    {held.length ? <Banknote className="size-5" aria-hidden="true" /> : <Motorbike className="size-5" aria-hidden="true" />}
                  </span>
                  <p className={`text-sm ${SOFT}`}>Nothing yet. When a rider hands in cash, press Cash received and it is listed here.</p>
                </div>
              ) : (
                <>
                  <ul className={`${CARD} mt-3 divide-y divide-border-light dark:divide-white/10`}>
                    {shown.map((h) => {
                      const off = Number(h.difference);
                      return (
                        <li key={h.id} className="flex items-start justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <p className={`flex items-center gap-1.5 font-semibold ${TITLE}`}>
                              {off === 0 && <Check className="size-4 shrink-0 text-success" strokeWidth={2.6} aria-hidden="true" />}
                              <span className="truncate">{h.name}</span>
                            </p>
                            <p className={`text-sm ${SOFT}`}>
                              {new Date(h.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                              {h.receivedBy && `, received by ${h.receivedBy}`}
                            </p>
                            {off !== 0 && (
                              <p className="text-sm font-semibold text-warning-text dark:text-amber-300">
                                {formatMoney(Math.abs(off), h.currency)} {off < 0 ? "less" : "more"} than expected
                              </p>
                            )}
                            {h.note && <p className={`break-words text-sm ${SOFT}`}>{h.note}</p>}
                          </div>
                          <span className={`shrink-0 font-bold tabular-nums ${TITLE}`}>
                            <Money amount={h.received} currency={h.currency} />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {!all && handovers.length > shown.length && (
                    <Button variant="secondary" className="mt-3" onClick={() => setAll(true)}>
                      Show {handovers.length - shown.length} more
                    </Button>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}

      {taking && (
        <CashReceivedModal rider={taking.rider} held={taking.held} outletId={selectedOutletId} onClose={() => setTaking(null)} onChanged={refresh} />
      )}
    </PageShell>
  );
}
