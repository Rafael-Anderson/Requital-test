"use client";

import ArabicSection from "@/components/arabic/ArabicSection";
import Card from "@/components/ui/Card";
import Input from "@/components/ui/Input";
import RichTextEditor from "@/components/ui/RichTextEditor";
import ProductMediaGallery from "@/components/ProductMediaGallery";
import type { ProductFormState } from "@/lib/useProductForm";
import RenameImagesButton from "@/components/RenameImagesButton";

export default function ProductFormStepBasics({ form, only }: { form: ProductFormState; only?: "name" | "photos" | "description" }) {
  return (
    <>
      {only !== "photos" && (
      <Card className="space-y-5">
        {only !== "description" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Input label="Title" value={form.name} onChange={(e) => form.setName(e.target.value)} error={form.fieldErrors.name} />
        </div>
        )}
        {only !== "name" && <RichTextEditor label="Description" value={form.description} onChange={form.setDescription} />}
      </Card>
      )}

      {(!only || only === "description") && <ArabicSection editor={form.arabic} hint="Sizes, colours and details are in" />}

      {(!only || only === "photos") && (
      <Card>
        <ProductMediaGallery images={form.images} onChange={form.setImages} productName={form.name} />
        {form.isEdit && form.product && <RenameImagesButton productId={form.product.id} onRenamed={form.setImages} />}
        {form.fieldErrors.image && (
          <p className="mt-1.5 text-xs text-red-600 dark:text-red-400" role="alert">
            {form.fieldErrors.image}
          </p>
        )}
      </Card>
      )}
    </>
  );
}
