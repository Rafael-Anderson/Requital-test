"use client";

import { useShop } from "@/lib/shop-context";
import { resolveImageUrl } from "@/lib/api";
import { editableAttrs } from "@/lib/editable-attrs";
import { resolveTextElementStyle, resolveImageElementStyle, themeTextPresetStyle } from "@/lib/theme-element-style";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-html";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";
import { ImageIcon } from "lucide-react";
import PreviewEmpty from "./PreviewEmpty";
import SectionCta from "./SectionCta";
import StoreImage from "@/components/StoreImage";
import { useT } from "@/lib/i18n";

// image/text content now each live on their own block (see backend
// constants.ts's BLOCK_TYPES.image_text) — imagePosition stays a
// section-level layout setting since it's about arrangement, not content.
export default function ImageTextSection({ sectionId, settings, blocks }: { sectionId: string; settings: SectionSettings; blocks: ThemeBlock[] }) {
  const t = useT();
  const { previewMode } = useShop();
  const imageBlock = blocks.find((b) => b.type === "image" && b.visible);
  const textBlock = blocks.find((b) => b.type === "text" && b.visible);
  const imageUrl = resolveImageUrl((imageBlock?.settings.imageUrl as string) ?? null);
  const text = typeof textBlock?.settings.text === "string" ? textBlock.settings.text : "";
  const imageOnRight = settings.imagePosition === "right";

  // Added with the builder's "Add" menu; sections saved before it have neither.
  const headingBlock = blocks.find((b) => b.type === "heading" && b.visible && typeof b.settings.text === "string" && b.settings.text);
  const ctaBlock = blocks.find((b) => b.type === "cta" && b.visible && b.settings.label);

  if (!imageUrl && !text && !headingBlock) {
    return <PreviewEmpty icon={ImageIcon} title={"Add a photo and a few words"} hint={"Shoppers see this section once it has a photo or some text."} />;
  }

  const heading = headingBlock && (
    <h2
      {...editableAttrs(previewMode, { id: headingBlock.id, sectionId, type: "heading", reorderable: true })}
      className="mb-3 text-2xl font-semibold"
      style={{ ...themeTextPresetStyle("h2"), ...resolveTextElementStyle(headingBlock.settings) }}
      dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(headingBlock.settings.text as string) }}
    />
  );
  const cta = ctaBlock && <SectionCta block={ctaBlock} sectionId={sectionId} className="mt-5" />;

  // Inside a scheme-tinted band the wrapper supplies --section-band-py; the
  // section drops its own theme-section-py so the two don't stack.
  const vPad = settings.schemeId ? "" : "theme-section-py";

  // A scheme-banded image_text with NO image is a statement strip (Bloom's
  // "Pick it. Personalise it.", Heritage's "A family business…"), not a
  // half-and-half layout — render it full-width, centred, at a readable size
  // instead of a squeezed left-half column. Only when banded: a non-banded
  // text-only image_text keeps today's exact rendering.
  if (settings.schemeId && !imageUrl && text && textBlock) {
    return (
      <div className={`theme-gutter-x ${vPad} max-w-3xl mx-auto text-center`}>
        {heading}
        {/* #16 — HTML, not plain text (the admin editor is now a TipTap
            WYSIWYG). Sanitised with the same allowlist as rich_text /
            product descriptions; whitespace-pre-line kept so a legacy
            plain-text block's line breaks still render. */}
        <div
          {...editableAttrs(previewMode, { id: textBlock.id, sectionId, type: "body_text", reorderable: true })}
          className="whitespace-pre-line leading-relaxed [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_a]:underline"
          style={{ ...themeTextPresetStyle("paragraph"), ...resolveTextElementStyle(textBlock.settings) }}
          dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(text) }}
        />
        {cta}
      </div>
    );
  }

  return (
    <div className={`theme-gutter-x ${vPad} mx-auto`} style={{ maxWidth: "var(--theme-max-width, 80rem)" }}>
      <div className={`flex flex-col sm:flex-row items-center gap-8 ${imageOnRight ? "sm:flex-row-reverse" : ""}`}>
        {imageUrl && imageBlock && (
          <div
            {...editableAttrs(previewMode, { id: imageBlock.id, sectionId, type: "section_image", reorderable: true })}
            className="w-full sm:w-1/2 aspect-video overflow-hidden bg-black/5"
            style={{ borderRadius: "var(--theme-radius, 8px)" }}
          >
            <StoreImage sizes="(min-width: 768px) 50vw, 100vw" maxWidth={960} src={imageUrl} alt={(imageBlock.settings.alt as string) ?? ""} className="w-full h-full object-cover" style={resolveImageElementStyle(imageBlock.settings)} />
          </div>
        )}
        {(heading || cta || (text && textBlock)) && (
          <div className="w-full sm:w-1/2">
            {heading}
            {/* #16 — see the banded branch above. */}
            {text && textBlock && (
            <div
              {...editableAttrs(previewMode, { id: textBlock.id, sectionId, type: "body_text", reorderable: true })}
              className="whitespace-pre-line text-sm leading-relaxed opacity-80 [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_a]:underline"
              style={{ ...themeTextPresetStyle("paragraph"), ...resolveTextElementStyle(textBlock.settings) }}
              dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(text) }}
            />
            )}
            {cta}
          </div>
        )}
      </div>
    </div>
  );
}
