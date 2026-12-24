"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { resolveImageUrl, uploadThemeImage } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

/** One photo: tap to choose, drop on a computer. Used by every picture setting of the builder. */
export default function ImageField({ value, onChange, label, compact }: { value: string | undefined; onChange: (url: string | undefined) => void; label: string; compact?: boolean }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const src = value ? resolveImageUrl(value) : null;

  async function take(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("Choose a picture: JPG, PNG or WebP.", "error");
    setBusy(true);
    try {
      onChange((await uploadThemeImage(file)).url);
    } catch (err) {
      toast(err instanceof Error && err.message ? `Photo not uploaded: ${err.message}` : "Photo not uploaded. Try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void take(e.dataTransfer.files[0]);
      }}
      className="relative"
    >
      <button
        type="button"
        onClick={() => input.current?.click()}
        aria-label={src ? `Change ${label}` : `Choose ${label}`}
        className={`flex w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl border bg-page text-text-muted transition-colors hover:border-accent hover:text-accent-text dark:bg-white/5 ${
          compact ? "h-20" : "h-28"
        } ${over ? "border-accent bg-accent-tint" : src ? "border-border dark:border-white/15" : "border-dashed border-border dark:border-white/20"}`}
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin" aria-label="Uploading" />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="size-full object-contain" />
        ) : (
          <span className="flex flex-col items-center gap-1.5 text-[13px] font-medium max-md:text-sm">
            <ImagePlus className="size-5" aria-hidden />
            Choose a photo
          </span>
        )}
      </button>
      {src && !busy && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          aria-label={`Remove ${label}`}
          className="absolute end-1.5 top-1.5 flex size-7 cursor-pointer items-center justify-center rounded-lg bg-surface text-text-muted shadow-sm hover:text-danger-text max-md:size-11 dark:bg-zinc-900"
        >
          <Trash2 className="size-3.5 max-md:size-4" />
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
