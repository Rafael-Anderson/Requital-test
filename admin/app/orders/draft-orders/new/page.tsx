"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import BackButton from "@/components/ui/BackButton";
import DraftOrderBuilder from "@/components/DraftOrderBuilder";
import PageTitle from "@/components/ui/PageTitle";

// Orders > Create order. `?customerId=` (from a customer's page) prefills them.
function NewDraftOrder() {
  const { user } = useAuth();
  const params = useSearchParams();
  const customerId = Number(params.get("customerId")) || undefined;
  return <DraftOrderBuilder customerId={customerId} mayChangePrices={user?.role !== "cashier"} />;
}

export default function NewDraftOrderPage() {
  return (
    <div>
      <BackButton href="/orders/draft-orders" />
      <PageTitle className="text-2xl font-semibold mb-4">Create order</PageTitle>
      {/* useSearchParams() needs a Suspense boundary for the static build. */}
      <Suspense fallback={null}>
        <NewDraftOrder />
      </Suspense>
    </div>
  );
}
