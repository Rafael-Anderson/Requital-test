import Link from "next/link";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { CARD, SOFT, TILE, TITLE } from "@/components/phone/look";

export interface MenuCardRow {
  href: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
}

// One white card of rows that each open a page: More, Settings and their search results.
export default function MenuCard({ rows, label }: { rows: MenuCardRow[]; label?: string }) {
  return (
    <ul aria-label={label} className={`${CARD} overflow-hidden`}>
      {rows.map(({ href, label: name, description, icon: Icon }, i) => (
        <li key={`${href}|${name}`} className="relative">
          {i > 0 && <span className={`absolute end-4 top-0 h-px bg-border-light dark:bg-white/10 ${Icon ? "start-[68px]" : "start-4"}`} aria-hidden="true" />}
          <Link href={href} className="flex min-h-[64px] items-center gap-3 px-3.5 py-2.5 transition-colors active:bg-border-light dark:active:bg-white/5">
            {Icon && (
              <span className={`${TILE} size-[42px] rounded-xl`}>
                <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className={`block break-words text-base font-bold leading-snug ${TITLE}`}>{name}</span>
              {description && <span className={`block text-[13.5px] leading-snug ${SOFT}`}>{description}</span>}
            </span>
            <ChevronRight className="size-5 shrink-0 text-text-faint rtl:rotate-180" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
