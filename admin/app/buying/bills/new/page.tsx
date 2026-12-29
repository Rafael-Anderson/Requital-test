"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { buying } from "@/lib/buying";
import { useBuyingItems, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import BillForm from "@/components/buying/BillForm";
import Frame from "@/components/buying/Frame";

export default function NewBillPage() {
  return (
    <Suspense>
      <Form />
    </Suspense>
  );
}

function Form() {
  const params = useSearchParams();
  const supplier = Number(params.get("supplier")) || undefined;
  const order = Number(params.get("order")) || undefined;
  const { items, byId, error, reload } = useBuyingItems();
  const start = useLoad(() => (supplier && order ? buying.toBill(supplier, order) : Promise.resolve([])), `${supplier}|${order}`);
  return (
    <Frame title="Add a bill" back={order ? `/buying/orders/${order}` : "/buying/bills"}>
      {items && start.data ? (
        <BillForm items={byId} supplierId={supplier} start={start.data} />
      ) : error || start.error ? (
        <LoadFailed what="this page" onRetry={error ? reload : start.reload} />
      ) : (
        <TableSkeleton rows={4} cols={4} />
      )}
    </Frame>
  );
}
