"use client";

import { useParams } from "next/navigation";
import { buying } from "@/lib/buying";
import { useBuyingItems, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/buying/Frame";
import RequestForm from "@/components/buying/RequestForm";

export default function EditRequestPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload } = useLoad(() => buying.request(id), String(id));
  const { items, byId, error: itemsError, reload: reloadItems } = useBuyingItems();
  return (
    <Frame title={data ? `Change ${data.number}` : "Change price request"} back={`/buying/requests/${id}`}>
      {error || itemsError ? (
        <LoadFailed what="this price request" onRetry={error ? reload : reloadItems} />
      ) : !data || !items ? (
        <TableSkeleton rows={4} cols={4} />
      ) : data.status !== "draft" ? (
        <p className="text-sm text-text-muted dark:text-zinc-400">This request is already sent, so its list stays as it is.</p>
      ) : (
        <RequestForm items={byId} request={data} />
      )}
    </Frame>
  );
}
