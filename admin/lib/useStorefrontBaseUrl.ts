"use client";

import { useEffect, useState } from "react";
import { getShopBasics, storefrontUrlFor } from "./api";

// The shop's public address (verified custom domain, else its requital.io
// subdomain), for previews of a page's full URL. null until loaded or on failure.
export function useStorefrontBaseUrl(): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getShopBasics()
      .then((s) => {
        if (!cancelled) setUrl(storefrontUrlFor(s));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return url;
}
