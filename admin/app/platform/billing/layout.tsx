"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/platform/billing", label: "Overview" },
  { href: "/platform/billing/shops", label: "Shops" },
  { href: "/platform/billing/plans", label: "Plans" },
];

// What shops pay Requital. `dark` makes the shared form controls match this dark area.
export default function PlatformBillingLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="dark space-y-6 max-md:space-y-4">
      <h1 className="text-xl font-bold text-slate-100">Billing</h1>
      <nav aria-label="Billing" className="flex gap-1 border-b border-slate-800">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={pathname === t.href ? "page" : undefined}
            className={`-mb-px flex items-center border-b-2 px-3 py-2 text-center text-sm font-semibold max-md:min-h-11 max-md:flex-1 max-md:justify-center max-md:px-1 ${
              pathname === t.href ? "border-platform-accent text-slate-100" : "border-transparent text-slate-400 hover:text-slate-100"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
