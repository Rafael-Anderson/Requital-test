import { Gift } from "lucide-react";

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
