"use client";

import { useEffect, useRef, type HTMLAttributes } from "react";
import { watchRowCards } from "@/lib/row-cards";

// A plain wrapper for a hand-built <table> placed directly inside: unchanged on a
// desktop, one card per row on a phone. Table and ScrollFade already do this.
export default function RowCards(props: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? watchRowCards(ref.current) : undefined), []);
  return <div ref={ref} data-cards {...props} />;
}
