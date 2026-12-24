"use client";

// Draws one entry of lib/theme/schema.ts. This is the only place that knows how a setting looks, so
// every panel of the builder behaves the same.
import dynamic from "next/dynamic";
import { useId, useState } from "react";
import {
  Check, Clock, Heart, Leaf, ListTree, RotateCcw, Shield, Star, Truck, type LucideIcon,
} from "lucide-react";
import ColorPicker from "@/components/ui/ColorPicker";
import Combobox from "@/components/ui/Combobox";
import FontPicker from "@/components/ui/FontPicker";
import Toggle from "@/components/ui/Toggle";
import { CARD_PARTS, ICON_CHOICES, canReset, readField, type Ctx, type Field, type Option } from "@/lib/theme/schema";
import { schemeColorPresets } from "@/lib/scheme-color-presets";
import { useCollections } from "@/lib/theme/shop-data";
import type { ColorScheme } from "@/lib/types";
import RichTextBlockEditor from "../RichTextBlockEditor";
import HeaderLayoutField from "./HeaderLayoutField";
import ImageField from "./ImageField";
import LinkField from "./LinkField";
import SchemesField, { SchemeSample } from "./SchemesField";
import { BrandsField, CollectionsField, FloatingButtonsField, LinksField, MessagesField, SlidesField, SocialsField, TabsField } from "./lists";
import { HELP, LABEL, TEXT_INPUT } from "./styles";

const MenuBuilder = dynamic(() => import("@/components/MenuBuilder"), { ssr: false });

const ICONS: Record<string, LucideIcon> = { check: Check, truck: Truck, shield: Shield, star: Star, heart: Heart, clock: Clock, leaf: Leaf };

export interface FieldProps {
  field: Field;
  ctx: Ctx;
  /** `undefined` takes the saved value away. */
  onChange: (value: unknown) => void;
  onHeaderLayout: (key: string) => void;
  onMenuChanged: () => void;
}

const same = (a: Option["value"], b: unknown) => (a === null ? b === undefined || b === null || b === "" : a === b || String(a) === String(b));

function Choice({ field, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
  const options = field.options ?? [];
  const now = value ?? field.def;
  const icons = options === ICON_CHOICES;
  // Few short words fit in one row; more words get two columns, so nothing is cut off.
  const letters = Math.max(...options.map((o) => o.label.length));
  const numbers = options.every((o) => typeof o.value === "number" || o.value === null) && options.length > 4;
  const cols = icons || numbers ? "grid-cols-[repeat(auto-fit,minmax(2.5rem,1fr))]" : options.length === 2 ? "grid-cols-2" : options.length === 3 && letters <= 12 ? "grid-cols-3" : options.length === 4 && letters <= 7 ? "grid-cols-4" : "grid-cols-2";
  return (
    <div role="radiogroup" aria-label={field.label} className={`grid gap-0.5 rounded-[10px] bg-border-light p-0.5 max-md:rounded-[14px] max-md:p-1 dark:bg-white/10 ${cols}`}>
      {options.map((o) => {
        const on = same(o.value, now);
        const Icon = icons ? ICONS[String(o.value)] : null;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={Icon ? o.label : undefined}
            title={Icon ? o.label : undefined}
            onClick={() => onChange(o.value === null ? undefined : o.value)}
            className={`flex min-h-8 cursor-pointer items-center justify-center rounded-lg px-1.5 text-[13px] font-medium leading-tight transition-colors max-md:min-h-11 max-md:text-[15px] ${
              on ? "bg-surface text-text-primary shadow-sm dark:bg-zinc-700 dark:text-white" : "text-text-muted hover:text-text-primary dark:text-zinc-300"
            }`}
          >
            {Icon ? <Icon className="size-4" /> : o.label}
          </button>
        );
      })}
    </div>
  );
}

