"use client";

import Link from "next/link";
import ArabicText from "@/components/arabic/ArabicText";
import Card from "@/components/ui/Card";
import type { ArabicEditor } from "@/lib/useArabicEditor";

// The Arabic part of a form. It is saved by the form's own Save button.
export default function ArabicSection({ editor, plain = false, hint }: { editor: ArabicEditor; plain?: boolean; hint?: string }) {
  if (!editor.items.length) return null;
  const missing = editor.items.filter((i) => !i.optional && !(editor.edits[i.key] ?? i.ar).trim()).length;
  const body = (
    <>
      <div className="mb-4">
        <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">Arabic</h3>
        <p className="mt-1 text-xs text-text-faint max-md:text-sm">
          {missing > 0 ? `${missing} still in English. Shoppers reading Arabic see the English until you write it.` : "Everything here has Arabic."}
          {hint && (
            <>
              {" "}
              {hint}{" "}
              <Link href="/settings/storefront/arabic" className="text-accent-text hover:underline dark:text-brand-mint">
                Settings &gt; Arabic
              </Link>
              .
            </>
          )}
        </p>
      </div>
      <div className="space-y-5">
        {editor.items.map((i) => (
          <ArabicText key={i.key} item={i} title={i.label} value={editor.edits[i.key] ?? i.ar} onChange={(ar) => editor.set(i.key, ar)} />
        ))}
      </div>
    </>
  );
  return plain ? <section className="border-t border-border pt-4 dark:border-white/10">{body}</section> : <Card>{body}</Card>;
}
