"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { usePhoneBack } from "@/lib/phone-chrome";

// Always navigates to the given logical parent route — not browser history
// (that was the old behavior; reverted deliberately). router.back()/history
// meant switching tabs within a section, or any other in-app navigation,
// polluted the back target: clicking "Back" from Movement History could
// land on whichever tab was last visited instead of the Inventory list.
// Every call site passes its own actual parent route explicitly.
// On a phone the arrow lives in the top bar, which takes the same route from here.
export default function BackButton({ href }: { href: string }) {
  usePhoneBack(href);
  return (
    <Link
      href={href}
      className="mb-4 inline-flex max-md:hidden items-center gap-1.5 text-[13.5px] font-semibold text-text-muted transition-colors hover:text-accent-text dark:hover:text-zinc-200"
    >
      <ArrowLeft className="size-4" />
      Back
    </Link>
  );
}
