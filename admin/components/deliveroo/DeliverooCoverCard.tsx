"use client";

import { useRef, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { resetDeliverooCover, resolveImageUrl, uploadDeliverooCover } from "@/lib/api";
import type { DeliverooCover } from "@/lib/types";

// The wide picture at the top of the shop's page on Deliveroo. Without an upload
// the server makes one from the shop's banner, logo or colour.
export default function DeliverooCoverCard({ cover, onChanged }: { cover: DeliverooCover; onChanged: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "reset" | null>(null);

  async function run(name: "upload" | "reset", fn: () => Promise<unknown>) {
    setBusy(name);
    try {
      await fn();
      toast("Cover image saved. It goes to Deliveroo with the next sync.");
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not save the cover image", "error");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <Card className="space-y-3 lg:col-span-2">
      <div>
        <h2 className="text-[15px] font-bold">Cover image</h2>
        <p className="mt-1 text-xs text-text-faint">
          The wide picture customers see at the top of your shop on Deliveroo. JPEG, PNG or WebP, at least 1920 x 1080 pixels. Other shapes are cropped to 16:9.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- served by the API, not a Next asset */}
        <img
          src={resolveImageUrl(cover.path) ?? ""}
          alt="Your Deliveroo cover image"
          className="aspect-video w-full max-w-sm rounded-lg border border-gray-200 object-cover dark:border-white/10"
        />
        <div className="space-y-2">
          {cover.isDefault && <p className="text-xs text-text-secondary">Made from your shop&apos;s branding.</p>}
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Deliveroo cover image file"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void run("upload", () => uploadDeliverooCover(file));
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" loading={busy === "upload"} onClick={() => input.current?.click()}>
              Upload a cover image
            </Button>
            {!cover.isDefault && (
              <Button size="sm" variant="secondary" loading={busy === "reset"} onClick={() => void run("reset", resetDeliverooCover)}>
                Use the default
              </Button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
