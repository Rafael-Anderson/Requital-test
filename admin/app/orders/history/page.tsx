"use client";

import PhoneFilter from "@/components/phone/PhoneFilter";
import { orderTypeLabel } from "@/lib/delivery-assignment";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { bulkUpdateOrderStatus, listOrders,
  downloadExport,
} from "@/lib/api";
import { ORDER_STATUSES, type Order, type OrderStatus } from "@/lib/types";
import { useOutletFilter } from "@/lib/outlet-context";
import { useRowSelection } from "@/lib/useRowSelection";
import { downloadCsv } from "@/lib/csv";
import StatusBadge from "@/components/StatusBadge";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton } from "@/components/ui/Skeleton";
import EmptyState from "@/components/ui/EmptyState";
import LoadFailed from "@/components/ui/LoadFailed";
import { CardList, CardListItem, CardListSkeleton } from "@/components/ui/CardList";
import Button from "@/components/ui/Button";
import Checkbox from "@/components/ui/Checkbox";
import BulkActionBar from "@/components/ui/BulkActionBar";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { useToast } from "@/components/ui/Toast";
import BackButton from "@/components/ui/BackButton";
import BranchBar from "@/components/BranchBar";
import OrdersTabs from "@/components/OrdersTabs";
import OrderDetailModal from "@/components/OrderDetailModal";
import PageShell from "@/components/ui/PageShell";
import { isMarketplaceChannel, providerLabel } from "@/lib/channels";
import { GiftTag } from "@/components/GiftBanner";
import OrderSourceTag from "@/components/OrderSourceTag";
import OrderSourceControls from "@/components/OrderSourceControls";
import { parseSortParam, parseSourcesParam, parseUdoraShopsParam, withSourceParams } from "@/lib/order-sources";
import { useUdoraFilterShops } from "@/lib/useUdoraFilterShops";
import { useTillOn } from "@/lib/useTill";
import Money from "@/components/Money";
import PageTitle from "@/components/ui/PageTitle";

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

export default function OrderHistoryPage() {
  return (
    <Suspense fallback={null}>
      <OrderHistoryContent />
    </Suspense>
  );
}

