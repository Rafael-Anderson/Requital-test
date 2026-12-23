"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePhone } from "@/lib/usePhone";
import { usePhoneChrome, usePhoneFilterSource } from "@/lib/phone-chrome";

// Wraps a page's branch picker, filters, sorting and export. On a desktop they stay
// exactly where they are. On a phone they move into one sheet behind the Filter button
// beside the title (FilterButton). `active` puts a dot on that button.
export default function PhoneFilter({ active = false, children }: { active?: boolean; children: ReactNode }) {
  const phone = usePhone();
  const { filterSlot } = usePhoneChrome();
  usePhoneFilterSource(useId(), phone, active);
  if (!phone) return <>{children}</>;
  return filterSlot ? createPortal(<div className="phone-filter">{children}</div>, filterSlot) : null;
}
