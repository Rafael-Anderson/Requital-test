"use client";

import { useCallback, useEffect, useState } from "react";
import Card from "@/components/ui/Card";
import LoadFailed from "@/components/ui/LoadFailed";
import Pagination, { DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import { CardSkeleton } from "@/components/ui/Skeleton";
import ScrollFade from "@/components/ui/ScrollFade";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import type { CustomerDataAccessEntry, PaginatedCustomerDataAccess } from "@/lib/types";

// Who opened customer personal data in this shop: order and customer detail
// views, personal-data exports and the Shopify app's order list. One row per
// access; the data itself is never logged. Shown to the shop's admins
// (Settings > Security) and to Requital platform staff (the shop's page).
export function describeAccess(e: Pick<CustomerDataAccessEntry, "resourceType" | "resourceId" | "detail">): string {
  switch (e.resourceType) {
    case "order":
      return e.resourceId ? `Order detail (id ${e.resourceId})` : "Order detail";
    case "customer":
      return e.resourceId ? `Customer profile (id ${e.resourceId})` : "Customer profile";
    case "export":
      return `Export: ${e.detail ?? "unknown"}`;
    case "shopify_app_orders":
      return "Shopify app order list";
    default:
      return e.resourceType;
  }
}

export function describeActor(e: Pick<CustomerDataAccessEntry, "actorType" | "actorName" | "userId" | "impersonatedByPlatformAdminId" | "externalUserId">): string {
  if (e.actorType === "shopify_app") return e.externalUserId ? `Shopify admin user ${e.externalUserId}` : "Shopify admin";
  const who = e.actorName ?? (e.userId ? `User ${e.userId}` : "Unknown user");
  return e.impersonatedByPlatformAdminId ? `${who} (Requital staff, impersonating)` : who;
}

export function CustomerDataAccessList({
  load,
  tone = "merchant",
}: {
  load: (page: number, pageSize: number) => Promise<PaginatedCustomerDataAccess>;
  // "platform" renders on the dark platform-admin chrome.
  tone?: "merchant" | "platform";
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [data, setData] = useState<PaginatedCustomerDataAccess | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    load(page, pageSize)
      .then((r) => {
        if (!live) return;
        setData(r);
        setError(false);
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [load, page, pageSize, attempt]);

  const retry = useCallback(() => {
    setError(false);
    setAttempt((a) => a + 1);
  }, []);

  if (error && !data) return <LoadFailed what="the access log" onRetry={retry} />;
  if (!data) return <CardSkeleton />;
  if (data.data.length === 0) {
    return <p className={tone === "platform" ? "text-sm text-slate-400" : "text-[13px] text-text-muted dark:text-zinc-400"}>No access recorded yet.</p>;
  }
  const rows = data.data.map((e) => ({
    id: e.id,
    when: new Date(e.accessedAt).toLocaleString(),
    who: describeActor(e),
    what: describeAccess(e),
    ip: e.ip ?? "Unknown",
  }));
  const pager = (
    <div className="mt-3">
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        noun="accesses"
      />
    </div>
  );
  if (tone === "platform") {
    return (
      <>
        <ScrollFade>
          <table className="w-full text-sm text-slate-200">
            <thead>
              <tr className="text-start text-slate-400">
                <th className="py-1.5 pe-3 text-start font-medium">When</th>
                <th className="py-1.5 pe-3 text-start font-medium">Who</th>
                <th className="py-1.5 pe-3 text-start font-medium">What</th>
                <th className="py-1.5 text-start font-medium">IP address</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-700">
                  <td className="whitespace-nowrap py-1.5 pe-3">{r.when}</td>
                  <td className="py-1.5 pe-3">{r.who}</td>
                  <td className="py-1.5 pe-3">{r.what}</td>
                  <td className="py-1.5 font-mono text-xs">{r.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollFade>
        {pager}
      </>
    );
  }
  return (
    <>
      <Table>
        <THead>
          <TR>
            <TH>When</TH>
            <TH>Who</TH>
            <TH>What</TH>
            <TH>IP address</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD className="whitespace-nowrap">{r.when}</TD>
              <TD>{r.who}</TD>
              <TD>{r.what}</TD>
              <TD className="font-mono text-xs">{r.ip}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {pager}
    </>
  );
}

export const ACCESS_LOG_DESCRIPTION =
  "Every time someone opens an order or customer detail, exports customer data, or views the order list in the Shopify app. Kept for 12 months. The customer data itself is not recorded here.";

export default function CustomerDataAccessCard({
  load,
}: {
  load: (page: number, pageSize: number) => Promise<PaginatedCustomerDataAccess>;
}) {
  return (
    <Card>
      <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Customer data access</h3>
      <p className="mt-1 mb-4 text-[13px] text-text-secondary dark:text-zinc-300">{ACCESS_LOG_DESCRIPTION}</p>
      <CustomerDataAccessList load={load} />
    </Card>
  );
}
