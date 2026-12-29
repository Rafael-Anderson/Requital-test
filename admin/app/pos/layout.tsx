import type { ReactNode } from "react";
import { PracticeFrame } from "@/components/pos/Practice";

export default function PosLayout({ children }: { children: ReactNode }) {
  return <PracticeFrame>{children}</PracticeFrame>;
}
