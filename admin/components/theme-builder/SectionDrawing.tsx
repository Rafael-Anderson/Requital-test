import type { ReactNode } from "react";

// A small drawing of each section, so an owner picks by look and not by name. Drawn with the admin's
// own colours: photo areas are tinted, words are grey lines, buttons are teal.
const Line = ({ w, dark }: { w: string; dark?: boolean }) => <span className={`h-1.5 rounded-full ${dark ? "bg-text-secondary dark:bg-zinc-300" : "bg-[#CDD5D4] dark:bg-white/25"}`} style={{ width: w }} />;
const Photo = ({ className = "", children }: { className?: string; children?: ReactNode }) => <span className={`flex items-center justify-center bg-accent-tint dark:bg-accent/25 ${className}`}>{children}</span>;
const Pill = ({ w = "26px" }: { w?: string }) => <span className="h-2.5 rounded-full bg-accent" style={{ width: w }} />;
const Tile = () => (
  <span className="flex flex-1 flex-col gap-1">
    <Photo className="aspect-square w-full rounded" />
    <Line w="80%" />
    <Line w="45%" dark />
  </span>
);
const each = (n: number, fn: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => fn(i));

const DRAWINGS: Record<string, ReactNode> = {
  hero: (
    <Photo className="size-full flex-col gap-1.5 rounded">
      <Line w="52%" dark />
      <Line w="34%" />
      <Pill />
    </Photo>
  ),
  product_grid: <span className="flex w-full gap-1.5">{each(4, (i) => <Tile key={i} />)}</span>,
  product_tabs: (
    <span className="flex w-full flex-col items-center gap-2">
      <span className="flex gap-1.5"><Pill w="22px" /><span className="h-2.5 w-5 rounded-full border border-border bg-surface dark:border-white/20" /><span className="h-2.5 w-5 rounded-full border border-border bg-surface dark:border-white/20" /></span>
      <span className="flex w-full gap-1.5">{each(4, (i) => <Photo key={i} className="h-8 flex-1 rounded" />)}</span>
    </span>
  ),
  featured_collections: <span className="flex w-full justify-center gap-2">{each(4, (i) => <span key={i} className="flex flex-col items-center gap-1.5"><Photo className="size-8 rounded-full" /><Line w="20px" /></span>)}</span>,
  brands: <span className="flex w-full items-center justify-between px-1">{each(5, (i) => <span key={i} className={`h-3.5 rounded-sm bg-[#CDD5D4] dark:bg-white/25 ${i % 2 ? "w-4" : "w-6"}`} />)}</span>,
  image_text: (
    <span className="flex w-full items-center gap-3">
      <Photo className="h-14 flex-1 rounded" />
      <span className="flex flex-1 flex-col gap-1.5"><Line w="80%" dark /><Line w="100%" /><Line w="70%" /></span>
    </span>
  ),
  rich_text: <span className="flex w-full flex-col items-center gap-1.5"><Line w="70%" /><Line w="82%" /><Line w="55%" /></span>,
  announcement_bar: <span className="flex h-5 w-full items-center justify-center rounded bg-brand-ink dark:bg-black"><span className="h-1.5 w-1/2 rounded-full bg-white/70" /></span>,
  testimonials: (
    <span className="flex w-full gap-1.5">
      {each(3, (i) => (
        <span key={i} className="flex flex-1 flex-col gap-1.5 rounded border border-border bg-surface p-1.5 dark:border-white/15 dark:bg-white/5">
          <span className="flex gap-0.5">{each(5, (s) => <span key={s} className="size-1 rounded-full bg-accent" />)}</span>
          <Line w="100%" />
          <Line w="60%" />
        </span>
      ))}
    </span>
  ),
  trust_bar: <span className="flex w-full items-center justify-around">{each(3, (i) => <span key={i} className="flex items-center gap-1"><span className="size-3 rounded-full border-2 border-accent" /><Line w="24px" /></span>)}</span>,
  newsletter: (
    <span className="flex w-full flex-col items-center gap-2">
      <Line w="50%" dark />
      <span className="flex items-center gap-1"><span className="h-4 w-16 rounded border border-border bg-surface dark:border-white/20 dark:bg-white/5" /><span className="h-4 w-8 rounded bg-accent" /></span>
    </span>
  ),
  header: <span className="flex w-full items-center justify-between"><span className="h-2.5 w-7 rounded-sm bg-text-primary dark:bg-white" /><span className="flex gap-1.5">{each(3, (i) => <Line key={i} w="14px" />)}</span></span>,
  footer: <span className="flex w-full gap-3">{each(3, (i) => <span key={i} className="flex flex-1 flex-col gap-1"><Line w="70%" dark /><Line w="100%" /><Line w="80%" /></span>)}</span>,
};

/** `mini` is the same drawing at 40%, for a row in the list. */
export default function SectionDrawing({ type, className = "", mini }: { type: string; className?: string; mini?: boolean }) {
  if (mini) {
    return (
      <span aria-hidden className={`relative overflow-hidden rounded-md bg-page dark:bg-white/5 ${className}`}>
        <span className="absolute start-1/2 top-1/2 flex h-[86px] w-[130px] -translate-x-1/2 -translate-y-1/2 scale-[.4] items-center justify-center max-md:scale-[.46] rtl:translate-x-1/2">{DRAWINGS[type]}</span>
      </span>
    );
  }
  return (
    <span aria-hidden className={`flex items-center justify-center overflow-hidden rounded-lg bg-page p-2.5 dark:bg-white/5 ${className}`}>
      {DRAWINGS[type]}
    </span>
  );
}
