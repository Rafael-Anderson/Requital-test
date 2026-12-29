"use client";

import { useBuyingItems } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/buying/Frame";
import RequestForm from "@/components/buying/RequestForm";

export default function NewRequestPage() {
  const { items, byId, error, reload } = useBuyingItems();
  return (
    <Frame title="New price request" back="/buying/requests">
      {items ? <RequestForm items={byId} /> : error ? <LoadFailed what="your items" onRetry={reload} /> : <TableSkeleton rows={4} cols={4} />}
    </Frame>
  );
}
