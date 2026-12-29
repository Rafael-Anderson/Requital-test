"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useBuyingItems } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/buying/Frame";
import OrderForm from "@/components/buying/OrderForm";

export default function NewOrderPage() {
  return (
    <Frame title="New order" back="/buying/orders">
      <Suspense>
        <Form />
      </Suspense>
    </Frame>
  );
}

function Form() {
  const supplier = Number(useSearchParams().get("supplier")) || undefined;
  const { items, byId, error, reload } = useBuyingItems();
  if (!items) return error ? <LoadFailed what="your items" onRetry={reload} /> : <TableSkeleton rows={4} cols={4} />;
  return <OrderForm items={byId} supplierId={supplier} />;
}
