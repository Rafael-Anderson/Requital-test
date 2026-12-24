import type { ThemeTemplateMeta } from "@/lib/types";

/** A template drawn as a tiny shop in its own colours: header, big photo, products. */
export function TemplateDrawing({ template, className = "" }: { template: ThemeTemplateMeta; className?: string }) {
  const { bg, text, button } = template.previewColors;
  const soft = { background: `color-mix(in srgb, ${button} 22%, ${bg})` };
  const [round, serif] = [{ atelier: "0px", market: "4px", bloom: "10px", heritage: "2px" }[template.key] ?? "4px", template.key === "atelier" || template.key === "heritage"];
  return (
    <span aria-hidden className={`flex flex-col gap-1.5 overflow-hidden rounded-lg border border-black/10 p-2 ${className}`} style={{ background: bg }}>
      <span className="flex items-center justify-between">
        <span className="h-1.5 w-6 rounded-sm" style={{ background: text }} />
        <span className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-1 w-2.5 rounded-full opacity-40" style={{ background: text }} />
          ))}
        </span>
      </span>
      <span className="flex min-h-0 flex-[1.6] flex-col items-center justify-center gap-1" style={{ ...soft, borderRadius: round }}>
        <span className={`text-[13px] leading-none ${serif ? "font-serif" : "font-bold"}`} style={{ color: text }}>
          {template.name}
        </span>
        <span className="h-1.5 w-6" style={{ background: button, borderRadius: round }} />
      </span>
      <span className="flex min-h-0 flex-1 gap-1">
        {Array.from({ length: template.key === "market" ? 4 : 3 }, (_, i) => (
          <span key={i} className="flex-1" style={{ ...soft, borderRadius: round }} />
        ))}
      </span>
    </span>
  );
}
