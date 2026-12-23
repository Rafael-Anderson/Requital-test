import type { OrderItem } from "@/lib/types";
import PhotoTile from "@/components/phone/PhotoTile";

// Up to three product photos, each partly behind the one before it.
export default function ItemPhotos({ items }: { items: OrderItem[] }) {
  return (
    <span className="flex shrink-0 -space-x-2.5 rtl:space-x-reverse">
      {items.slice(0, 3).map((i, n) => (
        <span key={i.id} className="rounded-[13px] bg-white p-0.5 dark:bg-zinc-900" style={{ zIndex: n }}>
          <PhotoTile src={i.product?.thumbnail} className="size-11 rounded-[11px]" />
        </span>
      ))}
    </span>
  );
}
