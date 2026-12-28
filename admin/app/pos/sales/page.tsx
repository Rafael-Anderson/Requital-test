"use client";

import { Suspense } from "react";
import AppLoading from "@/components/AppLoading";
import SalesList from "@/components/pos/SalesList";

export default function PosSalesPage() {
  return (
    <Suspense fallback={<AppLoading />}>
      <SalesList />
    </Suspense>
  );
}
