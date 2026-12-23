"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HEADER_ACTIONS_ID } from "@/components/phone/PhoneTopBar";

// Puts a page's own buttons (a "More actions" menu, say) at the end of the phone's top bar.
export default function HeaderActions({ children }: { children: ReactNode }) {
  const [spot, setSpot] = useState<HTMLElement | null>(null);
  useEffect(() => setSpot(document.getElementById(HEADER_ACTIONS_ID)), []);
  return spot ? createPortal(children, spot) : null;
}
