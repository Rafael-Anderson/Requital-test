"use client";

import { useParams } from "next/navigation";
import { HOME, sales } from "@/lib/company-sales";
import { useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import Frame from "@/components/company/Frame";
import RepeatingForm from "@/components/company/RepeatingForm";

export default function RepeatingOrderPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, reload } = useLoad(() => sales.repeatingOrder(id), String(id));
  return (
    <Frame title={data?.name ?? "Repeating order"} back={`${HOME}/repeating`}>
      {data ? <RepeatingForm order={data} /> : error ? <LoadFailed what="this order" onRetry={reload} /> : <TableSkeleton rows={5} cols={2} />}
    </Frame>
  );
}
