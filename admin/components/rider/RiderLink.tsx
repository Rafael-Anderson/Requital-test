"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { useGo } from "@/lib/useGo";
import { useIsApp } from "@/lib/useIsApp";

export default function RiderLink({ href, onClick, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const app = useIsApp();
  const go = useGo();
  return (
    <Link
      href={href}
      {...(app ? { prefetch: false } : {})}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (!app || e.defaultPrevented) return;
        e.preventDefault();
        go(href);
      }}
    />
  );
}
