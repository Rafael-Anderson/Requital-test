import type { Strokes } from "@/lib/company-sales";

// What the customer drew: strokes of points between 0 and 1000.
export default function Signature({ strokes, label }: { strokes: Strokes; label: string }) {
  const points = strokes.flat();
  if (!points.length) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  // Drawn on a wide box, stored as 0 to 1000 each way: a box of 5 by 2.
  const box = `${x - 20} ${(y - 40) / 2.5} ${Math.max(...xs) - x + 40} ${(Math.max(...ys) - y + 80) / 2.5}`;
  return (
    <svg viewBox={box} role="img" aria-label={label} className="h-20 max-w-64 text-text-primary dark:text-zinc-100" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      {strokes.map((s, i) => (
        <path key={i} vectorEffect="non-scaling-stroke" d={`M${s.map(([a, b]) => `${a} ${b / 2.5}`).join("L")}`} />
      ))}
    </svg>
  );
}
