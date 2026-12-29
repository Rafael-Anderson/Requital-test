"use client";

import { useEffect, useId, useMemo } from "react";
import { Camera, FileText, Upload, X } from "lucide-react";

const LOOK =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-text-primary focus-within:ring-[3px] focus-within:ring-accent/30 hover:bg-page max-md:min-h-11 max-md:flex-1 dark:border-white/15 dark:bg-transparent dark:text-inherit dark:hover:bg-white/10";

// The two ways to give a file: the camera (a phone or tablet opens it), or a file.
export function PhotoButtons({ onFile, accept = "image/*", disabled = false, uploadLabel = "Choose a file" }: { onFile: (f: File) => void; accept?: string; disabled?: boolean; uploadLabel?: string }) {
  const id = useId();
  const pick = (input: HTMLInputElement) => {
    const f = input.files?.[0];
    input.value = "";
    if (f) onFile(f);
  };
  return (
    <div className={`flex flex-wrap gap-2 ${disabled ? "pointer-events-none opacity-50" : ""}`}>
      <label htmlFor={`${id}c`} className={`${LOOK} md:pointer-fine:hidden`}>
        <Camera className="size-4" aria-hidden="true" />
        Take a photo
        <input id={`${id}c`} type="file" accept="image/*" capture="environment" disabled={disabled} className="sr-only" onChange={(e) => pick(e.target)} />
      </label>
      <label htmlFor={`${id}f`} className={LOOK}>
        <Upload className="size-4" aria-hidden="true" />
        {uploadLabel}
        <input id={`${id}f`} type="file" accept={accept} disabled={disabled} className="sr-only" onChange={(e) => pick(e.target)} />
      </label>
    </div>
  );
}

export default function PhotoField({ label, file, onChange }: { label: string; file: File | null; onChange: (f: File | null) => void }) {
  const url = useMemo(() => (file?.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium text-text-secondary dark:text-zinc-400">{label}</p>
      {file ? (
        <div className="flex items-center gap-3 rounded-xl border border-border p-2 dark:border-white/10">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- a preview from memory
            <img src={url} alt="" className="size-14 rounded-lg object-cover" />
          ) : (
            <FileText className="m-3 size-6 text-text-muted" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
          <button type="button" onClick={() => onChange(null)} aria-label="Remove the photo" className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-text-muted hover:bg-page max-md:size-11 dark:hover:bg-white/10">
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <PhotoButtons onFile={onChange} />
      )}
    </div>
  );
}
