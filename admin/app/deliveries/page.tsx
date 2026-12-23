"use client";

import Link from "next/link";
import { LogOut, PackageCheck } from "lucide-react";
import RequitalLogo from "@/components/brand/RequitalLogo";
import { useAuth } from "@/lib/auth-context";

// The rider interface: where a Rider lands after login, and "My deliveries" for
// anyone else who can deliver. Offers and orders arrive here.
export default function DeliveriesPage() {
  const { user, logout } = useAuth();
  if (!user) return null;
  return (
    <div className="flex min-h-dvh flex-col bg-page dark:bg-zinc-950">
      <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-border bg-white px-4 dark:border-white/10 dark:bg-zinc-900">
        <RequitalLogo variant="wordmark-r" className="h-[19px]" />
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3.5 text-sm font-semibold dark:border-white/10"
        >
          <LogOut className="size-4" />
          Sign out
        </button>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">
        <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-text-primary dark:text-zinc-50">Hi {user.name}</h1>
        {user.shopName && <p className="mt-1 text-[15px] text-text-muted">{user.shopName}</p>}
        <div className="mt-6 flex items-center gap-4 rounded-[18px] border border-border bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent-tint text-accent dark:bg-accent/15">
            <PackageCheck className="size-6" strokeWidth={1.8} />
          </span>
          <div>
            <p className="font-bold">No orders yet</p>
            <p className="mt-0.5 text-sm text-text-muted">Orders the shop sends you will show here.</p>
          </div>
        </div>
        {user.role !== "rider" && (
          <Link
            href="/"
            className="mt-6 flex min-h-12 items-center justify-center rounded-2xl border border-border bg-white text-[15px] font-semibold dark:border-white/10 dark:bg-zinc-900"
          >
            Back to the shop
          </Link>
        )}
      </main>
    </div>
  );
}
