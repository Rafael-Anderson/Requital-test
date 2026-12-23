"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

// A bottom sheet on a phone, a small centred panel from sm up. For a short
// choice made with one hand ("Send to a rider"); a form stays a Modal. Unlike
// Modal, a tap outside or on the handle closes it: nothing typed can be lost.
export default function Sheet({
  title,
  subtitle,
  aside,
  onClose,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  aside?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // Only this sheet, not a dialog it was opened from.
        e.stopPropagation();
        close.current();
      }
      if (e.key !== "Tab" || !panel.current) return;
      const list = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])")];
      if (!list.length) return;
      const [first, last] = [list[0], list[list.length - 1]];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-brand-ink/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="sheet-in flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-surface outline-none sm:max-w-[26rem] sm:rounded-3xl dark:bg-zinc-900 dark:sm:border dark:sm:border-white/10"
      >
        <button type="button" onClick={onClose} aria-label="Close" className="mx-auto flex h-6 w-24 shrink-0 cursor-pointer items-center justify-center">
          <span className="h-1 w-9 rounded-full bg-border dark:bg-white/20" />
        </button>
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-4 pt-1">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-bold leading-tight tracking-[-0.01em] text-text-primary dark:text-zinc-50">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-sm text-text-muted dark:text-zinc-400">{subtitle}</p>}
          </div>
          {aside}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-1">{children}</div>
        {footer && <div className="shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
