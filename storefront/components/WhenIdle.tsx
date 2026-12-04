"use client";

import type { ReactNode } from "react";
import { useIdle } from "@/lib/idle";

// Mounts its children only once the browser has been idle (lib/idle.ts): for
// non-essential UI (floating contact buttons, decorative layers) that should
// not add to hydration work or compete with the first paint.
export default function WhenIdle({ children }: { children: ReactNode }) {
  return useIdle() ? <>{children}</> : null;
}
