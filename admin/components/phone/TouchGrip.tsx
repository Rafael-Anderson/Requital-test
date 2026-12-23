"use client";

import { useRef, type PointerEvent, type ReactNode } from "react";

const EDGE = 96;

// The handle of a row that reorders by native drag and drop (`draggable`, onDragStart,
// onDrop on the row). A finger does not start a native drag reliably, so on touch the
// handle carries the row itself and then sends it the same dragstart and drop the mouse
// would: the list keeps one reorder path. A mouse is left alone.
export default function TouchGrip({ className = "", children }: { className?: string; children: ReactNode }) {
  const drag = useRef<{ row: HTMLElement; x: number; y: number; scrollY: number; target: HTMLElement | null } | null>(null);

  function rowUnder(x: number, y: number, row: HTMLElement): HTMLElement | null {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[draggable='true']") ?? null;
    // Only a row of the same list: a menu column never lands on a menu item.
    return hit && hit !== row && hit.parentElement?.parentElement === row.parentElement?.parentElement && !hit.contains(row) && !row.contains(hit) ? hit : null;
  }

  function mark(target: HTMLElement | null) {
    const d = drag.current;
    if (!d || d.target === target) return;
    if (d.target) d.target.style.boxShadow = "";
    if (target) target.style.boxShadow = "inset 0 0 0 2px var(--color-accent)";
    d.target = target;
  }

  function start(e: PointerEvent<HTMLElement>) {
    if (e.pointerType === "mouse") return;
    const row = e.currentTarget.closest<HTMLElement>("[draggable='true']");
    if (!row) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { row, x: e.clientX, y: e.clientY, scrollY: window.scrollY, target: null };
    row.dispatchEvent(new Event("dragstart", { bubbles: true }));
    Object.assign(row.style, { position: "relative", zIndex: "30", pointerEvents: "none", opacity: "1", boxShadow: "0 8px 24px rgb(0 0 0 / 0.18)" });
  }

  function move(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    if (e.clientY < EDGE) window.scrollBy(0, -10);
    else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, 10);
    d.row.style.transform = `translate(${e.clientX - d.x}px, ${e.clientY - d.y + window.scrollY - d.scrollY}px)`;
    mark(rowUnder(e.clientX, e.clientY, d.row));
  }

  function end(dropped: boolean) {
    const d = drag.current;
    if (!d) return;
    const target = d.target;
    mark(null);
    drag.current = null;
    Object.assign(d.row.style, { position: "", zIndex: "", pointerEvents: "", opacity: "", boxShadow: "", transform: "" });
    // Let go over nothing: a drop on itself, which every list reads as "no change".
    (dropped && target ? target : d.row).dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
  }

  return (
    <span
      aria-hidden
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      className={`touch-none select-none max-md:flex max-md:size-11 max-md:items-center max-md:justify-center ${className}`}
    >
      {children}
    </span>
  );
}
