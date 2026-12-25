"use client";

import { useEffect, useState } from "react";
import { getShopBasics } from "./api";

// "Asia/Dubai" until the shop's own answer arrives, which is what it is for most shops.
export function useShopTimezone(): string {
  const [timezone, setTimezone] = useState("Asia/Dubai");
  useEffect(() => {
    let live = true;
    getShopBasics()
      .then((s) => live && s.timezone && setTimezone(s.timezone))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return timezone;
}
