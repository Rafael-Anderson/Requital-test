import Skeleton, { TableSkeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div>
      <Skeleton className="mb-5 h-8 w-40" />
      <TableSkeleton rows={6} cols={4} />
    </div>
  );
}
