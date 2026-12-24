"use client";

import type { LucideIcon } from "lucide-react";
import { useShop } from "@/lib/shop-context";

// Shown only inside the theme builder, where a section that has nothing to show yet would
// otherwise be invisible and impossible to tap. Shoppers never see it.
export default function PreviewEmpty({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  const { previewMode } = useShop();
  if (!previewMode) return null;
  return (
    <div className="theme-gutter-x py-6 mx-auto" style={{ maxWidth: "var(--theme-max-width, 80rem)" }} data-preview-empty>
      <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-current/20 px-6 py-10 text-center">
        <Icon className="size-7 opacity-50" aria-hidden="true" />
        <p className="text-base font-semibold">{title}</p>
        <p className="max-w-sm text-sm opacity-70">{hint}</p>
      </div>
    </div>
  );
}
