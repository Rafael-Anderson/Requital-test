"use client";

import PhoneFilter from "@/components/phone/PhoneFilter";
import { useCallback, useEffect, useRef, useState } from "react";
import { listAuditLog, listAuditLogActors } from "@/lib/api";
import type { AuditLogEntry } from "@/lib/types";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import BackButton from "@/components/ui/BackButton";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import PageShell from "@/components/ui/PageShell";
import { AREAS, actionLabel, describeChange, subjectOf } from "@/lib/activity";
import { useBooksOn } from "@/lib/useBooks";
import { useShopTimezone } from "@/lib/useShopTimezone";
import { useShopCurrency } from "@/lib/useShopCurrency";
import PageTitle from "@/components/ui/PageTitle";

const PAGE_SIZE = 25;

export default function ActivityLogPage() {
  const currency = useShopCurrency();
  const booksOn = useBooksOn();
  const timeZone = useShopTimezone();
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [actors, setActors] = useState<{ id: number | null; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  // `latest` drops a response a newer refresh has superseded; a failure ends in
  // an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listAuditLog({
        page,
        pageSize: PAGE_SIZE,
        entityType: entityType || undefined,
        from: from || undefined,
        to: to || undefined,
        // "u<id>" is a staff member, "l<label>" an actor with no user (system, driver).
        actorUserId: actorFilter.startsWith("u") ? Number(actorFilter.slice(1)) : undefined,
        actorLabel: actorFilter.startsWith("l") ? actorFilter.slice(1) : undefined,
      })
      .then((result) => {
        if (mine !== latest.current) return;
        setEntries(result.data);
        setTotal(result.total);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load activity log");
      });
  }, [page, entityType, actorFilter, from, to]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    listAuditLogActors().then(setActors).catch(() => setActors([]));
  }, []);

  const filtered = Boolean(entityType || actorFilter || from || to);
  // Every filter starts again at the first page.
  const change = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setPage(1);
  };
  const clear = () => {
    for (const set of [setEntityType, setActorFilter, setFrom, setTo]) set("");
    setPage(1);
  };
  const when = (at: string) => new Date(at).toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <PageShell>
      <BackButton href="/" />
      <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Activity Log</PageTitle>
        <PhoneFilter active={filtered}>
        <div className="flex flex-wrap items-center gap-2.5 max-md:flex-col max-md:items-stretch">
          <select
            value={entityType}
            onChange={change(setEntityType)}
            aria-label="What was changed"
            className="h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"
          >
            <option value="">Everything</option>
            {AREAS.filter((a) => booksOn || a.label !== "Money and books").map((a) => (
              <option key={a.label} value={a.kinds.join(",")}>
                {a.label}
              </option>
            ))}
          </select>
          <select
            value={actorFilter}
            onChange={change(setActorFilter)}
            aria-label="Who changed it"
            className="h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"
          >
            <option value="">Everyone</option>
            {actors.map((a) => (
              <option key={a.id ?? `l${a.name}`} value={a.id !== null ? `u${a.id}` : `l${a.name}`}>
                {a.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-[13px] text-text-muted max-md:justify-between max-md:text-[15px]">
            From
            <input type="date" value={from} max={to || undefined} onChange={change(setFrom)} className={"h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"} />
          </label>
          <label className="flex items-center gap-2 text-[13px] text-text-muted max-md:justify-between max-md:text-[15px]">
            To
            <input type="date" value={to} min={from || undefined} onChange={change(setTo)} className={"h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"} />
          </label>
          {filtered && (
            <Button size="sm" variant="secondary" onClick={clear}>
              Clear filters
            </Button>
          )}
        </div>
        </PhoneFilter>
      </div>
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <Table stickyFirst>
        <THead>
          <tr>
            <TH>What happened</TH>
            <TH>To</TH>
            <TH>Details</TH>
            <TH className="w-40">By</TH>
            <TH className="w-48">When</TH>
          </tr>
        </THead>
        <TBody>
          {entries === null ? (
            error ? (
              <tr>
                <td colSpan={5}>
                  <LoadFailed what="the activity log" onRetry={refresh} />
                </td>
              </tr>
            ) : (
              <tr>
                <td colSpan={5}>
                  <TableSkeleton rows={10} cols={5} />
                </td>
              </tr>
            )
          ) : entries.length === 0 && !error ? (
            <tr>
              <td colSpan={5}>
                {filtered ? <EmptyState title="Nothing matches" description="Try other dates or clear the filters." /> : <EmptyState title="No activity yet" description="Changes you and your team make show up here." />}
              </td>
            </tr>
          ) : (
            entries.map((e) => (
              <TR key={e.id}>
                <TD className="text-[13.5px] font-semibold text-text-primary dark:text-zinc-100">{actionLabel(e.action)}</TD>
                <TD className="text-text-muted text-[13px] max-md:text-sm">
                  {subjectOf(e)}
                </TD>
                <TD className="text-[13px] max-md:text-sm text-text-muted">{describeChange(e, currency)}</TD>
                <TD className="text-text-muted text-[13px] max-md:text-sm">{e.actorName}</TD>
                <TD className="text-xs max-md:text-sm text-text-faint">{when(e.createdAt)}</TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>

      {entries !== null && entries.length > 0 && (
        <div className="flex items-center justify-between mt-3 text-[13px] max-md:text-sm text-text-faint">
          <span>
            {(page - 1) * PAGE_SIZE + 1} to {Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </PageShell>
  );
}
