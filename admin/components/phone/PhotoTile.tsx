"use client";

import { useState } from "react";
import { Flower2, type LucideIcon } from "lucide-react";
import { resolveImageUrl, smallPhotoUrl, type SmallPhotoWidth } from "@/lib/api";
import { TILE } from "@/components/phone/look";

// A product photo, or the design's clean tint tile when there is none. It asks for a small
// copy first: a shop's own photo can be 2 MB, and a till shows sixty of them.
export default function PhotoTile({ src, className = "size-14 rounded-2xl", icon: Icon = Flower2, width = 256 }: { src?: string | null; className?: string; icon?: LucideIcon; width?: SmallPhotoWidth }) {
  const [failed, setFailed] = useState<{ src: typeof src; urls: number }>({ src, urls: 0 });
  const urls = [smallPhotoUrl(src, width), resolveImageUrl(src)].filter((u) => u !== null);
  const tried = failed.src === src ? failed.urls : 0;
  const url = urls[tried];
  if (!url) {
    return (
      <span className={`${TILE} ${className}`}>
        <Icon className="size-1/2" strokeWidth={1.6} aria-hidden="true" />
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed({ src, urls: tried + 1 })} className={`${className} shrink-0 object-cover`} />;
}
