import { initials } from "@/lib/riders";

const TONES = ["bg-brand-ink", "bg-accent", "bg-[#4A5554]", "bg-[#6B7573]"];

export default function RiderAvatars({ names }: { names: string[] }) {
  if (!names.length) return null;
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const chip = "flex size-8 items-center justify-center rounded-full border-2 border-surface text-[11px] max-md:text-xs font-bold text-white dark:border-zinc-900";
  return (
    <div className="flex shrink-0 -space-x-2 rtl:space-x-reverse" role="img" aria-label={`Online: ${names.join(", ")}`}>
      {shown.map((name, i) => (
        <span key={`${name}-${i}`} className={`${chip} ${TONES[i]}`}>
          {initials(name)}
        </span>
      ))}
      {more > 0 && <span className={`${chip} ${TONES[3]}`}>+{more}</span>}
    </div>
  );
}
