"use client";

import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth-context";
import { isAdminOrManager } from "@/lib/access";
import PhoneFilter from "@/components/phone/PhoneFilter";
import { useOutletFilter } from "@/lib/outlet-context";
import { usePhone } from "@/lib/usePhone";
import { X } from "lucide-react";
import OutletSwitcher from "./OutletSwitcher";

// Branch context control for outlet-scoped pages — moved out of the global
// TopBar so it only renders where it's actually relevant. OutletSwitcher
// itself already no-ops for non-admins; guarded here too.
//
// `left` lets a page's BackButton share this same row instead of stacking
// above it as its own full-width block (the two used to be separate
// siblings, which left a whole empty row of vertical space between the
// back button and the page title). `right` lets a page-specific control
// (Dashboard/Reports' DateRangePicker) sit alongside the OutletSwitcher in
// that same row, matching the design handoff's back-row layout, instead of
// stacking as its own row below the page title. Non-admins get no
// OutletSwitcher, but still need `left`/`right` rendered — so the early
// return renders those alone rather than dropping the row entirely.
//
// On a phone the whole row goes behind the Filter button; what stays on the page is one
// line naming the branch, only while one is picked, because it changes every number below.
export default function BranchBar({ left, right }: { left?: ReactNode; right?: ReactNode } = {}) {
  const { user } = useAuth();
  const phone = usePhone();
  const { outlets, selectedOutletId, setSelectedOutletId } = useOutletFilter();
  if (phone) {
    const manages = isAdminOrManager(user);
    const branch = manages && selectedOutletId !== null ? outlets.find((o) => o.id === selectedOutletId) : undefined;
    return (
      <>
        {left}
        {(manages || right) && (
          <PhoneFilter active={!!branch}>
            {manages && <OutletSwitcher />}
            {right}
          </PhoneFilter>
        )}
        {branch && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-accent-tint ps-3.5 text-[15px] font-semibold text-accent-text dark:bg-accent/20 dark:text-brand-mint">
            <span className="min-w-0 truncate">{branch.name}</span>
            <button type="button" onClick={() => setSelectedOutletId(null)} aria-label="Show all branches" className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        )}
      </>
    );
  }
  if (!isAdminOrManager(user)) {
    return left || right ? (
      <div className="mb-5 flex items-center justify-between gap-3 flex-wrap">
        {left}
        {right}
      </div>
    ) : null;
  }

  return (
    <div className="mb-5 flex items-center justify-between gap-3 flex-wrap">
      {left}
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
        <OutletSwitcher />
        {right}
      </div>
    </div>
  );
}
