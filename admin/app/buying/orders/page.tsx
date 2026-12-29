"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { listPurchaseOrders } from "@/lib/api";
import { dayText, countText } from "@/lib/buying";
import { useLoad } from "@/lib/useBuying";
import { useOutletFilter } from "@/lib/outlet-context";
import { PURCHASE_ORDER_STATUS_LABELS, type PurchaseOrderListItem, type PurchaseOrderStatus } from "@/lib/types";
import Button from "@/components/ui/Button";
import { CardList, CardListItem } from "@/components/ui/CardList";
import LoadFailed from "@/components/ui/LoadFailed";
import Select from "@/components/ui/Select";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import CreateButton from "@/components/phone/CreateButton";
import PhoneFilter from "@/components/phone/PhoneFilter";
import Money from "@/components/Money";
import PurchaseOrderStatusBadge from "@/components/PurchaseOrderStatusBadge";
import Frame from "@/components/buying/Frame";
import { Chip, ListEmpty, NotSet, RowLink } from "@/components/buying/parts";

const PAGE_SIZE = 20;

const SHOW = { approve: "Waiting for approval", late: "Late", coming: "On the way", unbilled: "Received, no bill yet" };

export default function BuyingOrdersPage() {
  return (
    <Suspense>
      <Orders />
    </Suspense>
  );
}

function OrderBadge({ po }: { po: PurchaseOrderListItem }) {
  if (po.status === "draft" && po.approval === "needed") return <Chip tone="warn">Waiting for approval</Chip>;
  if (po.status === "draft" && po.approval === "refused") return <Chip tone="bad">Not approved</Chip>;
  return <PurchaseOrderStatusBadge status={po.status} />;
}

function Orders() {
  const router = useRouter();
  const asked = useSearchParams().get("show") ?? "";
  const status = asked in SHOW || asked in PURCHASE_ORDER_STATUS_LABELS ? asked : "";
  const { selectedOutletId } = useOutletFilter();
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(
    () => listPurchaseOrders({ page, pageSize: PAGE_SIZE, ...(status in SHOW ? { todo: status } : { status: status || undefined }), outletId: selectedOutletId ?? undefined }),
    `${page}|${status}|${selectedOutletId}`,
  );
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  return (
    <Frame
      title="Orders"
      branch
      actions={
        <>
          <PhoneFilter active={Boolean(status)}>
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                router.replace(e.target.value ? `/buying/orders?show=${e.target.value}` : "/buying/orders");
                setPage(1);
              }}
            >
              <option value="">All orders</option>
              {Object.entries(SHOW).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
              {(Object.keys(PURCHASE_ORDER_STATUS_LABELS) as PurchaseOrderStatus[]).map((s) => (
                <option key={s} value={s}>
                  {PURCHASE_ORDER_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </PhoneFilter>
          <CreateButton label="New order" href="/buying/orders/new">
            <Link href="/buying/orders/new">
              <Button variant="primary">
                <Plus className="size-4" />
                New order
              </Button>
            </Link>
          </CreateButton>
        </>
      }
    >
      {!data ? (
        error ? <LoadFailed what="orders" onRetry={reload} /> : <TableSkeleton rows={5} cols={6} />
      ) : data.data.length === 0 ? (
        status ? (
          <ListEmpty title="No orders like this" text="Choose another status to see more." />
        ) : (
          <ListEmpty title="No orders yet" text="Order from a supplier here, then receive the goods into your stock when they arrive." />
        )
      ) : (
        <>
          <CardList>
            {data.data.map((po) => (
              <CardListItem key={po.id} href={`/buying/orders/${po.id}`} openLabel={`Open ${po.poNumber}`} actions={<OrderBadge po={po} />}>
                <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{po.supplierName}</div>
                <div className="truncate text-sm text-text-muted dark:text-zinc-400">
                  {po.poNumber} for {po.outletName}
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-sm">
                  <span className="font-bold text-text-primary dark:text-zinc-100">
                    <Money amount={po.total} currency={po.currency} />
                  </span>
                  <span className="text-text-muted dark:text-zinc-400">
                    {countText(po.unitsReceived)} of {countText(po.unitsOrdered)} received
                  </span>
                  {po.expectedAt && <span className="text-text-muted dark:text-zinc-400">Expected {dayText(po.expectedAt)}</span>}
                </div>
              </CardListItem>
            ))}
          </CardList>
          <Table stickyFirst className="hidden md:block [&_td.text-end]:whitespace-nowrap">
            <THead>
              <TR>
                <TH className="text-start">Number</TH>
                <TH className="text-start">Supplier</TH>
                <TH className="text-start max-lg:hidden">Branch</TH>
                <TH className="text-start">Status</TH>
                <TH className="text-end">Received</TH>
                <TH className="text-end">Total</TH>
                <TH className="text-start">Expected</TH>
              </TR>
            </THead>
            <TBody>
              {data.data.map((po) => (
                <TR key={po.id}>
                  <TD>
                    <RowLink href={`/buying/orders/${po.id}`}>{po.poNumber}</RowLink>
                  </TD>
                  <TD>{po.supplierName}</TD>
                  <TD className="max-lg:hidden">{po.outletName}</TD>
                  <TD>
                    <OrderBadge po={po} />
                  </TD>
                  <TD className="text-end tabular-nums">
                    {countText(po.unitsReceived)} of {countText(po.unitsOrdered)}
                  </TD>
                  <TD className="text-end">
                    <Money amount={po.total} currency={po.currency} />
                  </TD>
                  <TD>{po.expectedAt ? dayText(po.expectedAt) : <NotSet />}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pager page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </Frame>
  );
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages < 2) return null;
  return (
    <div className="mt-4 flex items-center justify-between text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span className="text-text-muted dark:text-zinc-400">
        Page {page} of {pages}
      </span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}
