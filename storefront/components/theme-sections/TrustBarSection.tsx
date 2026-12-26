"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, Clock, Heart, Leaf, Shield, Star, Truck, type LucideIcon } from "lucide-react";
import { resolveTextElementStyle, themeTextPresetStyle } from "@/lib/theme-element-style";
import { editableAttrs } from "@/lib/editable-attrs";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-html";
import { shopLink } from "@/lib/shop-link";
import { useShop } from "@/lib/shop-context";
import { useRatingSummary } from "@/lib/rating-summary";
import PreviewEmpty from "./PreviewEmpty";
import { useCountUp } from "@/lib/use-count-up";
import type { SectionSettings, ThemeBlock } from "@/lib/theme-config-types";
import { useT } from "@/lib/i18n";

const TRUST_ICON: Record<string, LucideIcon> = {
  check: Check,
  truck: Truck,
  shield: Shield,
  star: Star,
  heart: Heart,
  clock: Clock,
  leaf: Leaf,
};

// Trust / social-proof strip (theme-builder-expansion Phase 6). A row of
// `trust_item` blocks (icon + short text) plus an optional `rating_badge`.
// Purely presentational — no data fetching. Renders nothing when there is
// no visible content.
export default function TrustBarSection({
  sectionId,
  settings,
  blocks,
}: {
  sectionId: string;
  settings: SectionSettings;
  blocks: ThemeBlock[];
}) {
  const t = useT();
  const { shopBasePath, previewMode } = useShop();
  const visible = [...blocks].filter((b) => b.visible).sort((a, b) => a.order - b.order);
  const headingBlock = visible.find((b) => b.type === "heading");
  const heading = typeof headingBlock?.settings.text === "string" ? headingBlock.settings.text.trim() : "";
  const items = visible.filter((b) => b.type === "trust_item" && typeof b.settings.text === "string" && b.settings.text.trim());
  const ratingBlock = visible.find((b) => b.type === "rating_badge");
  const { summary, loaded } = useRatingSummary(!!ratingBlock);

  if (items.length === 0 && !summary && !heading) {
    if (!loaded && ratingBlock) return null;
    return (
      <PreviewEmpty
        icon={Star}
        title={ratingBlock ? "Your rating shows here" : "Add your first point"}
        hint={
          ratingBlock
            ? "It appears by itself once customers have rated their orders. Until then shoppers see nothing here."
            : "A few words about buying from you, with an icon. Shoppers see nothing here until you add one."
        }
      />
    );
  }

  const banded = !!settings.schemeId;
  // Inside a scheme band the wrapper supplies --section-band-py and the tint
  // is the divider; otherwise keep today's exact `border-y` + `py-5`.
  const outerClass = banded ? "" : "border-y border-stroke";
  const vPad = banded ? "" : "py-5";
  // Rating badge layout. DEFAULT "stacked" is byte-identical (rating on its
  // own line under the trust items). "inline" folds it into the same wrap
  // row. When stacked with items above it, a hairline + top spacing make the
  // two tiers read as deliberate, not an accidental wrap.
  const ratingInline = settings.ratingLayout === "inline";

  const itemEls = items.map((b, i) => {
    const Icon = TRUST_ICON[(b.settings.icon as string) ?? "check"] ?? Check;
    return (
      <span key={b.id} {...editableAttrs(previewMode, { id: b.id, sectionId, type: "trust_item", reorderable: true })} className="inline-flex items-center gap-2 text-sm theme-stagger-child" style={{ "--i": i } as CSSProperties}>
        <Icon className="size-4 shrink-0 text-accent" aria-hidden="true" />
        {b.settings.text as string}
      </span>
    );
  });

  const ratingEl =
    summary && ratingBlock ? (
      <span {...editableAttrs(previewMode, { id: ratingBlock.id, sectionId, type: "rating_badge" })}>
      <RatingBadge
        rating={summary.average}
        label={`${summary.count} ${summary.count === 1 ? "rating" : "ratings"}`}
        url={shopLink(ratingBlock.settings.url, shopBasePath) ?? ""}
        countUp={ratingBlock.settings.countUp === true}
      />
      </span>
    ) : null;

  return (
    <div className={outerClass}>
      <div className={`mx-auto theme-gutter-x ${vPad} flex flex-col items-center gap-3 text-center`} style={{ maxWidth: "var(--theme-max-width, 80rem)" }}>
        {headingBlock && heading && (
          <h2
            {...editableAttrs(previewMode, { id: headingBlock.id, sectionId, type: "heading" })}
            className="text-lg font-semibold"
            style={{ ...themeTextPresetStyle("h3"), ...resolveTextElementStyle(headingBlock.settings) }}
            dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(heading) }}
          />
        )}
        {ratingInline ? (
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
            {itemEls}
            {ratingEl}
          </div>
        ) : (
          <>
            {itemEls.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">{itemEls}</div>
            )}
            {ratingEl && itemEls.length > 0 ? (
              <div className="mt-1 pt-3 border-t border-current/10 w-full max-w-xs flex justify-center">{ratingEl}</div>
            ) : (
              ratingEl
            )}
          </>
        )}
      </div>
    </div>
  );
}

// §8.7 item 3 — countUp animates `rating` only, never `label` (free text with
// no stored numeric field — 'Trusted by thousands' has no number to parse at
// all). Stars stay driven by the real, final `rating`, not the animating
// value, to avoid flickering through fill states as the number ramps up.
//
// Uses its own IntersectionObserver rather than ScrollAnimatedWrapper's:
// that wrapper renders bare children with no observer at all when the
// section's motion.entrance is 'none' (the same trap section.settings.motion
// .stagger already fell into), so reusing it would make count-up silently
// inert on a trust_bar with no configured entrance. One-shot (unobserve
// after first intersect) — no replay.
function RatingBadge({ rating, label, url, countUp }: { rating: number; label: string; url: string; countUp: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (!countUp || inView) return;
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.unobserve(el);
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [countUp, inView]);

  const animatedRating = useCountUp(rating, countUp && inView);
  const displayRating = countUp ? animatedRating : rating;

  const rounded = Math.round(Math.max(0, Math.min(5, rating)));
  const stars = (
    <span className="inline-flex" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`size-4 ${n <= rounded ? "fill-amber-400 text-amber-400" : "text-zinc-300"}`} />
      ))}
    </span>
  );
  const inner = (
    <span ref={ref} className="inline-flex items-center gap-2 text-sm font-medium">
      {stars}
      {displayRating.toFixed(1)}
      {label && <span className="text-price-main font-normal">· {label}</span>}
    </span>
  );
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="hover:opacity-80">
      {inner}
    </a>
  ) : (
    inner
  );
}
