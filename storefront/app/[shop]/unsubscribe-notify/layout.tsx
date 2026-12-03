import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NOINDEX_METADATA } from "@/lib/noindex";

export const metadata: Metadata = { ...NOINDEX_METADATA, title: "Unsubscribe" };

export default function NoIndexLayout({ children }: { children: ReactNode }) {
  return children;
}
