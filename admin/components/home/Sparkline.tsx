// How the day's sales built up, hour by hour: a line that only rises, on the ink card.
export function sparkPath(values: number[], width: number, height: number): string {
  const sums = [0];
  for (const v of values) sums.push(sums[sums.length - 1] + v);
  const top = sums[sums.length - 1] || 1;
  const x = (i: number) => (i / (sums.length - 1)) * width;
  const y = (v: number) => height - (v / top) * height;
  // Flat at each end of a step, so a quiet hour reads as level and nothing dips below it.
  return sums
    .map((v, i) => {
      if (i === 0) return `M0 ${y(v).toFixed(1)}`;
      const mid = ((x(i - 1) + x(i)) / 2).toFixed(1);
      return `C${mid} ${y(sums[i - 1]).toFixed(1)} ${mid} ${y(v).toFixed(1)} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    })
    .join("");
}

const W = 320;
const H = 54;

export default function Sparkline({ values }: { values: number[] }) {
  if (!values.some((v) => v > 0)) return <span className="mt-4 block h-[2px] rounded-full bg-white/15" aria-hidden="true" />;
  const line = sparkPath(values, W, H);
  return (
    <span className="relative mt-3 block pe-1.5 pt-1.5" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[54px] w-full overflow-visible">
        <path d={`${line}V${H}H0Z`} fill="#00D2B4" opacity="0.14" />
        <path d={line} fill="none" stroke="#00D2B4" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute end-0 top-0 size-3 rounded-full bg-brand-mint" />
    </span>
  );
}
