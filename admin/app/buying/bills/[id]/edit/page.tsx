"use client";

import { useParams } from "next/navigation";
import { buying } from "@/lib/buying";
import { useBuyingItems, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import BillForm from "@/components/buying/BillForm";
import Frame from "@/components/buying/Frame";

export default function EditBillPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload } = useLoad(() => buying.bill(id), String(id));
  const { items, byId, error: itemsError, reload: reloadItems } = useBuyingItems();
  return (
    <Frame title={data ? `Change ${data.number}` : "Change bill"} back={`/buying/bills/${id}`}>
      {error || itemsError ? (
        <LoadFailed what="this bill" onRetry={error ? reload : reloadItems} />
      ) : !data || !items ? (
        <TableSkeleton rows={4} cols={4} />
      ) : data.status !== "draft" ? (
        <p className="text-sm text-text-muted dark:text-zinc-400">This bill is confirmed, so it stays as it is. To correct it, cancel it and add it again.</p>
      ) : (
        <BillForm items={byId} bill={data} />
      )}
    </Frame>
  );
}
