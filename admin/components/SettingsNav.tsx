"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { settingsGroupsFor } from "@/lib/settings-registry";
import { useAuth } from "@/lib/auth-context";
import { useGettingReady } from "@/lib/useGettingReady";
import { useRidersOn } from "@/lib/useRiders";
import { useTillOn } from "@/lib/useTill";

// The grouped Settings sidebar (audit §14.4). Driven by the same registry as
// the landing page and its search, so the three can never disagree. Pages that
// live in another top-level app (Integrations, Theme) are shown with an arrow:
// Integrations stays its own app, Settings only links into it.
export default function SettingsNav() {
  const pathname = usePathname();
  const { user } = useAuth();
  const ridersOn = useRidersOn();
  const tillOn = useTillOn();
  const [all, setAll] = useState(false);
  const gettingReady = useGettingReady();
  // A new shop sees the few pages it needs first, and always the one it is on.
  const short = !!gettingReady && !all && settingsGroupsFor(user, ridersOn, true, tillOn).some((g) => g.pages.some((p) => p.href === pathname));
  const groups = settingsGroupsFor(user, ridersOn, short, tillOn);

  return (
    <nav
      aria-label="Settings"
      className="max-md:hidden w-[220px] shrink-0 space-y-4 sticky start-0 z-10 self-start bg-background"
    >
      {groups.map((group) => (
        <div key={group.id}>
          <p className="px-3.5 mb-1 truncate text-[11px] max-md:text-xs font-bold uppercase tracking-wide text-text-faint">{group.label}</p>
          <div className="flex flex-col gap-0.5">
            {group.pages.map(({ href, label, external }) => {
              const active = !external && pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  title={label}
                  className={`flex items-center justify-between gap-1 px-3.5 py-2 rounded-[10px] text-[13.5px] font-bold transition-colors ${
                    active
                      ? "bg-accent-tint text-accent-text dark:bg-accent/15 dark:text-accent"
                      : "text-text-secondary dark:text-zinc-400 hover:bg-neutral-chip-bg dark:hover:bg-white/10"
                  }`}
                >
                  <span className="min-w-0 truncate">{label}</span>
                  {external && <ArrowUpRight className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
      {short && (
        <button type="button" onClick={() => setAll(true)} className="cursor-pointer px-3.5 py-2 text-[13.5px] font-semibold text-accent-text underline decoration-transparent hover:decoration-current dark:text-accent">
          Show all settings
        </button>
      )}
    </nav>
  );
}
