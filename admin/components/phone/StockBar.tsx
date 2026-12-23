// How much is left, as the approved Products screen shows it. The bar is a feeling, not a
// measure: a shop never says what "full" is, so 50 and more fills it.
export default function StockBar({ left, low }: { left: number; low: boolean }) {
  const out = left <= 0;
  const few = low || (!out && left <= 5);
  return (
    <span className="mt-1.5 flex items-center gap-2.5">
      <span className="h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-border dark:bg-white/15" aria-hidden="true">
        {!out && <span className={`block h-full rounded-full ${few ? "bg-warning-text dark:bg-amber-400" : "bg-accent dark:bg-brand-mint"}`} style={{ width: `${Math.max(8, Math.min(100, left * 2))}%` }} />}
      </span>
      <span className={`truncate text-sm font-bold tabular-nums ${out ? "text-danger-text dark:text-red-400" : few ? "text-warning-text dark:text-amber-300" : "text-accent-text dark:text-brand-mint"}`}>
        {out ? "Sold out" : few ? `${left} left` : `${left.toLocaleString("en-US")} in stock`}
      </span>
    </span>
  );
}
