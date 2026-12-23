"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import HeaderActions from "@/components/phone/HeaderActions";
import { isMainScreen } from "@/lib/phone-chrome";

const LOOK = "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-accent text-white transition-[background-color,transform] active:scale-95 active:bg-accent-hover md:hidden";

// A page's "New ..." button. `children` is the desktop button, unchanged; a phone gets the
// plus tile of the approved design, beside the title on the main screens and in the top
// bar everywhere else.
export default function CreateButton({ label, href, onClick, children }: { label: string; href?: string; onClick?: () => void; children: ReactNode }) {
  const path = usePathname();
  const main = isMainScreen(path);
  const plus = href ? (
    <Link href={href} aria-label={label} className={LOOK}>
      <Plus className="size-6" aria-hidden="true" />
    </Link>
  ) : (
    <button type="button" onClick={onClick} aria-label={label} className={LOOK}>
      <Plus className="size-6" aria-hidden="true" />
    </button>
  );
  return (
    <>
      <span className="contents max-md:hidden">{children}</span>
      {main ? plus : <HeaderActions>{plus}</HeaderActions>}
    </>
  );
}
