"use client";

import CreateButton from "@/components/phone/CreateButton";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { listOutlets, deleteOutlet } from "@/lib/api";
import type { Outlet } from "@/lib/types";
import { THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import ScrollFade from "@/components/ui/ScrollFade";
import { TableSkeleton } from "@/components/ui/Skeleton";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardList, CardListItem, CardRowMenu } from "@/components/ui/CardList";
import Button from "@/components/ui/Button";
import StatusBadge from "@/components/StatusBadge";
import OutletFormModal from "@/components/OutletFormModal";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import Tooltip from "@/components/ui/Tooltip";
import { confirmDialog } from "@/lib/dialogs";

function locationLabel(outlet: Outlet): string {
  const region = outlet.region?.nameEn;
  if (outlet.area && region) return `${outlet.area}, ${region}`;
  return outlet.area ?? region ?? "-";
}

export default function SettingsOutletsPage() {
  const [outlets, setOutlets] = useState<Outlet[] | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const toast = useToast();

  const [error, setError] = useState<string | null>(null);

  // `latest` drops a superseded response; a failure ends in an error with Try again.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    listOutlets()
      .then((list) => {
        if (mine !== latest.current) return;
        setOutlets(list);
        setError(null);
      })
      .catch((err) => {
        if (mine !== latest.current) return;
        setError(err instanceof Error ? err.message : "Failed to load branches");
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleDelete(outlet: Outlet) {
    if (!(await confirmDialog({ message: `Delete "${outlet.name}"? This only works if it has no orders or assigned users.`, confirmLabel: "Delete", destructive: true }))) return;
    try {
      await deleteOutlet(outlet.id);
      toast(`"${outlet.name}" deleted`);
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to delete outlet", "error");
    }
  }

  return (
    <PageShell>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h2 className="max-md:hidden text-lg font-bold text-text-primary dark:text-zinc-50">Branches</h2>
        <CreateButton label="New outlet" onClick={() => setShowCreateModal(true)}>
          <Button variant="primary" onClick={() => setShowCreateModal(true)}>
            <Plus className="size-4 inline -mt-0.5 me-1" />
            New outlet
          </Button>
        </CreateButton>
      </div>

      {/* Its own sideways scroller with an edge fade (not the shared Table's
          silent overflow), so every column is reachable and visibly so. */}
      {outlets !== null && outlets.length > 0 && (
        <CardList>
          {outlets.map((o) => (
            <CardListItem
              key={o.id}
              href={`/settings/outlets/${o.id}/edit`}
              openLabel={`Edit ${o.name}`}
              actions={
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge status={o.isOpen ? "open" : "closed"} />
                  <CardRowMenu
                    label={`More actions for ${o.name}`}
                    items={[{ label: "Delete", icon: <Trash2 className="size-3.5" />, onClick: () => handleDelete(o), danger: true }]}
                  />
                </div>
              }
            >
              <div className="truncate text-sm font-semibold text-text-primary dark:text-zinc-100">{o.name}</div>
              <div className="truncate text-xs text-text-muted">{locationLabel(o)}</div>
              <div className="mt-0.5 text-xs text-text-muted">
                Delivery {o.deliveryEnabled ? (o.deliveryRadiusKm ? `${o.deliveryRadiusKm}km` : "on") : "off"} · Pickup {o.pickupEnabled ? "on" : "off"}
                {o.closedOverride ? " · manual" : ""}
              </div>
            </CardListItem>
          ))}
        </CardList>
      )}

      <ScrollFade
        className={`rounded-2xl border border-border bg-surface dark:border-white/10 dark:bg-zinc-900 ${
          outlets !== null && outlets.length > 0 ? "hidden md:block" : ""
        }`}
      >
      <table className="w-full min-w-[640px] whitespace-nowrap text-sm">
        <THead>
          <tr>
            <TH>Name</TH>
            <TH>Status</TH>
            <TH>Location</TH>
            <TH>Delivery</TH>
            <TH>Pickup</TH>
            <TH></TH>
            <TH></TH>
          </tr>
        </THead>
        <TBody>
          {outlets === null ? (
            <tr>
              <td colSpan={7}>
                {error ? <LoadFailed what="branches" onRetry={refresh} /> : <TableSkeleton rows={3} cols={7} />}
              </td>
            </tr>
          ) : (
            outlets.map((o) => (
              <TR key={o.id}>
                <TD className="font-medium">{o.name}</TD>
                <TD>
                  <StatusBadge status={o.isOpen ? "open" : "closed"} />
                  {o.closedOverride && (
                    <span className="ms-1.5 text-xs text-text-faint">(manual)</span>
                  )}
                </TD>
                <TD className="text-text-muted">{locationLabel(o)}</TD>
                <TD className="text-text-muted">
                  {o.deliveryEnabled ? (o.deliveryRadiusKm ? `Yes · ${o.deliveryRadiusKm}km` : "Yes") : "No"}
                </TD>
                <TD className="text-text-muted">{o.pickupEnabled ? "Yes" : "No"}</TD>
                <TD>
                  <Tooltip label={`Edit ${o.name}`}>
                    <Link
                      href={`/settings/outlets/${o.id}/edit`}
                      className="inline-flex p-1.5 rounded text-text-muted hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                      aria-label={`Edit ${o.name}`}
                    >
                      <Pencil className="size-4" />
                    </Link>
                  </Tooltip>
                </TD>
                <TD>
                  <Tooltip label={`Delete ${o.name}. This cannot be undone.`} align="end">
                    <button
                      onClick={() => handleDelete(o)}
                      className="p-1.5 rounded text-text-muted hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors cursor-pointer"
                      aria-label={`Delete ${o.name}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </Tooltip>
                </TD>
              </TR>
            ))
          )}
        </TBody>
      </table>
      </ScrollFade>

      {showCreateModal && <OutletFormModal onClose={() => setShowCreateModal(false)} />}
    </PageShell>
  );
}
