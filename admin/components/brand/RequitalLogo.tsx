import {
  BRAND_ICON,
  BRAND_VIEWBOX,
  BRAND_WORDMARK,
  BRAND_WORDMARK_R_MARK_TRANSFORM,
  type BrandShape,
} from "@/lib/brand-logo-paths";

// Requital's own logo (never a merchant's), drawn inline from the designer's
// paths so it costs no request and follows the admin's light/dark mode.
// Colours come from --brand-logo-ink / --brand-logo-accent (globals.css):
// near-black #0A1618 and teal #008080 on light surfaces, off-white #E6F7F5
// and mint #00D2B4 on dark ones. `tone` pins one pair regardless of mode
// (the platform admin is always dark).
//
// Two variants only (2026-12-06): "wordmark-r", the word REQUITAL whose first
// letter IS the R mark with its two dots, used wherever the name is shown; and
// "icon", the R mark alone, for square spots (the top bar on phones). The old
// stacked and horizontal lockups showed the R twice and are not used anywhere.
export type RequitalLogoVariant = "wordmark-r" | "icon";

// The designer's wordmark without its own R (the mark takes its place).
const EQUITAL = BRAND_WORDMARK.slice(1);

interface Props {
  variant?: RequitalLogoVariant;
  tone?: "auto" | "light" | "dark";
  className?: string;
  // Accessible name. Pass "" when a visible "Requital" label sits next to it.
  title?: string;
}

const TONE_STYLE = {
  auto: undefined,
  light: { "--brand-logo-ink": "#0A1618", "--brand-logo-accent": "#008080" },
  dark: { "--brand-logo-ink": "#E6F7F5", "--brand-logo-accent": "#00D2B4" },
} as const;

function Shapes({ list }: { list: BrandShape[] }) {
  return (
    <>
      {list.map((s, i) => {
        const fill = s.accent ? "var(--brand-logo-accent)" : "var(--brand-logo-ink)";
        if (s.tag === "path") return <path key={i} d={s.attrs.d} fill={fill} />;
        if (s.tag === "circle")
          return <circle key={i} cx={s.attrs.cx} cy={s.attrs.cy} r={s.attrs.r} fill={fill} />;
        return <ellipse key={i} cx={s.attrs.cx} cy={s.attrs.cy} rx={s.attrs.rx} ry={s.attrs.ry} fill={fill} />;
      })}
    </>
  );
}

export default function RequitalLogo({ variant = "wordmark-r", tone = "auto", className, title = "Requital" }: Props) {
  const label = title ? { role: "img", "aria-label": title } : { "aria-hidden": true as const };
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={BRAND_VIEWBOX[variant]}
      className={className}
      style={TONE_STYLE[tone] as React.CSSProperties | undefined}
      data-requital-logo={variant}
      focusable="false"
      {...label}
    >
      {title ? <title>{title}</title> : null}
      {variant === "icon" ? (
        <Shapes list={BRAND_ICON} />
      ) : (
        <>
          <g transform={BRAND_WORDMARK_R_MARK_TRANSFORM}>
            <Shapes list={BRAND_ICON} />
          </g>
          <Shapes list={EQUITAL} />
        </>
      )}
    </svg>
  );
}
