"use client";

import { useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { barItems, usePhoneChrome, usePhoneTitle } from "@/lib/phone-chrome";
import FilterButton from "@/components/phone/FilterButton";
import SectionSheet from "@/components/phone/SectionSheet";

// Every page's h1. On a desktop it is exactly the heading it always was. On a phone it
// is the large title of the five main screens, and on every other page it moves up into
// the top bar beside the back arrow (components/phone/PhoneTopBar.tsx reads it from here).
// `actions` are the phone's own buttons beside a main screen's title.
// `phone` replaces the words there when the page's own heading only names the section.
export default function PageTitle({ subtitle, phone, actions, className = "", children, ...rest }: HTMLAttributes<HTMLHeadingElement> & { subtitle?: string; phone?: string; actions?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const path = usePathname();
  const { user } = useAuth();
  const { tabs } = usePhoneChrome();
  const [open, setOpen] = useState(false);
  usePhoneTitle(ref, subtitle);
  const main = barItems(user).some((i) => i.href === path);
  const pick = main && path !== "/" && tabs.length > 1;
  return (
    <>
      <h1 ref={ref} data-phone-title={phone} className={`${className} ${main ? `max-md:mb-0 max-md:text-[25px] max-md:font-extrabold max-md:leading-tight max-md:tracking-[-0.02em]${pick ? " max-md:hidden" : ""}` : "max-md:sr-only"}`} {...rest}>
        {children}
      </h1>
      {pick && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="-ms-1 flex min-h-12 min-w-0 cursor-pointer items-center gap-1 rounded-xl px-1 text-[25px] font-extrabold leading-tight tracking-[-0.02em] text-text-primary md:hidden dark:text-zinc-50"
        >
          <span className="truncate">{children}</span>
          <ChevronDown className="mt-1 size-5 shrink-0 text-text-muted dark:text-zinc-400" aria-hidden="true" />
        </button>
      )}
      {main && path !== "/" && (
        <span className="ms-auto flex items-center md:hidden">
          {actions}
          <FilterButton />
        </span>
      )}
      {open && <SectionSheet onClose={() => setOpen(false)} />}
    </>
  );
}
