"use client";

import { useEffect, useState } from "react";
import { privateFile } from "@/lib/buying";
import { smallText } from "@/components/buying/parts";

// A picture that needs the sign-in: fetched, shown from memory, let go when it leaves.
export default function PrivatePhoto({ path, alt, className = "" }: { path: string; alt: string; className?: string }) {
  const [shown, setShown] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    privateFile(path)
      .then((u) => {
        url = u;
        if (live) setShown({ path, url: u });
        else URL.revokeObjectURL(u);
      })
      .catch(() => live && setShown({ path, url: null }));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  const now = shown?.path === path ? shown : null;
  if (!now) return <div className={`animate-pulse rounded-xl bg-border-light dark:bg-white/10 ${className} min-h-40`} aria-busy="true" />;
  if (!now.url) return <p className={smallText}>This picture could not be opened.</p>;
  // eslint-disable-next-line @next/next/no-img-element -- a blob from memory, nothing to optimise
  return <img src={now.url} alt={alt} className={className} />;
}
