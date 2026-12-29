"use client";

import { useState } from "react";
import { Flower2, type LucideIcon } from "lucide-react";
import { resolveImageUrl } from "@/lib/api";
import { TILE } from "@/components/phone/look";

// A product photo, or the design's clean tint tile when there is none.
export default function PhotoTile({ src, className = "size-14 rounded-2xl", icon: Icon = Flower2 }: { src?: string | null; className?: string; icon?: LucideIcon }) {
  const [broken, setBroken] = useState(false);
  const url = resolveImageUrl(src);
  if (!url || broken) {
    return (
      <span className={`${TILE} ${className}`}>
        <Icon className="size-1/2" strokeWidth={1.6} aria-hidden="true" />
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className={`${className} shrink-0 object-cover`} />;
}
