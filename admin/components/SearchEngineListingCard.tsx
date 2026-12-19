"use client";

import { useId, useState } from "react";
import { Pencil } from "lucide-react";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import Checkbox from "@/components/ui/Checkbox";
import { slugifyText } from "@/lib/slugify";

// Google shows about this many characters; longer is allowed, just cut off there.
export const META_TITLE_LIMIT = 70;
export const META_DESCRIPTION_LIMIT = 160;

export type HandleStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "available" }
  | { kind: "taken"; suggestion: string | null };

interface HandleProps {
  value: string;
  onChange: (value: string) => void;
  // What the handle will be when left blank (generated from the name on save).
  placeholder?: string;
  // Shown in front of the field, e.g. "products/".
  prefix: string;
  status?: HandleStatus;
  onUseSuggestion?: (suggestion: string) => void;
  // Only for a published item whose saved handle differs from `value`.
  redirect?: { checked: boolean; onChange: (checked: boolean) => void; fromPath: string };
}

interface Props {
  title: string;
  onTitleChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  // What Google shows when the merchant typed nothing.
  fallbackTitle: string;
  fallbackDescription: string;
  // https://shop.example, or null while unknown.
  baseUrl: string | null;
  // Path after the base URL when there is no editable handle (e.g. a policy page).
  path?: string;
  handle?: HandleProps;
}

// Text a search result would show for this item: the merchant's own wording,
// else the fallbacks. Pure, so it is tested on its own.
export function previewText(
  typed: { title: string; description: string },
  fallback: { title: string; description: string },
): { title: string; description: string } {
  const title = typed.title.trim() || fallback.title.trim();
  const description = (typed.description.trim() || fallback.description.trim()).replace(/\s+/g, " ");
  return {
    title: title.length > META_TITLE_LIMIT ? `${title.slice(0, META_TITLE_LIMIT - 1)}…` : title,
    description:
      description.length > META_DESCRIPTION_LIMIT
        ? `${description.slice(0, META_DESCRIPTION_LIMIT - 1)}…`
        : description,
  };
}

function Counter({ length, limit, id }: { length: number; limit: number; id: string }) {
  const over = length > limit;
  return (
    <p id={id} className={`mt-1 text-xs tabular-nums ${over ? "text-amber-700 dark:text-amber-400" : "text-text-faint"}`}>
      {length} of {limit} characters used{over ? ". Search engines may cut off the rest." : ""}
    </p>
  );
}

export default function SearchEngineListingCard({
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  fallbackTitle,
  fallbackDescription,
  baseUrl,
  path,
  handle,
}: Props) {
  const [editing, setEditing] = useState(false);
  const ids = { title: useId(), desc: useId(), descLabel: useId(), handle: useId(), panel: useId() };
  const preview = previewText({ title, description }, { title: fallbackTitle, description: fallbackDescription });
  const urlPath = handle ? `/${handle.prefix}${handle.value || handle.placeholder || ""}` : path ?? "";
  const fullUrl = `${baseUrl ?? ""}${urlPath}`;

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold">Search engine listing</h3>
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          aria-expanded={editing}
          aria-controls={ids.panel}
          aria-label={editing ? "Close search engine listing editor" : "Edit search engine listing"}
          className="inline-flex size-8 items-center justify-center rounded-md text-text-secondary hover:bg-black/5 dark:hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-accent cursor-pointer"
        >
          <Pencil className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3 min-w-0" data-testid="seo-preview">
        {preview.title ? (
          <>
            <p className="truncate text-xs text-text-secondary dark:text-zinc-400" dir="ltr">
              {fullUrl}
            </p>
            <p className="mt-0.5 truncate text-lg leading-snug text-[#1a0dab] dark:text-[#8ab4f8]">{preview.title}</p>
            {preview.description && (
              <p className="mt-0.5 text-sm leading-relaxed text-text-secondary dark:text-zinc-400">{preview.description}</p>
            )}
          </>
        ) : (
          <p className="text-sm text-text-faint">Add a name to see how this page could look in search results.</p>
        )}
      </div>

      {editing && (
        <div id={ids.panel} className="mt-5 space-y-4 border-t border-border dark:border-white/10 pt-4">
          <div>
            <Input
              id={ids.title}
              label="Page title"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={fallbackTitle}
              maxLength={255}
              aria-describedby={`${ids.title}-count`}
            />
            <Counter id={`${ids.title}-count`} length={title.length} limit={META_TITLE_LIMIT} />
          </div>
          <div>
            <label htmlFor={ids.desc} id={ids.descLabel} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
              Meta description
            </label>
            <textarea
              id={ids.desc}
              value={description}
              onChange={(e) => onDescriptionChange(e.target.value)}
              placeholder={fallbackDescription}
              maxLength={500}
              rows={3}
              aria-describedby={`${ids.desc}-count`}
              className="flex w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm shadow-sm shadow-black/5 outline-none placeholder:text-text-faint resize-y focus:border-accent focus:ring-[3px] focus:ring-accent/20"
            />
            <Counter id={`${ids.desc}-count`} length={description.length} limit={META_DESCRIPTION_LIMIT} />
          </div>
          {handle && (
            <div>
              <label htmlFor={ids.handle} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
                URL handle
              </label>
              <div className="flex min-w-0 items-stretch overflow-hidden rounded-lg border border-border dark:border-white/15 focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/20">
                <span className="flex items-center bg-black/[0.03] dark:bg-white/5 px-3 text-sm text-text-faint" dir="ltr">
                  {handle.prefix}
                </span>
                <input
                  id={ids.handle}
                  dir="ltr"
                  value={handle.value}
                  placeholder={handle.placeholder}
                  onChange={(e) => handle.onChange(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                  onBlur={(e) => handle.onChange(slugifyText(e.target.value))}
                  aria-describedby={`${ids.handle}-url`}
                  className="min-w-0 flex-1 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm outline-none"
                />
              </div>
              <p id={`${ids.handle}-url`} className="mt-1 break-all text-xs text-text-faint" dir="ltr">
                {fullUrl}
              </p>
              {handle.status?.kind === "taken" && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" role="status">
                  Another product already uses this handle.
                  {handle.status.suggestion && handle.onUseSuggestion && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={() => handle.onUseSuggestion!((handle.status as { suggestion: string }).suggestion)}
                        className="underline underline-offset-2 cursor-pointer"
                      >
                        Use {handle.status.suggestion}
                      </button>
                    </>
                  )}
                </p>
              )}
              {handle.redirect && (
                <div className="mt-3">
                  <Checkbox
                    label="Create a URL redirect from the old handle"
                    checked={handle.redirect.checked}
                    onChange={(e) => handle.redirect!.onChange(e.target.checked)}
                  />
                  <p className="mt-1 ms-6 text-xs text-text-faint" dir="ltr">
                    {handle.redirect.fromPath} → /{handle.prefix}{handle.value}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
