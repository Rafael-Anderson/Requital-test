"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { preload } from "react-dom";
import { resolveImageUrl } from "@/lib/api";
import { isOptimizableImage, responsiveImageAttrs } from "@/lib/image-url";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "loading"> & {
  src: string | null | undefined;
  alt: string;
  // The CSS width the image is drawn at, for the browser to pick a file
  // (e.g. "(min-width: 768px) 25vw, 50vw"). Required: a wrong guess only costs bytes.
  sizes: string;
  // The widest the image is ever drawn, in CSS pixels (caps the srcset).
  maxWidth?: number;
  // The page's main image (LCP): loads first, never lazily.
  priority?: boolean;
  // Above the fold but not the main image: loads now, at normal priority.
  eager?: boolean;
  // Fade the photo in when it arrives. It is hidden only while the page is running and still
  // waiting for it, never in the server's HTML: a photo that beat the script, or a page whose
  // script is late or never comes, shows it straight away.
  fadeIn?: boolean;
};

// The server has no layout to wait for, and React warns about useLayoutEffect there.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// A plain <img> for merchant images with responsive, re-encoded sources when the
// image is one of our uploads (lib/image-url.ts), lazy loading below the fold,
// and a fallback: if the optimised file cannot load, it switches to the
// original URL, so an optimiser problem can never leave a broken image.
export default function StoreImage({ src, alt, sizes, maxWidth = 1920, priority, eager, fadeIn, onLoad, onError, style, ...rest }: Props) {
  const resolved = resolveImageUrl(src ?? null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  const optimize = !failed && !!resolved && isOptimizableImage(resolved);
  const attrs = optimize && resolved ? responsiveImageAttrs(resolved, maxWidth) : null;

  // An error that happened before hydration fired no React handler: catch it here.
  useEffect(() => {
    const img = ref.current;
    if (optimize && img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [optimize]);

  const [waiting, setWaiting] = useState(false);
  useBrowserLayoutEffect(() => {
    if (fadeIn && ref.current && !ref.current.complete) setWaiting(true);
  }, [fadeIn]);

  // The page's main image is also announced in <head> as a high-priority preload,
  // so the browser starts it before it reaches the <img> in the body (and before
  // any stylesheet or script). React hoists this into the server HTML's <head>
  // and dedupes it per URL. Same srcset/sizes as the <img>, so it is the same file.
  if (priority && resolved) {
    preload(attrs?.src ?? resolved, {
      as: "image",
      fetchPriority: "high",
      ...(attrs ? { imageSrcSet: attrs.srcSet, imageSizes: sizes } : {}),
    });
  }

  if (!resolved) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      {...rest}
      src={attrs?.src ?? resolved}
      srcSet={attrs?.srcSet}
      sizes={attrs ? sizes : undefined}
      alt={alt}
      loading={priority || eager ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding={priority ? "sync" : "async"}
      style={waiting ? { ...style, opacity: 0, transition: "none" } : style}
      onLoad={(e) => {
        setWaiting(false);
        onLoad?.(e);
      }}
      onError={(e) => {
        setWaiting(false);
        if (optimize) setFailed(true);
        onError?.(e);
      }}
    />
  );
}
