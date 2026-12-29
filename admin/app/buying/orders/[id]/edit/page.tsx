"use client";

import { useParams } from "next/navigation";
import { buying } from "@/lib/buying";
import { useBuyingItems, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/buying/Frame";
import OrderForm from "@/components/buying/OrderForm";

export default function EditOrderPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload } = useLoad(() => buying.order(id), String(id));
  const { items, byId, error: itemsError, reload: reloadItems } = useBuyingItems();
  return (
    <Frame title={data ? `Change ${data.poNumber}` : "Change order"} back={`/buying/orders/${id}`}>
      {error || itemsError ? (
        <LoadFailed what="this order" onRetry={error ? reload : reloadItems} />
      ) : !data || !items ? (
        <TableSkeleton rows={4} cols={4} />
      ) : data.status !== "draft" ? (
        <p className="text-sm text-text-muted dark:text-zinc-400">This order is already sent, so its lines stay as they are.</p>
      ) : (
        <OrderForm items={byId} order={data} />
      )}
    </Frame>
  );
}
