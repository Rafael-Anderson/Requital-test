"use client";

import TouchGrip from "@/components/phone/TouchGrip";
import { useRef, useState } from "react";
import { Camera, GripVertical, Images, Star, X } from "lucide-react";
import { PLAIN } from "@/components/phone/look";
import { usePhone } from "@/lib/usePhone";
import { resolveImageUrl, uploadProductImage } from "@/lib/api";
import ImageDropzone from "@/components/ui/ImageDropzone";
import { useToast } from "@/components/ui/Toast";
import Tooltip from "@/components/ui/Tooltip";

export interface GalleryImage {
  url: string;
  order: number;
  // Alt text; blank = the product name is used on the storefront.
  alt?: string | null;
}

// Multi-image gallery with drag-to-reorder — no existing component in this
// app supports more than one image (ImageDropzone is strictly single-image,
// confirmed before building this), so the grid/reorder/remove UI here is new;
// the actual upload still goes through the same ImageDropzone + /products/upload
// pipeline Theme/Bio Links already use, just called once per added file.
// Position 0 is always the featured image (synced to product.thumbnail
// server-side) — reordering the grid changes which image that is.
export default function ProductMediaGallery({
  images,
  onChange,
  productName,
}: {
  images: GalleryImage[];
  onChange: (images: GalleryImage[]) => void;
  // Shown as each alt field's placeholder: what the storefront uses when blank.
  productName?: string;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const phone = usePhone();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);

  async function handleAdd(...files: File[]) {
    setUploading(true);
    let next = images;
    try {
      for (const file of files) {
        const uploaded = await uploadProductImage(file);
        next = [...next, { url: uploaded.url, order: next.length }].map((img, i) => ({ ...img, order: i }));
        onChange(next);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to upload image", "error");
    } finally {
      setUploading(false);
    }
  }

  function pick(input: HTMLInputElement) {
    const files = [...(input.files ?? [])];
    // The same photo can be picked again after it was removed.
    input.value = "";
    if (files.length) void handleAdd(...files);
  }

  function handleRemove(index: number) {
    const next = images.filter((_, i) => i !== index).map((img, i) => ({ ...img, order: i }));
    onChange(next);
  }

  function handleDrop(index: number) {
    if (dragIndex === null || dragIndex === index) return;
    const next = [...images];
    const [moved] = next.splice(dragIndex, 1);
    next.splice(index, 0, moved);
    onChange(next.map((img, i) => ({ ...img, order: i })));
    setDragIndex(null);
  }

  return (
    <div>
      <label className="text-sm font-medium text-text-secondary dark:text-zinc-400 block mb-1.5">Media</label>
      {images.length > 0 && (
        <div className="grid grid-cols-3 max-md:grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
          {images.map((img, i) => (
            <div key={img.url + i} className="min-w-0">
            <div
              draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDrop(i)}
              className="relative group aspect-square rounded-lg border border-border dark:border-white/10 overflow-hidden bg-black/5 dark:bg-white/5 cursor-grab"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={resolveImageUrl(img.url) ?? ""} alt="" className="w-full h-full object-cover" />
              {i === 0 && (
                <span className="absolute top-1 start-1 inline-flex items-center gap-1 rounded-full bg-black/70 text-white px-1.5 py-0.5 text-[10px] max-md:text-xs font-medium">
                  <Star className="size-2.5 fill-current" />
                  Featured
                </span>
              )}
              <TouchGrip className="absolute top-1 end-1 p-0.5 rounded bg-black/50 text-white opacity-0 group-hover:opacity-100 max-md:rounded-full max-md:opacity-100 transition-opacity">
                <GripVertical className="size-3.5 max-md:size-5" />
              </TouchGrip>
              <Tooltip label="Remove this image">
                <button
                  type="button"
                  onClick={() => handleRemove(i)}
                  aria-label="Remove image"
                  className="absolute bottom-1 end-1 p-1 rounded-full bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-red-600 transition-colors cursor-pointer max-md:flex max-md:items-center max-md:justify-center max-md:opacity-100"
                >
                  <X className="size-3 max-md:size-5" />
                </button>
              </Tooltip>
            </div>
            <input
              type="text"
              value={img.alt ?? ""}
              onChange={(e) => onChange(images.map((x, k) => (k === i ? { ...x, alt: e.target.value } : x)))}
              placeholder={productName?.trim() || "Alt text"}
              maxLength={255}
              aria-label={`Alt text for image ${i + 1}`}
              className="mt-1 w-full min-w-0 rounded-md border border-border dark:border-white/15 bg-surface dark:bg-zinc-900 px-2 py-1 text-xs outline-none placeholder:text-text-faint focus:border-accent"
            />
            </div>
          ))}
        </div>
      )}
      {phone ? (
        <>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Take a photo" onChange={(e) => pick(e.target)} />
          <input ref={album} type="file" accept="image/*" multiple className="hidden" aria-label="Choose photos" onChange={(e) => pick(e.target)} />
          <div className="flex gap-2.5 [&>button]:flex-1">
            <button type="button" disabled={uploading} onClick={() => camera.current?.click()} className={`${PLAIN} px-2`}>
              <Camera className="size-5 shrink-0" aria-hidden="true" />
              Take photo
            </button>
            <button type="button" disabled={uploading} onClick={() => album.current?.click()} className={PLAIN}>
              <Images className="size-5 shrink-0" aria-hidden="true" />
              Choose
            </button>
          </div>
          <p className="mt-2 text-xs text-text-faint" role="status">
            {uploading ? "Uploading…" : images.length > 1 ? "Hold and drag a photo to move it. The first one is the main photo." : "The first photo is the main one."}
          </p>
        </>
      ) : (
      <ImageDropzone
        preview={null}
        onFileSelected={handleAdd}
        label="Add image"
        hint={uploading ? "Uploading…" : "Drag to reorder. The first image is used as the featured thumbnail."}
      />
      )}
    </div>
  );
}
