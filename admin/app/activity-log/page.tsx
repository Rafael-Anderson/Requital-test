"use client";

import PhoneFilter from "@/components/phone/PhoneFilter";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
import { formatAmount } from "@/lib/money";
import Money from "@/components/Money";
import { useShopCurrency } from "@/lib/useShopCurrency";
import PageTitle from "@/components/ui/PageTitle";

const PAGE_SIZE = 25;

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Logged in",
  "product.price_changed": "Changed price",
  "product.status_changed": "Changed status",
  "product.deleted": "Deleted product",
  "product.bulk_status_changed": "Bulk status change",
  "product.bulk_price_changed": "Bulk price change",
  "order.status_changed": "Changed order status",
  "collection.deleted": "Deleted collection",
  "discount.deleted": "Deleted discount",
  "biolink.deleted": "Deleted bio link",
};

const ENTITY_TYPES = ["auth", "product", "order", "collection", "discount", "biolink"];

// currency is a parameter, not a hook: describe() is pure and module-level, and
// an audit entry stores only the before/after values, no currency.
function describe(entry: AuditLogEntry, currency: string | null): ReactNode {
  const before = entry.before as Record<string, unknown> | null;
  const after = entry.after as Record<string, unknown> | null;
  const metadata = entry.metadata as Record<string, unknown> | null;

  switch (entry.action) {
    case "product.price_changed":
      return (
        <>
          {formatAmount(before?.price as string, currency) || "?"} →{" "}
          {after?.price != null && after.price !== "" ? <Money amount={after.price as string} currency={currency} /> : "?"}
        </>
      );
    case "product.status_changed":
      return `${before?.status ?? "?"} → ${after?.status ?? "?"}`;
    case "product.deleted":
      return `"${before?.name ?? "?"}" (${before?.sku ?? "no sku"})`;
    case "product.bulk_status_changed":
      return `${(metadata?.updated as number) ?? "?"} product(s) → ${after?.status ?? "?"}`;
    case "product.bulk_price_changed": {
      const ids = metadata?.updated as number[] | undefined;
      return `${ids?.length ?? "?"} product(s), ${metadata?.field} ${metadata?.mode} ${metadata?.value}`;
    }
    case "order.status_changed":
      return `${before?.status ?? "?"} → ${after?.status ?? "?"}`;
    case "collection.deleted":
      return `"${before?.name ?? "?"}"`;
    case "discount.deleted":
      return `"${before?.code ?? "?"}"`;
    case "biolink.deleted":
      return `"${before?.label ?? "?"}"`;
    default:
      return "";
  }
}

export default function ActivityLogPage() {
  const currency = useShopCurrency();
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState("");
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
  }, [page, entityType, actorFilter]);

  useEffect(() => {
    setPage(1);
  }, [entityType, actorFilter]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    listAuditLogActors().then(setActors).catch(() => setActors([]));
  }, []);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <PageShell>
      <BackButton href="/" />
      <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Activity Log</PageTitle>
        <PhoneFilter active={Boolean(entityType || actorFilter)}>
        <div className="flex items-center gap-2.5 max-md:flex-col max-md:items-stretch">
          <select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"
          >
            <option value="">All entities</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            className="h-9 border border-border dark:border-white/15 rounded-[10px] px-3 text-[13.5px] font-semibold bg-surface dark:bg-zinc-900 transition-colors hover:border-[#D3D8D7] dark:hover:border-white/30 cursor-pointer"
          >
            <option value="">All staff</option>
            {actors.map((a) => (
              <option key={a.id ?? `l${a.name}`} value={a.id !== null ? `u${a.id}` : `l${a.name}`}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        </PhoneFilter>
      </div>
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <Table stickyFirst>
        <THead>
          <tr>
            <TH>Action</TH>
            <TH>Entity</TH>
            <TH>Details</TH>
            <TH className="w-32">By</TH>
            <TH className="w-40">When</TH>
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
                <EmptyState title="No activity yet" description="Meaningful admin actions will show up here." />
              </td>
            </tr>
          ) : (
            entries.map((e) => (
              <TR key={e.id}>
                <TD className="text-[13.5px] font-semibold text-text-primary dark:text-zinc-100">{ACTION_LABELS[e.action] ?? e.action}</TD>
                <TD className="text-text-muted text-[13px]">
                  {e.entityType}
                  {e.entityId ? ` #${e.entityId}` : ""}
                </TD>
                <TD className="text-[13px] text-text-muted">{describe(e, currency)}</TD>
                <TD className="text-text-muted text-[13px]">{e.actorName}</TD>
                <TD className="text-xs text-text-faint">{new Date(e.createdAt).toLocaleString()}</TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>

      {entries !== null && entries.length > 0 && (
        <div className="flex items-center justify-between mt-3 text-[13px] text-text-faint">
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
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
