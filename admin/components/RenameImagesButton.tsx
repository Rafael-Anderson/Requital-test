"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/lib/dialogs";
import { getProduct, renameProductImages } from "@/lib/api";
import type { GalleryImage } from "@/components/ProductMediaGallery";

// "Rename image files to match product names": gives this product's images
// readable file names from its URL handle. The old files stay, so links already
// shared (emails, feeds, search results) keep working.
export default function RenameImagesButton({
  productId,
  onRenamed,
}: {
  productId: number;
  onRenamed: (images: GalleryImage[]) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function run() {
    const ok = await confirmDialog({
      message: "Rename this product's image files after its URL handle? Old image links keep working.",
      confirmLabel: "Rename files",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { renamed } = await renameProductImages(productId);
      const fresh = await getProduct(productId);
      onRenamed(fresh.images.map((i) => ({ url: i.url, order: i.order, alt: i.alt ?? null })));
      toast(renamed === 0 ? "Image files already match the product name" : `Renamed ${renamed} image file${renamed === 1 ? "" : "s"}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not rename the image files", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="secondary" size="sm" className="mt-3" loading={busy} onClick={run}>
      Rename image files to match product name
    </Button>
  );
}
