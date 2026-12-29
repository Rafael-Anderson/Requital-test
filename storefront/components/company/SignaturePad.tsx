"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import type { Strokes } from "@/lib/company-sales";
import { useT } from "@/lib/i18n";
import { QUIET_BUTTON_CLASS } from "./Parts";

const MAX_STROKES = 200;
const MAX_POINTS = 4000;

// A place to sign with a finger or a pen. It keeps the strokes, not a picture: x and y
// from 0 to 1000 across a box of 5 by 2, the shape the paper copy draws them in.
export default function SignaturePad({ value, onChange }: { value: Strokes; onChange: (strokes: Strokes) => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  // The strokes before the one being drawn: several moves can arrive between two renders.
  const before = useRef<Strokes>([]);
  const drawing = useRef<[number, number][] | null>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const g = el.getContext("2d");
      if (!g) return;
      const { width, height } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      el.width = width * dpr;
      el.height = height * dpr;
      g.scale(dpr, dpr);
      g.lineWidth = 2.5;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = getComputedStyle(el).color;
      for (const line of value) {
        g.beginPath();
        line.forEach(([x, y], i) => (i ? g.lineTo((x / 1000) * width, (y / 1000) * height) : g.moveTo((x / 1000) * width, (y / 1000) * height)));
        if (line.length === 1) g.lineTo((line[0][0] / 1000) * width, (line[0][1] / 1000) * height);
        g.stroke();
      }
    };
    draw();
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    seen?.observe(el);
    return () => seen?.disconnect();
  }, [value]);

  const at = (e: PointerEvent): [number, number] => {
    const box = canvas.current!.getBoundingClientRect();
    const in1000 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000);
    return [in1000((e.clientX - box.left) / box.width), in1000((e.clientY - box.top) / box.height)];
  };

  function start(e: PointerEvent) {
    if (e.button !== 0 || value.length >= MAX_STROKES) return;
    e.preventDefault();
    canvas.current!.setPointerCapture?.(e.pointerId);
    before.current = value;
    drawing.current = [at(e)];
    onChange([...value, drawing.current]);
  }

  function move(e: PointerEvent) {
    if (!drawing.current || [...before.current, drawing.current].reduce((n, l) => n + l.length, 0) >= MAX_POINTS) return;
    const next = at(e);
    const last = drawing.current[drawing.current.length - 1];
    if (Math.hypot(next[0] - last[0], next[1] - last[1]) < 4) return;
    drawing.current = [...drawing.current, next];
    onChange([...before.current, drawing.current]);
  }

  const end = () => {
    drawing.current = null;
  };

  return (
    <div>
      <div className="relative">
        <canvas
          ref={canvas}
          data-testid="signature-pad"
          role="img"
          aria-label={t("Sign here with your finger or mouse")}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          className="block w-full aspect-[5/2] rounded-lg border border-stroke bg-background text-foreground touch-none cursor-crosshair"
        />
        <span aria-hidden className="pointer-events-none absolute inset-x-6 bottom-[22%] border-b border-dashed border-stroke" />
        {value.length === 0 && (
          <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-[calc(22%+0.5rem)] text-center text-sm text-zinc-500">
            {t("Sign here")}
          </span>
        )}
      </div>
      {value.length > 0 && (
        <button type="button" onClick={() => onChange([])} className={`mt-2 ${QUIET_BUTTON_CLASS}`}>
          {t("Clear and sign again")}
        </button>
      )}
    </div>
  );
}
