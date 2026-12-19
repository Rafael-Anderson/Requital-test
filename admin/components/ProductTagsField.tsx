"use client";

import { useId } from "react";
import { X } from "lucide-react";
import { TAGS_HELP, MAX_TAGS_PER_PRODUCT } from "@/lib/product-tags";
import type { ProductFormState } from "@/lib/useProductForm";

// Tag chips with autocomplete from the shop's existing tags (a native datalist,
// so keyboard and screen readers work as for any input). Enter or a comma adds.
export default function ProductTagsField({ form }: { form: ProductFormState }) {
  const id = useId();
  const listId = `${id}-list`;
  const taken = new Set(form.tags.map((t) => t.toLowerCase()));
  const suggestions = form.tagSuggestions.filter((t) => !taken.has(t.toLowerCase()));
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text-secondary dark:text-zinc-400">
        Tags
      </label>
      {form.tags.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Tags on this product">
          {form.tags.map((tag) => (
            <li
              key={tag}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/5 dark:bg-white/10 ps-2.5 pe-1 py-0.5 text-xs"
            >
              <span className="truncate">{tag}</span>
              <button
                type="button"
                onClick={() => form.removeTag(tag)}
                aria-label={`Remove ${tag}`}
                className="inline-flex size-5 items-center justify-center rounded-full text-text-faint hover:bg-black/10 hover:text-red-600 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        type="text"
        list={listId}
        value={form.tagDraft}
        onChange={(e) => {
          const value = e.target.value;
          // Picking from the list fills the whole value: add it at once.
          if (form.tagSuggestions.some((t) => t === value)) form.addTag(value);
          else form.setTagDraft(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            form.addTag();
          }
        }}
        onBlur={() => form.tagDraft.trim() && form.addTag()}
        placeholder={form.tags.length >= MAX_TAGS_PER_PRODUCT ? "Tag limit reached" : "Add a tag and press Enter"}
        disabled={form.tags.length >= MAX_TAGS_PER_PRODUCT}
        aria-describedby={`${id}-help`}
        aria-invalid={form.tagError ? true : undefined}
        className="w-full rounded-lg border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20 disabled:opacity-60"
      />
      <datalist id={listId}>
        {suggestions.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      {form.tagError && (
        <p className="mt-1 text-xs text-red-600" role="alert">
          {form.tagError}
        </p>
      )}
      <p id={`${id}-help`} className="mt-1 text-xs text-text-faint">
        {TAGS_HELP}
      </p>
    </div>
  );
}
