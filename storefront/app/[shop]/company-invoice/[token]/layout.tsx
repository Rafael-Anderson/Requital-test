import type { ReactNode } from "react";
import type { Metadata } from "next";
import { NOINDEX_METADATA } from "@/lib/noindex";

// The segment is a token only the customer has: out of search indexes, and out of the
// Referer header of anything this page links to (the payment page included).
export const metadata: Metadata = { ...NOINDEX_METADATA, referrer: "no-referrer" };

export default function CompanyInvoiceLayout({ children }: { children: ReactNode }) {
  return children;
}
