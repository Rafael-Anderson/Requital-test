"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { settingsGroupsFor } from "@/lib/settings-registry";
import { useAuth } from "@/lib/auth-context";
import { useRidersOn } from "@/lib/useRiders";

// The grouped Settings sidebar (audit §14.4). Driven by the same registry as
// the landing page and its search, so the three can never disagree. Pages that
// live in another top-level app (Integrations, Theme) are shown with an arrow:
// Integrations stays its own app, Settings only links into it.
export default function SettingsNav() {
  const pathname = usePathname();
  const { user } = useAuth();
  const ridersOn = useRidersOn();
  const groups = settingsGroupsFor(user, ridersOn);

  return (
    <nav
      aria-label="Settings"
      className="w-[145px] sm:w-[220px] shrink-0 space-y-4 sticky start-0 z-10 self-start bg-background"
    >
      {groups.map((group) => (
        <div key={group.id}>
          <p className="px-2.5 sm:px-3.5 mb-1 truncate text-[11px] font-bold uppercase tracking-wide text-text-faint">{group.label}</p>
          <div className="flex flex-col gap-0.5">
            {group.pages.map(({ href, label, external }) => {
              const active = !external && pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  title={label}
                  className={`flex items-center justify-between gap-1 px-2.5 sm:px-3.5 py-2 rounded-[10px] text-[13px] sm:text-[13.5px] font-bold transition-colors ${
                    active
                      ? "bg-accent-tint text-accent-text dark:bg-accent/15 dark:text-accent"
                      : "text-text-secondary dark:text-zinc-400 hover:bg-neutral-chip-bg dark:hover:bg-white/10"
                  }`}
                >
                  <span className="min-w-0 truncate">{label}</span>
                  {external && <ArrowUpRight className="size-3 sm:size-3.5 shrink-0 opacity-60" aria-hidden="true" />}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