// useSearchParams() (source filter and sort in the URL) needs a Suspense
// boundary in Next 16, same split as the orders board.
function OrderHistoryContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const sourcesParam = searchParams.get("sources");
  const sortParam = searchParams.get("sort");
  const sources = useMemo(() => parseSourcesParam(sourcesParam), [sourcesParam]);
  // Udora shop sub-filter (?udoraShops=1,2) and its options.
  const udoraShopsParam = searchParams.get("udoraShops");
  const udoraShops = useMemo(() => parseUdoraShopsParam(udoraShopsParam), [udoraShopsParam]);
  const udoraShopOptions = useUdoraFilterShops();
  const sort = parseSortParam(sortParam);
  const tillOn = useTillOn();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const { selectedOutletId } = useOutletFilter();
  const toast = useToast();
  const visibleIds = useMemo(() => (orders ?? []).map((o) => o.id), [orders]);
  const selection = useRowSelection(visibleIds);
  const [bulkStatus, setBulkStatus] = useState<OrderStatus | "">("");
  const [bulkBusy, setBulkBusy] = useState(false);

  // Debounce: wait for typing to pause before it becomes the actual query.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Any new search term or outlet switch restarts from page 1 — a stale page
  // number from a previous, larger result set could be past the end of this one.
  useEffect(() => {
    setPage(1);
  }, [search, selectedOutletId, sourcesParam, sortParam, udoraShopsParam]);

  const refresh = useCallback(async () => {
    try {
      // Order History is the full record — every status, live or terminal,
      // shows here (the kanban board is the active-work view; they overlap
      // by design). No `statuses` filter is passed, so the backend applies
      // none and returns everything for this shop (within the selected outlet).
      const result = await listOrders({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        outletId: selectedOutletId ?? undefined,
        sources,
        udoraShops,
        sort: sort === "source" ? "source" : undefined,
      });
      setOrders(result.data);
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    }
  }, [page, search, selectedOutletId, sources, sort, udoraShops]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  async function handleBulkStatus() {
    if (!bulkStatus) {
      toast("Pick a status", "error");
      return;
    }
    setBulkBusy(true);
    try {
      const { succeeded, results } = await bulkUpdateOrderStatus(selection.selectedIds, bulkStatus);
      const failed = results.filter((r) => !r.success);
      if (failed.length > 0) {
        toast(`Updated ${succeeded}, ${failed.length} couldn't make that transition`, "error");
      } else {
        toast(`Updated ${succeeded} order${succeeded === 1 ? "" : "s"}`);
      }
      setBulkStatus("");
      selection.clear();
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to update orders", "error");
    } finally {
      setBulkBusy(false);
    }
  }

  // See the Customers page for why this sits alongside the bulk export rather
  // than replacing it: the bulk one exports the ticked rows, this one streams
  // every order from the server (ANL-11), which a selection could never do.
  async function handleExportAll() {
    try {
      await downloadExport("orders");
      toast("Export started");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to export orders", "error");
    }
  }

  function handleBulkExport() {
    const rows = (orders ?? []).filter((o) => selection.selected.has(o.id));
    downloadCsv(
      `orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ["Ref No", "Status", "Customer", "Type", "Payment Status", "Total", "Channel", "Placed At"],
      rows.map((o) => [
        o.id,
        o.status,
        o.customerName,
        orderTypeLabel(o) ?? "",
        o.paymentStatus,
        o.total,
        o.channel ?? "",
        new Date(o.createdAt).toLocaleString(),
      ]),
    );
    toast(`Exported ${rows.length} order${rows.length === 1 ? "" : "s"}`);
  }

  // Stand-in for the rows when there are none to show (also keeps a failed
  // first load from sitting on the skeleton forever).
  const placeholder =
    orders === null && error ? (
      <LoadFailed what="orders" onRetry={refresh} />
    ) : orders !== null && orders.length === 0 && !error ? (
      <EmptyState
        title={search ? "No matching orders" : "No orders yet"}
        description={
          search ? "Try a different ref no, name, or phone number." : "Orders will show up here once placed."
        }
      />
    ) : null;

  return (
    <PageShell>
      <BranchBar left={<BackButton href="/orders" />} />
      <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
        <PageTitle className="text-2xl font-semibold">Orders</PageTitle>
        <div className="relative w-full sm:w-72">
          <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-4 text-text-faint" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search ref no, customer, or phone…"
            className="w-full h-9 rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 ps-8 pe-3 text-sm shadow-sm shadow-black/5 outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
          />
        </div>
      </div>
      <OrdersTabs />

      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <BulkActionBar count={selection.selectedIds.length} onClear={selection.clear}>
        <select
          value={bulkStatus}
          onChange={(e) => setBulkStatus(e.target.value as OrderStatus | "")}
          className="border border-border dark:border-white/15 rounded px-2 py-1.5 text-sm dark:bg-zinc-900 cursor-pointer"
        >
          <option value="">Move to…</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <Button size="sm" variant="secondary" onClick={handleBulkStatus} disabled={bulkBusy}>
          Apply
        </Button>
        <Button size="sm" variant="secondary" onClick={handleBulkExport} disabled={bulkBusy}>
          Export CSV
        </Button>
      </BulkActionBar>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <PhoneFilter active={sources.length > 0 || udoraShops.length > 0}>
        <OrderSourceControls tillOn={tillOn}
          sources={sources}
          sort={sort}
          udoraShops={udoraShops}
          udoraShopOptions={udoraShopOptions}
          onChange={(next) => {
            const qs = withSourceParams(
              new URLSearchParams(searchParams.toString()),
              next.sources,
              next.sort,
              next.udoraShops,
            ).toString();
            router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
          }}
        />
        <Button size="sm" variant="secondary" onClick={handleExportAll}>
          Export all
        </Button>
        </PhoneFilter>
      </div>

      {/* Below md: a tappable card per order (tap opens it); md and up: the table. */}
      {orders === null && !error ? (
        <CardListSkeleton rows={6} />
      ) : placeholder ? (
        <div className="rounded-2xl border border-border bg-surface md:hidden dark:border-white/10 dark:bg-zinc-900">
          {placeholder}
        </div>
      ) : (
        <CardList
          selectAll={{ checked: selection.allSelected, onChange: selection.toggleAll, label: "Select all orders" }}
        >
          {(orders ?? []).map((order) => (
            <CardListItem
              key={order.id}
              onOpen={() => setSelectedOrderId(order.id)}
              openLabel={`View order #${order.shopOrderNumber}`}
              select={{
                checked: selection.selected.has(order.id),
                onChange: () => selection.toggle(order.id),
                label: `Select order #${order.shopOrderNumber}`,
              }}
              actions={<StatusBadge status={order.status} />}
            >
              <div className="text-sm font-semibold text-text-primary dark:text-zinc-100">
                #{order.shopOrderNumber} <span className="font-normal text-text-secondary">{order.customerName}</span>
              </div>
              <OrderSourceTag order={order} className="mt-1" />
              <GiftTag order={order} />
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13.5px]">
                <span className="font-bold text-text-primary dark:text-zinc-100">
                  <Money amount={order.total} currency={order.currency} />
                </span>
                <span className="capitalize text-text-muted">{order.paymentStatus.replace(/_/g, " ")}</span>
              </div>
              <div className="mt-0.5 truncate text-xs text-text-muted">
                {orderTypeLabel(order) ?? "-"} · {new Date(order.createdAt).toLocaleDateString()}
              </div>
            </CardListItem>
          ))}
        </CardList>
      )}

      <Table className="hidden md:block">
        <THead>
          <tr>
            <TH className="w-8">
              <Checkbox
                checked={selection.allSelected}
                onChange={selection.toggleAll}
                aria-label="Select all orders"
              />
            </TH>
            <TH>Ref No</TH>
            <TH>Status</TH>
            <TH>Customer Name</TH>
            <TH>Type</TH>
            <TH>Payment Mode</TH>
            <TH>Grand Total</TH>
            <TH>Channel</TH>
            <TH>Placed At</TH>
            <TH></TH>
          </tr>
        </THead>
        <TBody>
          {orders === null && !error ? (
            <tr>
              <td colSpan={10}>
                <TableSkeleton rows={8} cols={10} />
              </td>
            </tr>
          ) : placeholder ? (
            <tr>
              <td colSpan={10}>{placeholder}</td>
            </tr>
          ) : (
            (orders ?? []).map((order) => {
              const latestTxn = order.paymenttransaction?.[0];
              return (
                <TR key={order.id}>
                  <TD>
                    <Checkbox
                      checked={selection.selected.has(order.id)}
                      onChange={() => selection.toggle(order.id)}
                      aria-label={`Select order #${order.shopOrderNumber}`}
                    />
                  </TD>
                  <TD className="font-medium">
                    <div className="flex flex-wrap items-center gap-1.5">
                      #{order.shopOrderNumber}
                      <OrderSourceTag order={order} />
                      <GiftTag order={order} />
                    </div>
                  </TD>
                  <TD>
                    <StatusBadge status={order.status} />
                  </TD>
                  <TD>{order.customerName}</TD>
                  <TD className="text-text-muted">{orderTypeLabel(order) ?? "-"}</TD>
                  <TD>
                    <StatusBadge status={order.paymentStatus} />
                    {latestTxn && (
                      <div className="text-xs text-text-muted mt-1 capitalize">
                        via {latestTxn.gateway}
                      </div>
                    )}
                  </TD>
                  <TD><Money amount={order.total} currency={order.currency} /></TD>
                  <TD className="text-text-muted">
                    {/* The source tag beside the Ref No names a marketplace already. */}
                    {isMarketplaceChannel(order.channel) ? providerLabel(order.channel) : (order.channel ?? "-")}
                  </TD>
                  <TD className="text-xs text-text-muted">
                    {new Date(order.createdAt).toLocaleString()}
                  </TD>
                  <TD>
                    <Button size="sm" variant="secondary" onClick={() => setSelectedOrderId(order.id)}>
                      View
                    </Button>
                  </TD>
                </TR>
              );
            })
          )}
        </TBody>
      </Table>

      {orders !== null && orders.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-text-muted">
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      <OrderDetailModal
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
        onChanged={refresh}
      />
    </PageShell>
  );
}
