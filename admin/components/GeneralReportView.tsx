"use client";

import { marketplaceCourierLabel } from "@/lib/delivery-assignment";
import Link from "next/link";
import { Search, ClipboardList, Wallet, CreditCard, Truck } from "lucide-react";
import type { GeneralReportOrderRow, GeneralReportSummary } from "@/lib/types";
import { Table, THead, TBody, TH, TR, TD } from "@/components/ui/Table";
import { TableSkeleton, CardSkeleton } from "@/components/ui/Skeleton";
import EmptyState from "@/components/ui/EmptyState";
import LoadFailed from "@/components/ui/LoadFailed";
import Button from "@/components/ui/Button";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/StatusBadge";
import { useShopCurrency } from "@/lib/useShopCurrency";
import Money from "@/components/Money";
import OtherCurrencies from "@/components/OtherCurrencies";

function formatPaymentMode(method: string | null): string {
  if (!method) return "-";
  return method
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

// Shared by General Report and Monthly Report — identical stat cards, order
// table, and pagination; only the filter bar's date control differs between
// the two pages (see ReportsFilterBar's `dateControl` slot). Purely
// presentational — the owning page fetches data and owns filter/pagination
// state.
export default function GeneralReportView({
  summary,
  orders,
  error,
  summaryError,
  onRetrySummary,
  onRetryOrders,
  searchInput,
  onSearchInputChange,
  search,
  page,
  pageSize,
  total,
  onPrevPage,
  onNextPage,
}: {
  summary: GeneralReportSummary | null;
  orders: GeneralReportOrderRow[] | null;
  // The summary cards and the order list are separate requests; each has its own error and retry.
  error: string | null;
  summaryError: string | null;
  onRetrySummary: () => void;
  onRetryOrders: () => void;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  search: string;
  page: number;
  pageSize: number;
  total: number;
  onPrevPage: () => void;
  onNextPage: () => void;
}) {
  const currency = useShopCurrency();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <>
      {error && <InlineErrorMessage className="mb-3">{error}</InlineErrorMessage>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 max-md:gap-2.5 mb-6">
        {!summary && summaryError ? (
          <div className="max-md:col-span-2 sm:col-span-2 lg:col-span-4">
            <LoadFailed what="the summary" onRetry={onRetrySummary} />
          </div>
        ) : !summary ? (
          <>
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </>
        ) : (
          <>
            <StatCard
              label="Total Orders"
              value={String(summary.totalOrders)}
              icon={<ClipboardList className="size-4" />}
              subtext="Total orders from sales."
            />
            <StatCard
              label="Grand Total"
              value={<Money amount={summary.grandTotal} currency={currency} />}
              icon={<Wallet className="size-4" />}
              subtext={
                <>
                  Grand total from orders.
                  <OtherCurrencies of={summary.otherCurrencies} />
                </>
              }
            />
            <StatCard
              label="Total Payments"
              value={<Money amount={summary.totalPayments} currency={currency} />}
              icon={<CreditCard className="size-4" />}
              subtext="Total payments without delivery fee."
            />
            <StatCard
              label="Total Delivery Fee"
              value={<Money amount={summary.totalDeliveryFee} currency={currency} />}
              icon={<Truck className="size-4" />}
              subtext="Total delivery fee with orders."
            />
          </>
        )}
      </div>

      <div className="flex items-center justify-end mb-4">
        <div className="relative w-full sm:w-64">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-text-faint" />
          <input
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
            placeholder="Search…"
            className="w-full h-9 rounded-[10px] border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 ps-8 pe-3 text-[13.5px] outline-none transition-shadow focus:border-accent focus:ring-[3px] focus:ring-accent/20"
          />
        </div>
      </div>

      <Table stickyFirst>
        <THead>
          <tr>
            <TH>Order Reference No</TH>
            <TH>Outlet</TH>
            <TH>Status</TH>
            <TH>Customer</TH>
            <TH>Type</TH>
            <TH>Payment Mode</TH>
            <TH>Grand Total</TH>
            <TH>Channel</TH>
            <TH>Order Time</TH>
          </tr>
        </THead>
        <TBody>
          {orders === null ? (
            <tr>
              <td colSpan={9}>
                {error ? <LoadFailed what="orders" onRetry={onRetryOrders} /> : <TableSkeleton rows={8} cols={9} />}
              </td>
            </tr>
          ) : orders.length === 0 && !error ? (
            <tr>
              <td colSpan={9}>
                <EmptyState
                  title={search ? "No matching orders" : "No orders yet"}
                  description={search ? "Try a different search term." : "Orders matching these filters will show up here."}
                />
              </td>
            </tr>
          ) : (
            orders.map((order) => (
              <TR key={order.id}>
                <TD className="text-sm font-semibold text-text-primary dark:text-zinc-100">#{order.shopOrderNumber}</TD>
                <TD className="text-text-muted text-[13.5px]">{order.outletName}</TD>
                <TD>
                  <StatusBadge status={order.status} />
                </TD>
                <TD>
                  {order.customerId ? (
                    <Link href={`/customers/${order.customerId}`} className="text-accent-text dark:text-accent hover:underline">
                      {order.customerName}
                    </Link>
                  ) : (
                    <span>{order.customerName}</span>
                  )}
                  <div className="text-xs text-text-faint">{order.customerPhone}</div>
                </TD>
                <TD className="capitalize text-text-muted text-[13.5px]">{order.marketplaceCourier && order.channel ? marketplaceCourierLabel(order.channel) : (order.orderType ?? "-")}</TD>
                <TD className="text-text-muted text-[13.5px]">{formatPaymentMode(order.paymentMethod)}</TD>
                <TD className="text-[13.5px] font-semibold text-text-primary dark:text-zinc-100"><Money amount={order.total} currency={order.currency} /></TD>
                <TD className="text-text-muted text-[13.5px]">{order.channel ?? "-"}</TD>
                <TD className="text-xs text-text-faint">{new Date(order.createdAt).toLocaleString()}</TD>
              </TR>
            ))
          )}
        </TBody>
      </Table>

      {orders !== null && orders.length > 0 && (
        <div className="flex items-center justify-between mt-3 text-[13px] text-text-faint">
          <span>
            {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={onPrevPage}>
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={onNextPage}>
              Next
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
