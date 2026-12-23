"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HEADER_ACTIONS_ID } from "@/components/phone/PhoneTopBar";

const never = () => () => {};

// Puts a page's own buttons (a "More actions" menu, say) at the end of the phone's top bar.
export default function HeaderActions({ children }: { children: ReactNode }) {
  const spot = useSyncExternalStore(never, () => document.getElementById(HEADER_ACTIONS_ID), () => null);
  return spot ? createPortal(children, spot) : null;
}
