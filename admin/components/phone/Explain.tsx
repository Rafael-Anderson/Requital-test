"use client";

import type { ReactNode } from "react";
import Card from "@/components/ui/Card";
import Fold from "@/components/phone/Fold";
import { usePhone } from "@/lib/usePhone";

// The "How this is calculated" card of a report. A desktop shows it open; on a phone it
// would be the whole first screen, so it starts closed.
export default function Explain({ title, className = "", headingClass = "text-sm font-semibold mb-1", children }: { title: string; className?: string; headingClass?: string; children: ReactNode }) {
  const phone = usePhone();
  if (phone)
    return (
      <div className={className}>
        <Fold title={title}>{children}</Fold>
      </div>
    );
  return (
    <Card className={className}>
      <h3 className={headingClass}>{title}</h3>
      {children}
    </Card>
  );
}
