import Money from "@/components/Money";
import type { OtherCurrency } from "@/lib/types";

// Two currencies never make one number, so these orders are named beside the total.
export default function OtherCurrencies({ of, className = "" }: { of: OtherCurrency[] | undefined; className?: string }) {
  if (!of?.length) return null;
  return (
    <p className={className}>
      Not in the total:{" "}
      {of.map((o, i) => (
        <span key={o.currency}>
          {i > 0 && ", "}
          <Money amount={o.revenue} currency={o.currency} /> from {o.orders} {o.orders === 1 ? "order" : "orders"}
        </span>
      ))}
    </p>
  );
}
