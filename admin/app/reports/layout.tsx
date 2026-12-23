"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { canOpen } from "@/lib/access";
import BackButton from "@/components/ui/BackButton";
import ReportsTabs from "@/components/ReportsTabs";
import PageTitle from "@/components/ui/PageTitle";

// Admin-only section — same access level as Dashboard/Customers (business
// analytics). UX redirect only; every /reports endpoint is independently
// @Roles('admin')-gated server-side regardless of what this check does.
export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user && !canOpen(user, "/reports")) router.replace("/");
  }, [loading, user, router]);

  if (user && !canOpen(user, "/reports")) return null;

  return (
    <div className="page-transition">
      <BackButton href="/" />
      <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50 mb-5">Reports</PageTitle>
      <ReportsTabs />
      {children}
    </div>
  );
}