function SliderControl({ field, value, onChange, id }: { field: Field; value: unknown; onChange: (v: unknown) => void; id: string }) {
  const { min = 0, max = 100, step = 1, suffix } = field;
  const saved = typeof value === "number" ? value : undefined;
  const shown = saved ?? (typeof field.def === "number" ? field.def : undefined);
  const [typing, setTyping] = useState<string | null>(null);
  const commit = () => {
    if (typing !== null && typing.trim() !== "" && Number.isFinite(Number(typing))) onChange(Math.min(max, Math.max(min, Number(typing))));
    setTyping(null);
  };
  return (
    <div className="flex items-center gap-3">
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown ?? min}
        aria-valuetext={shown === undefined ? "Automatic" : `${shown}${suffix ?? ""}`}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-8 min-w-0 flex-1 cursor-pointer accent-accent max-md:h-11 ${shown === undefined ? "opacity-50" : ""}`}
      />
      <span className="flex h-8 w-[74px] shrink-0 items-center rounded-lg border border-border px-2 focus-within:border-accent max-md:h-11 max-md:w-[88px] dark:border-white/15">
        <input
          inputMode="decimal"
          aria-label={`${field.label}, exact number`}
          value={typing ?? (shown === undefined ? "" : String(shown))}
          placeholder="Auto"
          onChange={(e) => setTyping(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          className="w-full min-w-0 bg-transparent text-[13px] tabular-nums outline-none placeholder:text-text-faint max-md:text-base"
        />
        {suffix && <span className="shrink-0 text-xs text-text-faint">{suffix}</span>}
      </span>
    </div>
  );
}

const SPOTS = ["top-left", "top-center", "top-right", "center-left", "center-center", "center-right", "bottom-left", "bottom-center", "bottom-right"];
const SPOT_NAMES = ["Top left", "Top", "Top right", "Left", "Middle", "Right", "Bottom left", "Bottom", "Bottom right"];

function Spot({ field, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
  const now = value ?? field.def;
  return (
    <div role="radiogroup" aria-label={field.label} dir="ltr" className="grid aspect-[16/9] w-full max-w-56 grid-cols-3 max-md:aspect-auto max-md:h-36 max-md:max-w-64 overflow-hidden rounded-xl border border-border bg-page dark:border-white/15 dark:bg-white/5">
      {SPOTS.map((spot, i) => (
        <button key={spot} type="button" role="radio" aria-checked={now === spot} aria-label={SPOT_NAMES[i]} title={SPOT_NAMES[i]} onClick={() => onChange(spot)} className="group flex cursor-pointer items-center justify-center hover:bg-accent-tint dark:hover:bg-accent/20">
          <span className={`rounded-full transition-all ${now === spot ? "h-2.5 w-7 bg-accent" : "size-1.5 bg-text-faint group-hover:bg-accent"}`} />
        </button>
      ))}
    </div>
  );
}

interface BackgroundValue {
  type?: "solid" | "gradient" | "image";
  color?: string;
  gradientFrom?: string;
  gradientTo?: string;
  imageUrl?: string;
}

function Background({ field, value, onChange, presets }: { field: Field; value: BackgroundValue | undefined; onChange: (v: unknown) => void; presets: { label: string; value: string }[] }) {
  const v = value ?? {};
  // A colour that was saved without its type never showed on the shop, so it counts as nothing here.
  const type = v.type ?? null;
  const pick = (hex: string, key: keyof BackgroundValue) => onChange({ ...v, type, [key]: hex });
  return (
    <div className="space-y-2.5">
      <Choice
        field={{ ...field, options: [{ value: null, label: "None" }, { value: "solid", label: "Colour" }, { value: "gradient", label: "Blend" }, { value: "image", label: "Photo" }] }}
        value={type}
        onChange={(t) =>
          onChange(
            t === undefined
              ? undefined
              : {
                  ...v,
                  type: t,
                  ...(t === "solid" && !v.color ? { color: presets[0]?.value ?? "#ffffff" } : {}),
                  ...(t === "gradient" && !v.gradientFrom ? { gradientFrom: v.color ?? presets[0]?.value ?? "#ffffff" } : {}),
                  ...(t === "gradient" && !v.gradientTo ? { gradientTo: "#e6f2f2" } : {}),
                },
          )
        }
      />
      {type === "solid" && (
        <div className="flex items-center justify-between">
          <span className={LABEL}>Colour</span>
          <ColorPicker value={v.color} onChange={(hex) => pick(hex, "color")} presets={presets} ariaLabel={`${field.label}: colour`} />
        </div>
      )}
      {type === "gradient" && (
        <>
          <div className="flex items-center justify-between">
            <span className={LABEL}>From</span>
            <ColorPicker value={v.gradientFrom} onChange={(hex) => pick(hex, "gradientFrom")} presets={presets} ariaLabel={`${field.label}: from`} />
          </div>
          <div className="flex items-center justify-between">
            <span className={LABEL}>To</span>
            <ColorPicker value={v.gradientTo} onChange={(hex) => pick(hex, "gradientTo")} presets={presets} ariaLabel={`${field.label}: to`} />
          </div>
        </>
      )}
      {type === "image" && <ImageField label="background photo" value={v.imageUrl} onChange={(imageUrl) => onChange({ ...v, type, imageUrl })} />}
    </div>
  );
}

function SchemeChoice({ field, value, onChange, schemes, automatic }: { field: Field; value: unknown; onChange: (v: unknown) => void; schemes: ColorScheme[]; automatic: boolean }) {
  return (
    <div role="radiogroup" aria-label={field.label} className="grid grid-cols-4 gap-1.5 max-md:grid-cols-3">
      {automatic && (
        <button type="button" role="radio" aria-checked={!value} onClick={() => onChange(undefined)} className={`h-11 cursor-pointer rounded-lg border text-xs font-medium max-md:h-12 max-md:text-sm ${!value ? "border-accent ring-1 ring-accent" : "border-border dark:border-white/15"}`}>
          Shop
        </button>
      )}
      {schemes.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={value === s.id} aria-label={s.name} title={s.name} onClick={() => onChange(s.id)} className={`cursor-pointer rounded-lg ${value === s.id ? "ring-2 ring-accent ring-offset-1 dark:ring-offset-zinc-900" : ""}`}>
          <SchemeSample scheme={s} small />
        </button>
      ))}
    </div>
  );
}

function CollectionChoice({ value, onChange, placeholder, label }: { value: unknown; onChange: (v: unknown) => void; placeholder?: string; label: string }) {
  const rows = useCollections();
  return (
    <Combobox
      value={value == null ? "" : String(value)}
      onChange={(id) => onChange(id ? Number(id) : undefined)}
      options={[{ value: "", label: placeholder ?? "All products" }, ...rows.map((c) => ({ value: String(c.id), label: c.name }))]}
      placeholder={placeholder}
      searchPlaceholder="Search collections"
      ariaLabel={label}
    />
  );
}

function Css({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const left = 1500 - value.length;
  return (
    <div>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} maxLength={1500} rows={14} spellCheck={false} dir="ltr" aria-label={label} placeholder={".my-class { color: #008080; }"} className={`${TEXT_INPUT} h-auto py-2 font-mono text-xs leading-relaxed max-md:h-auto`} />
      <p className={`mt-1 ${HELP}`}>{left} characters left</p>
    </div>
  );
}

export default function FieldControl({ field, ctx, onChange, onHeaderLayout, onMenuChanged }: FieldProps) {
  const id = useId();
  const value = readField(field, ctx);
  const presets = schemeColorPresets(ctx.config.globalSettings.colorSchemes);
  const [menuOpen, setMenuOpen] = useState(false);
  const scope = ctx.scope;
  const key = `${"id" in scope ? scope.id : scope.kind}:${field.path}`;
  const text = typeof value === "string" ? value : "";

  if (field.type === "note") return <p className="rounded-xl bg-page px-3 py-2.5 text-[13px] leading-snug text-text-muted max-md:text-sm dark:bg-white/5">{field.label}</p>;

  if (field.type === "toggle") {
    return (
      <div className="flex items-start justify-between gap-3 max-md:min-h-11 max-md:items-center">
        <div className="min-w-0">
          <span className={LABEL}>{field.label}</span>
          {field.help && <p className={HELP}>{field.help}</p>}
        </div>
        <Toggle checked={(value ?? field.def) === true} onChange={onChange} label={field.label} />
      </div>
    );
  }

  const colour = field.type === "color";
  const resettable =
    ["slider", "color"].includes(field.type) && value !== undefined && value !== null && value !== "" && canReset(field, ctx) && !(field.def !== undefined && value === field.def);
  const reset = resettable && (
    <button
      type="button"
      onClick={() => onChange(undefined)}
      aria-label={`Back to automatic: ${field.label}`}
      className="-my-1 flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-text-muted hover:bg-black/5 hover:text-text-primary max-md:min-h-11 max-md:px-2 max-md:text-sm dark:hover:bg-white/10"
    >
      <RotateCcw className="size-3" aria-hidden />
      Reset
    </button>
  );

  if (colour) {
    return (
      <div className="flex min-h-8 items-center justify-between gap-3 max-md:min-h-11">
        <div className="min-w-0">
          <span className={LABEL}>{field.label}</span>
          {field.help && <p className={HELP}>{field.help}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {reset}
          {!value && <span className="text-xs text-text-muted max-md:text-sm">Automatic</span>}
          <ColorPicker value={text || undefined} onChange={onChange} presets={presets} ariaLabel={`${field.label}: ${text || "automatic"}`} />
        </div>
      </div>
    );
  }

  const control = () => {
    switch (field.type) {
      case "choice":
        return <Choice field={field} value={value} onChange={onChange} />;
      case "select":
        return (
          <select
            id={id}
            value={field.options?.findIndex((o) => same(o.value, value ?? field.def)) ?? -1}
            onChange={(e) => {
              const o = field.options?.[Number(e.target.value)];
              if (o) onChange(o.value === null ? undefined : o.value);
            }}
            className={`${TEXT_INPUT} cursor-pointer`}
          >
            {!field.options?.some((o) => same(o.value, value ?? field.def)) && <option value={-1}>Your own</option>}
            {field.options?.map((o, i) => (
              <option key={String(o.value)} value={i}>
                {o.label}
              </option>
            ))}
          </select>
        );
      case "slider":
        return <SliderControl id={id} field={field} value={value} onChange={onChange} />;
      case "font":
        return <FontPicker value={text} onChange={onChange} />;
      case "text":
        return <input id={id} value={text} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} className={TEXT_INPUT} />;
      case "html":
        return <textarea id={id} value={text} onChange={(e) => onChange(e.target.value)} rows={3} className={`${TEXT_INPUT} h-auto py-2 max-md:h-auto`} />;
      case "rich":
        return <RichTextBlockEditor blockId={key} mode="inline" label={field.label} value={text} onChange={onChange} colorPresets={presets} hideLabel placeholder={field.placeholder} />;
      case "richBlock":
        return <RichTextBlockEditor blockId={key} mode="full" label={field.label} value={text} onChange={onChange} colorPresets={presets} hideLabel placeholder={field.placeholder} />;
      case "image":
        return <ImageField label={field.label} value={text || undefined} onChange={onChange} />;
      case "scheme":
        return <SchemeChoice field={field} value={value} onChange={onChange} schemes={ctx.config.globalSettings.colorSchemes} automatic={canReset(field, ctx)} />;
      case "background":
        return <Background field={field} value={value as BackgroundValue} onChange={onChange} presets={presets} />;
      case "spot":
        return <Spot field={field} value={value} onChange={onChange} />;
      case "collection":
        return <CollectionChoice label={field.label} value={value} onChange={onChange} placeholder={field.placeholder} />;
      case "collections":
        return <CollectionsField value={value} onChange={onChange} />;
      case "brands":
        return <BrandsField value={value} onChange={onChange} />;
      case "tabs":
        return <TabsField value={value} onChange={onChange} />;
      case "link":
        return <LinkField label={field.label} value={text || undefined} onChange={onChange} placeholder={field.placeholder} />;
      case "links":
        return <LinksField value={value} onChange={onChange} />;
      case "socials":
        return <SocialsField value={value} onChange={onChange} />;
      case "messages":
        return <MessagesField value={value} onChange={onChange} />;
      case "slides":
        return <SlidesField value={value} onChange={onChange} />;
      case "floatingButtons":
        return <FloatingButtonsField value={value} onChange={onChange} />;
      case "headerLayout":
        return <HeaderLayoutField config={ctx.config} onPick={onHeaderLayout} />;
      case "schemes":
        return <SchemesField value={value as ColorScheme[]} onChange={onChange} />;
      case "css":
        return <Css label={field.label} value={text} onChange={onChange} />;
      case "cardParts": {
        const on = value as string[];
        return (
          <div className="space-y-2 rounded-xl border border-border p-3 dark:border-white/10">
            {CARD_PARTS.map((p) => (
              <div key={p.type} className="flex items-center justify-between max-md:min-h-11">
                <span className={LABEL}>{p.label}</span>
                <Toggle label={`Show the ${p.label.toLowerCase()}`} checked={on.includes(p.type)} onChange={(v) => onChange(v ? [...on, p.type] : on.filter((x) => x !== p.type))} />
              </div>
            ))}
          </div>
        );
      }
      case "menuLinks":
        return (
          <>
            <button type="button" onClick={() => setMenuOpen(true)} className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-border text-sm font-semibold hover:bg-page max-md:h-12 max-md:text-base dark:border-white/15 dark:hover:bg-white/10">
              <ListTree className="size-4" aria-hidden />
              Change the menu links
            </button>
            <p className={`mt-1.5 ${HELP}`}>The menu belongs to your shop, not to one theme. A change is live as soon as you save it.</p>
            {menuOpen && (
              <MenuBuilder
                variant="modal"
                onClose={() => {
                  setMenuOpen(false);
                  onMenuChanged();
                }}
              />
            )}
          </>
        );
    }
  };

  return (
    <div>
      {field.type !== "menuLinks" && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          {["select", "slider", "text", "html"].includes(field.type) ? (
            <label htmlFor={id} className={LABEL}>
              {field.label}
            </label>
          ) : (
            <span className={LABEL}>{field.label}</span>
          )}
          {reset}
        </div>
      )}
      {control()}
      {field.help && <p className={`mt-1.5 ${HELP}`}>{field.help}</p>}
    </div>
  );
}
