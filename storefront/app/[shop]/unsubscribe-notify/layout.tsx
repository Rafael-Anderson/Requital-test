import type { ReactNode } from "react";
import { privatePage } from "@/lib/i18n/server";
import { msg } from "@/lib/i18n/text";

export const generateMetadata = privatePage(msg("Unsubscribe"));

export default function NoIndexLayout({ children }: { children: ReactNode }) {
  return children;
}
