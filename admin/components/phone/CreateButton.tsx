"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import HeaderActions from "@/components/phone/HeaderActions";
import { useAuth } from "@/lib/auth-context";
import { barItems } from "@/lib/phone-chrome";

const LOOK = "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-accent text-white transition-[background-color,transform] active:scale-95 active:bg-accent-hover md:hidden";

// A page's "New ..." button. `children` is the desktop button, unchanged; a phone gets the
// plus tile of the approved design, beside the title on the main screens and in the top
// bar everywhere else.
export default function CreateButton({ label, href, onClick, children }: { label: string; href?: string; onClick?: () => void; children: ReactNode }) {
  const path = usePathname();
  const { user } = useAuth();
  const main = barItems(user).some((i) => i.href === path);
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
