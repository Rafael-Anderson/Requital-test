import type { ReactNode } from "react";
import BackButton from "@/components/ui/BackButton";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";
import BranchBar from "@/components/BranchBar";
import BuyingTabs from "@/components/buying/BuyingTabs";
import { TITLE_CLASS } from "@/components/buying/parts";

// The top of every Buying page. A list has the tabs; one record has the way back.
export default function Frame({
  title,
  under,
  back,
  branch = false,
  actions,
  tabs = <BuyingTabs />,
  children,
}: {
  title: string;
  under?: ReactNode;
  back?: string;
  branch?: boolean;
  actions?: ReactNode;
  // Company sales uses the same top with its own tabs.
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageShell variant="wide">
      {branch ? <BranchBar left={back ? <BackButton href={back} /> : undefined} /> : back ? <BackButton href={back} /> : null}
      {!back && tabs}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-md:flex-1 max-md:basis-40">
          <PageTitle className={TITLE_CLASS}>{title}</PageTitle>
          {under}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </PageShell>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="mb-4 max-w-2xl text-sm text-text-muted dark:text-zinc-400">{children}</p>;
}

export function FormError({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
      {children}
    </p>
  ) : null;
}
