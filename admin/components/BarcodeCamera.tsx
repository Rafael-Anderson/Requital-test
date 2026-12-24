"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ScanBarcode, X } from "lucide-react";
import { barcodeReader } from "@/lib/barcode";
import { buzz, isApp, phoneSettings } from "@/lib/native";
import { useIsApp } from "@/lib/useIsApp";

const LOOK_EVERY_MS = 120;
// The same code counts again only after it was out of sight for this long.
const AWAY_MS = 900;
const WIDTH = 960;

type Answer = { good: boolean; text: string } | void;
type OnCode = (code: string) => Answer | Promise<Answer>;

/**
 * The camera as a barcode reader. `keep` leaves it open for the next one and shows what
 * became of each; without it the first code closes it.
 */
function BarcodeCamera({ title, keep, onCode, onClose }: { title: string; keep: boolean; onCode: OnCode; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<"blocked" | "none" | null>(null);
  const [ready, setReady] = useState(false);
  const [said, setSaid] = useState<{ good: boolean; text: string } | null>(null);
  const act = useRef({ onCode, onClose });
  useEffect(() => {
    act.current = { onCode, onClose };
  });

  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let last = { code: "", at: 0 };
    const canvas = document.createElement("canvas");

    async function look(read: Awaited<ReturnType<typeof barcodeReader>>) {
      const v = video.current;
      if (!live) return;
      if (v && v.videoWidth && document.visibilityState === "visible") {
        // The middle band only: what is inside the frame on the screen.
        const w = v.videoWidth;
        const h = Math.min(v.videoHeight, Math.round(w * 0.6));
        const scale = Math.min(1, WIDTH / w);
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(v, 0, (v.videoHeight - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
        const code = await read(ctx.getImageData(0, 0, canvas.width, canvas.height)).catch(() => null);
        if (!live) return;
        const now = Date.now();
        if (code && (code !== last.code || now - last.at > AWAY_MS)) {
          last = { code, at: now };
          if (!keep) {
            buzz();
            act.current.onClose();
            return void act.current.onCode(code);
          }
          const answer = await act.current.onCode(code);
          if (!live) return;
          buzz(answer && !answer.good ? "no" : undefined);
          setSaid(answer ?? { good: true, text: code });
          last.at = Date.now();
        } else if (code) last.at = now;
      }
      timer = setTimeout(() => void look(read), LOOK_EVERY_MS);
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (err) {
        if (live) setProblem(err instanceof DOMException && err.name === "NotAllowedError" ? "blocked" : "none");
        return;
      }
      if (!live) return stream.getTracks().forEach((t) => t.stop());
      try {
        video.current!.srcObject = stream;
        await video.current!.play();
        const read = await barcodeReader();
        if (!live) return;
        setReady(true);
        void look(read);
      } catch {
        if (live) setProblem("none");
      }
    })();
    return () => {
      live = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [keep]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    // Before the window underneath sees it: Back closes the camera only.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      act.current.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[150] flex flex-col bg-black text-white outline-none">
      <div className="z-10 flex min-h-16 items-center justify-between gap-3 px-4 pt-[env(safe-area-inset-top)]">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close the camera" className="-me-2 flex size-12 cursor-pointer items-center justify-center rounded-full">
          <X className="size-6" aria-hidden="true" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video ref={video} muted playsInline className="absolute inset-0 size-full object-cover" />
        {!problem && <div className="absolute inset-0 m-auto h-44 w-[84%] max-w-sm rounded-[22px] border-[3px] border-white shadow-[0_0_0_100vmax_rgb(0_0_0/0.45)]" aria-hidden="true" />}
        {problem && (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
            <p className="text-lg font-bold">{problem === "blocked" ? "This phone does not let Requital use the camera" : "The camera could not start"}</p>
            <p className="text-base text-white/75">{problem === "blocked" ? "Allow Camera for Requital in the phone's settings, then open this again. You can also type the code." : "Close this and try again, or type the code."}</p>
            {problem === "blocked" && isApp() && (
              <button type="button" onClick={() => void phoneSettings("app")} className="min-h-[52px] cursor-pointer rounded-[14px] bg-white px-6 text-base font-bold text-text-primary">
                Open the phone&apos;s settings
              </button>
            )}
          </div>
        )}
      </div>
      <div className="z-10 min-h-24 px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
        <p role="status" className={`flex min-h-12 items-center justify-center gap-2 text-center text-base font-semibold ${said && !said.good ? "text-red-300" : ""}`}>
          {said?.good && <Check className="size-5 shrink-0 text-brand-mint" aria-hidden="true" />}
          {said ? said.text : problem ? "" : ready ? "Hold the barcode inside the frame" : "Starting the camera"}
        </p>
        {keep && (
          <button type="button" onClick={onClose} className="mt-2 min-h-14 w-full cursor-pointer rounded-[18px] bg-accent text-lg font-bold">
            Done
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Opens the camera. Not there in a browser: a scanner types into the field as ever. */
export default function ScanButton({ label, title, keep = false, onCode, className }: { label: string; title: string; keep?: boolean; onCode: OnCode; className?: string }) {
  const app = useIsApp();
  const [open, setOpen] = useState(false);
  if (!app) return null;
  return (
    <>
      <button type="button" aria-label={label} onClick={() => setOpen(true)} className={className ?? "flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-[14px] bg-accent-tint text-accent-text active:opacity-80 dark:bg-accent/20 dark:text-brand-mint"}>
        <ScanBarcode className="size-6" aria-hidden="true" />
      </button>
      {open && <BarcodeCamera title={title} keep={keep} onCode={onCode} onClose={() => setOpen(false)} />}
    </>
  );
}
