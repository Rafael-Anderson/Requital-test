"use client";

import { Suspense } from "react";
import AppLoading from "@/components/AppLoading";
import { TillPage } from "@/components/pos/TillPages";

export default function PosTillPage() {
  return (
    <Suspense fallback={<AppLoading />}>
      <TillPage />
    </Suspense>
  );
}
