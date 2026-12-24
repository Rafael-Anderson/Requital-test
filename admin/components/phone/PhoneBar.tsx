"use client";

import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface PhoneBarItem {
  href: string;
  label: string;
  icon: LucideIcon;
  count?: number;
}

type BarLink = ComponentType<{ href: string; className?: string; children?: ReactNode; "aria-current"?: "page"; "aria-label"?: string }>;

// The bar at the bottom of the phone, for shop staff and for riders.
export default function PhoneBar({ label, items, active, className = "", wide = "max-w-md", link: To = Link as BarLink }: { label: string; items: PhoneBarItem[]; active: string; className?: string; wide?: string; link?: BarLink }) {
  return (
    <nav aria-label={label} className={`phone-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-white pb-[env(safe-area-inset-bottom)] dark:border-white/10 dark:bg-zinc-900 ${className}`}>
      <ul className={`mx-auto flex h-[74px] items-center px-2 min-[360px]:px-3 ${wide}`}>
        {items.map(({ href, label: name, icon: Icon, count = 0 }) => {
          const on = active === href;
          return (
            <li key={href} className="min-w-0 flex-1">
              <To
                href={href}
                aria-current={on ? "page" : undefined}
                aria-label={count > 0 ? `${name}, ${count} waiting` : undefined}
                className={`flex h-[62px] flex-col items-center justify-center gap-1 text-[12.5px] font-semibold ${on ? "text-accent-text dark:text-brand-mint" : "text-text-muted dark:text-zinc-400"}`}
              >
                <span className={`relative flex h-[30px] w-[54px] items-center justify-center rounded-full transition-[background-color,transform] active:scale-95 ${on ? "bg-accent-tint dark:bg-accent/25" : ""}`}>
                  <Icon className="size-[21px]" strokeWidth={1.9} aria-hidden="true" />
                  {count > 0 && (
                    <span className="absolute -top-1.5 start-[29px] flex h-[19px] min-w-[19px] items-center justify-center rounded-full border-2 border-white bg-accent px-1 text-xs font-bold leading-none text-white dark:border-zinc-900">
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate">{name}</span>
              </To>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
