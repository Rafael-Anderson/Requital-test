import type { CSSProperties } from "react";

// What a hero without a photo shows: large petals in the shop's own colours, so a new shop looks
// finished before the first photo is uploaded. Plain SVG, no request, nothing to load.
const PETAL = "M0 0C-46 -58 -46 -148 0 -210C46 -148 46 -58 0 0Z";

function Flower({ x, y, size, petals, turn, opacity }: { x: number; y: number; size: number; petals: number; turn: number; opacity: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size}) rotate(${turn})`} opacity={opacity}>
      {Array.from({ length: petals }, (_, i) => (
        <path key={i} d={PETAL} transform={`rotate(${(360 / petals) * i})`} fill="var(--hero-art)" fillOpacity={0.55} />
      ))}
      <circle r="26" fill="var(--background)" fillOpacity={0.85} />
    </g>
  );
}

export default function HeroArtwork({ kind }: { kind: "petals" | "glow" }) {
  const style = {
    "--hero-art": "color-mix(in srgb, var(--color-accent) 42%, var(--background))",
    background:
      "radial-gradient(90% 120% at 100% 0%, color-mix(in srgb, var(--color-accent) 26%, var(--background)) 0%, transparent 62%), radial-gradient(80% 110% at 0% 100%, color-mix(in srgb, var(--color-accent) 14%, var(--background)) 0%, transparent 60%), color-mix(in srgb, var(--color-accent) 6%, var(--background))",
  } as CSSProperties;
  return (
    <div aria-hidden="true" data-hero-artwork={kind} className="absolute inset-0 overflow-hidden" style={style}>
      {kind === "petals" && (
        <svg viewBox="0 0 1200 600" preserveAspectRatio="xMaxYMid slice" className="h-full w-full max-md:opacity-60">
          <Flower x={1040} y={170} size={1.15} petals={8} turn={12} opacity={0.6} />
          <Flower x={1130} y={520} size={0.95} petals={7} turn={40} opacity={0.45} />
          <Flower x={800} y={590} size={0.6} petals={6} turn={5} opacity={0.3} />
          <Flower x={60} y={40} size={0.55} petals={7} turn={22} opacity={0.28} />
        </svg>
      )}
    </div>
  );
}
