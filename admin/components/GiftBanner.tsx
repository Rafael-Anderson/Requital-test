import { Gift } from "lucide-react";
import { giftNote, type GiftOrder } from "@/lib/gift";

export default function GiftBanner({ note, className = "" }: { note: string | null | undefined; className?: string }) {
  if (!note) return null;
  return (
    <p
      data-testid="gift-note"
      className={`flex items-center gap-3 rounded-xl bg-accent-tint px-3.5 py-3 text-[15px] font-semibold leading-snug text-accent-text dark:bg-accent/20 dark:text-brand-mint ${className}`}
    >
      <Gift className="size-5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      {note}
    </p>
  );
}

// The same thing on an order's card in a list.
export function GiftTag({ order }: { order: GiftOrder }) {
  const note = giftNote(order);
  if (!note) return null;
  return (
    <span
      data-testid="gift-tag"
      title={note}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-accent-tint px-2 py-0.5 text-xs font-bold leading-4 text-accent-text dark:bg-accent/20 dark:text-brand-mint"
    >
      <Gift className="size-3 shrink-0" aria-hidden="true" />
      {order.giftHideSender ? "Surprise gift" : "Gift"}
    </span>
  );
}
