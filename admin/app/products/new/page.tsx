"use client";

import BackButton from "@/components/ui/BackButton";
import ProductForm from "@/components/ProductForm";
import PageShell from "@/components/ui/PageShell";
import PageTitle from "@/components/ui/PageTitle";

export default function NewProductPage() {
  return (
    <PageShell>
      <BackButton href="/products" />
      <PageTitle className="text-2xl font-semibold mb-4">New product</PageTitle>
      <ProductForm />
    </PageShell>
  );
}
