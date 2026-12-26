"use client";

import type { ReactNode } from "react";
import { ARABIC, THEME_TEXTS } from "./arabic.generated";
import { giveArabic } from "./text";
import "./arabic.css";

// Loaded only for an Arabic page (next/dynamic in ShopLayoutClient): the texts, and the
// fonts and small layout corrections in arabic.css.
giveArabic(ARABIC, THEME_TEXTS);

export default function ArabicTexts({ children }: { children: ReactNode }) {
  return children;
}
