"use client";

import type { CSSProperties, ReactNode } from "react";
import { PLAN_WIDTH, type PosTable } from "@/lib/pos-types";

const pct = (n: number, of: number) => `${(n / of) * 100}%`;
export const planRows = (tables: Pick<PosTable, "y" | "h">[], least = 6) => Math.max(least, ...tables.map((t) => t.y + t.h));

/** A room: 12 cells wide on every screen, as long as its tables need. */
export function PlanMap({ rows, children, className = "", ref, style, ...rest }: { rows: number; children: ReactNode; className?: string; ref?: React.Ref<HTMLDivElement> } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div ref={ref} className={`relative w-full ${className}`} style={{ aspectRatio: `${PLAN_WIDTH} / ${rows}`, ...style }} {...rest}>
      {children}
    </div>
  );
}

export const placeOf = (t: Pick<PosTable, "x" | "y" | "w" | "h">, rows: number): CSSProperties => ({
  insetInlineStart: pct(t.x, PLAN_WIDTH),
  top: pct(t.y, rows),
  width: pct(t.w, PLAN_WIDTH),
  height: pct(t.h, rows),
});
