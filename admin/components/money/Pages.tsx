import Button from "@/components/ui/Button";

export default function Pages({ data, onPage }: { data: { page: number; pageSize: number; total: number }; onPage: (p: number) => void }) {
  const last = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (last < 2) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
      <Button className="max-md:min-h-11" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
        Previous
      </Button>
      <span className="text-text-muted dark:text-zinc-400">
        Page {data.page} of {last}
      </span>
      <Button className="max-md:min-h-11" disabled={data.page >= last} onClick={() => onPage(data.page + 1)}>
        Next
      </Button>
    </nav>
  );
}
