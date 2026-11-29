"use client";

import { useToast } from "./Toast";

// A long reference (tracking token, Shopify id, payment ref) on ONE line: the
// first `maxChars` characters then "…", the full value in the tooltip (title)
// and for screen readers. With `copyLabel`, a Copy button copies the FULL value.
export function truncateRef(value: string, maxChars = 14): string {
  const chars = Array.from(value);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}…` : value;
}

export default function TruncatedRef({
  value,
  maxChars = 14,
  copyLabel,
  mono = true,
  className = "",
}: {
  value: string;
  maxChars?: number;
  // e.g. "Tracking ref": adds a Copy button and the toast "Tracking ref copied".
  copyLabel?: string;
  // Tokens and ids read better in a monospace font; a name like "#1042" does not.
  mono?: boolean;
  className?: string;
}) {
  const toast = useToast();
  const shown = truncateRef(value, maxChars);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${copyLabel} copied`);
    } catch {
      toast("Could not copy", "error");
    }
  }

  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`}>
      <span
        className={`min-w-0 truncate whitespace-nowrap ${mono ? "font-mono text-xs" : ""}`}
        title={value}
        aria-label={value}
        data-testid="truncated-ref"
      >
        {shown}
      </span>
      {copyLabel && (
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${copyLabel.toLowerCase()}`}
          className="shrink-0 cursor-pointer text-xs text-text-faint underline decoration-transparent hover:decoration-current"
        >
          Copy
        </button>
      )}
    </span>
  );
}
