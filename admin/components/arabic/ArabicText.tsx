"use client";

import { useState } from "react";
import Input from "@/components/ui/Input";
import RichTextEditor from "@/components/ui/RichTextEditor";
import Textarea from "@/components/ui/Textarea";
import type { TranslationItem } from "@/lib/types";

const RTL = { dir: "rtl", lang: "ar" } as const;

const plain = (html: string) =>
  html
    .replace(/<\/(p|li|h\d|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{2,}/g, "\n")
    .trim();

function English({ item }: { item: TranslationItem }) {
  const [open, setOpen] = useState(false);
  const text = item.html ? plain(item.en) : item.en;
  return (
    <div className="min-w-0 text-sm text-text-secondary dark:text-zinc-300">
      <p lang="en" className={`whitespace-pre-line break-words ${open ? "" : "line-clamp-4"}`}>
        {text}
      </p>
      {text.length > 220 && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-1 cursor-pointer text-sm font-medium text-accent-text max-md:min-h-11 dark:text-brand-mint">
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

// One text: the English on the left (above, on a phone) and its Arabic beside it.
export default function ArabicText({
  item,
  value,
  onChange,
  title,
}: {
  item: TranslationItem;
  value: string;
  onChange: (ar: string) => void;
  title: string;
}) {
  const label = `${title} in Arabic`;
  return (
    <div className="grid gap-x-5 gap-y-2 md:grid-cols-2">
      <div className="min-w-0">
        <p className="mb-1 text-[13px] font-medium text-text-primary dark:text-zinc-100">
          {title}
          {item.outdated && (
            <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900 dark:text-amber-200">
              English changed since
            </span>
          )}
        </p>
        <English item={item} />
      </div>
      <div className="min-w-0">
        {item.html ? (
          <>
            <RichTextEditor label={label} value={value} onChange={onChange} arabic />
            {!value && (
              <button type="button" onClick={() => onChange(item.en)} className="mt-1 cursor-pointer text-sm font-medium text-accent-text max-md:min-h-11 dark:text-brand-mint">
                Copy the English here to keep its layout
              </button>
            )}
          </>
        ) : item.long ? (
          <Textarea label={label} value={value} onChange={(e) => onChange(e.target.value)} {...RTL} />
        ) : (
          <Input label={label} value={value} onChange={(e) => onChange(e.target.value)} {...RTL} />
        )}
        {item.optional && <p className="mt-1 text-xs text-text-faint max-md:text-sm">Optional. Without it, Google sees the Arabic name and description.</p>}
      </div>
    </div>
  );
}
