"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import { usePhoneChrome } from "@/lib/phone-chrome";

// The other pages of a section. On a desktop they are the row of tabs under the title;
// on a phone that row ran off the screen, so the title opens this list instead.
export default function SectionSheet({ onClose }: { onClose: () => void }) {
  const { tabs } = usePhoneChrome();
  const path = usePathname();
  return (
    <Sheet title="Go to" onClose={onClose}>
      <ul className="pb-4">
        {tabs.map((t) => {
          const on = t.href === path;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                onClick={onClose}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-[52px] items-center justify-between gap-3 rounded-xl px-3 text-base font-semibold transition-colors active:bg-border-light dark:active:bg-white/10 ${on ? "bg-accent-tint text-accent-text dark:bg-accent/20 dark:text-brand-mint" : "text-text-primary dark:text-zinc-100"}`}
              >
                <span className="min-w-0 break-words">{t.label}</span>
                {on && <Check className="size-5 shrink-0" aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
