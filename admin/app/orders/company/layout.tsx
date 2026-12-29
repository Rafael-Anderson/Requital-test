"use client";

import type { ReactNode } from "react";
import { useBasics } from "@/lib/useBuying";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";

export default function CompanyLayout({ children }: { children: ReactNode }) {
  const shop = useBasics();
  // Unknown (still loading, or no signal): the page shows its own loading and error.
  if (!shop || shop.companySales) return children;
  return (
    <PageShell variant="form">
      <PageTitle className="mb-2 text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50">Company sales</PageTitle>
      <p className="text-sm text-text-muted dark:text-zinc-400">This part of Requital is not switched on for your shop. You can still make an order for a company under Draft orders.</p>
    </PageShell>
  );
}
