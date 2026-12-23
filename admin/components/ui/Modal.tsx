"use client";
// On a phone a short one (size sm) is a bottom sheet and everything longer is a full
// screen page whose footer stays in reach above the bottom edge.
//
// Shared shell for every modal in the admin, replacing 21 independent
// hand-rolled `fixed inset-0 ... bg-black/40` panels (see
// .claude/rules/admin-ui.md) with one component that gets sizing, scroll, and
// animation right in a single place instead of per-file. Deliberately keeps
// the existing convention it consolidates: the backdrop carries no onClick
// — a modal only ever closes via its own X/Cancel button or Escape, never a
// backdrop click. CommandPalette.tsx is the one documented exception to
// that rule and is not built on this component.
//
// `children` is a render-prop receiving `requestClose` (same pattern as
// DropdownMenu.tsx's `close` callback) — a form's own Cancel/Save button
// calls it instead of the raw `onClose` prop so the exit animation plays
// before the real unmount. A `<form>` wrapping the whole body, with its own
// `sticky bottom-0` action row, is the pattern for anything with a native
// submit button — keeping fields and buttons in one <form> instead of
// splitting the footer into a separate DOM region outside it (which would
// break `type="submit"`). The `footer` prop is only for non-form modals
// (confirm dialogs) that don't need that.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import Tooltip from "./Tooltip";

export type ModalSize = "sm" | "md" | "lg" | "xl";

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: "max-w-md",
  md: "max-w-2xl",
  lg: "max-w-4xl",
  // The order detail modal: wide on a desktop (1200px), never past 92% of the viewport.
  xl: "max-w-[min(75rem,92vw)]",
};

// Matches globals.css's .modal-out duration — the real unmount (calling the
// caller's onClose) is deferred by this long so the exit animation can play
// first instead of the panel just vanishing.
const EXIT_ANIMATION_MS = 150;

export default function Modal({
  onClose,
  size = "md",
  title,
  children,
  footer,
  bodyClassName = "",
  panelClassName = "",
  tall = false,
  trapFocus = false,
}: {
  onClose: () => void;
  size?: ModalSize;
  title?: ReactNode;
  children: ReactNode | ((requestClose: () => void) => ReactNode);
  footer?: ReactNode | ((requestClose: () => void) => ReactNode);
  bodyClassName?: string;
  panelClassName?: string;
  // A long form: the panel takes ~90% of the viewport height instead of hugging its content,
  // so the body scrolls inside it and the footer stays in its own row.
  tall?: boolean;
  // Keep Tab / Shift+Tab inside the dialog, focus it on open and give focus back on close. Opt-in so
  // existing modals keep their current behaviour.
  trapFocus?: boolean;
}) {
  const [closing, setClosing] = useState(false);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!trapFocus) return;
    const panel = panelRef.current;
    if (!panel) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = () => Array.from(panel.querySelectorAll<HTMLElement>(selector)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    // Start in the body (the first field), not on the header's close button.
    const bodyFirst = panel.querySelector<HTMLElement>(`.modal-scroll :is(${selector})`);
    (bodyFirst ?? focusables()[0] ?? panel).focus();
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel!.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !panel!.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, [trapFocus]);

  function requestClose() {
    setClosing(true);
  }

  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(onClose, EXIT_ANIMATION_MS);
    return () => clearTimeout(t);
  }, [closing, onClose]);

  useEffect(() => {
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") requestClose();
    }
    document.addEventListener("keydown", handleEscape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleEscape);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const dialog = (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 max-md:items-end max-md:p-0 ${closing ? "" : "backdrop-in"}`}
    >
      <div
        ref={panelRef}
        tabIndex={trapFocus ? -1 : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title !== undefined ? titleId : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`flex w-full flex-col rounded-2xl bg-surface dark:bg-zinc-900 border border-border dark:border-white/10 max-h-[90vh] ${tall ? "h-[90vh]" : ""} max-md:max-w-none max-md:border-0 ${
          size === "sm" ? "max-md:h-auto max-md:max-h-[92dvh] max-md:rounded-b-none max-md:rounded-t-3xl" : "max-md:h-dvh max-md:max-h-none max-md:rounded-none max-md:pt-[env(safe-area-inset-top)]"
        } ${
          closing ? "modal-out" : "modal-in"
        } ${SIZE_CLASS[size]} ${panelClassName}`}
      >
        {title !== undefined && (
          <div className="flex items-center justify-between gap-4 p-6 pb-4 shrink-0 max-md:min-h-16 max-md:py-2.5 max-md:ps-5 max-md:pe-3">
            <h2 id={titleId} className="text-lg font-semibold max-md:min-w-0 max-md:break-words max-md:font-bold max-md:leading-tight">{title}</h2>
            <Tooltip label="Close" align="end">
              <button
                type="button"
                onClick={requestClose}
                aria-label="Close"
                className="text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors cursor-pointer max-md:flex max-md:size-11 max-md:items-center max-md:justify-center max-md:rounded-full max-md:text-text-secondary dark:max-md:text-zinc-300"
              >
                <X className="size-5" />
              </button>
            </Tooltip>
          </div>
        )}
        <div
          className={`modal-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 max-md:px-5 ${title !== undefined ? "pb-6" : "py-6"} ${bodyClassName}`}
        >
          {typeof children === "function" ? children(requestClose) : children}
        </div>
        {footer && (
          <div className="modal-footer flex shrink-0 justify-end gap-2 p-6 pt-4 max-md:gap-2.5 max-md:border-t max-md:border-border max-md:px-4 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:pt-3 dark:max-md:border-white/10">
            {typeof footer === "function" ? footer(requestClose) : footer}
          </div>
        )}
      </div>
    </div>
  );

  // Rendered into document.body, not where the caller sits: a modal opened from
  // inside a sideways scroller (the settings columns) was masked by that
  // scroller's edge fade and trapped in its stacking context, which put it BELOW
  // the pinned top bar on a phone. In the body it is above both.
  return typeof document === "undefined" ? null : createPortal(dialog, document.body);
}
