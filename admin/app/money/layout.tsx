"use client";

import { useMemo, type ReactNode } from "react";
import { books } from "@/lib/books";
import { useAuth } from "@/lib/auth-context";
import { BooksContext } from "@/lib/useBooks";
import { useBasics, useLoad } from "@/lib/useBuying";
import LoadFailed from "@/components/ui/LoadFailed";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import Skeleton, { TableSkeleton } from "@/components/ui/Skeleton";
import { TITLE_CLASS } from "@/components/buying/parts";
import StartBooks from "@/components/money/StartBooks";

const Said = ({ children }: { children: ReactNode }) => (
  <PageShell variant="form">
    <PageTitle className={`mb-2 ${TITLE_CLASS}`}>Money</PageTitle>
    <p className="text-sm text-text-muted dark:text-zinc-400">{children}</p>
  </PageShell>
);

export default function MoneyLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const shop = useBasics();
  const on = shop ? Boolean(shop.books) : null;
  const { data: state, error, reload } = useLoad(() => (on ? books.state() : Promise.resolve(null)), String(on));
  const value = useMemo(() => (state ? { state, reload } : null), [state, reload]);
  if (on === false) return <Said>This part of Requital is not switched on for your shop. Your sales are under Reports.</Said>;
  if (!value)
    return error ? (
      <LoadFailed what="your books" onRetry={reload} />
    ) : (
      <div>
        <Skeleton className="mb-5 h-8 w-40" />
        <TableSkeleton rows={6} cols={3} />
      </div>
    );
  if (!value.state.active) return user?.role === "admin" ? <StartBooks state={value.state} onStarted={reload} /> : <Said>The books have not started yet. An admin of the shop can start them here.</Said>;
  return <BooksContext.Provider value={value}>{children}</BooksContext.Provider>;
}
