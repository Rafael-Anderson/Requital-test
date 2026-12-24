"use client";

// The settings that are a list: collections, brands, tabs, links, messages, photos, buttons.
import { useEffect, useRef } from "react";
import Combobox from "@/components/ui/Combobox";
import { useBrands, useCollections } from "@/lib/theme/shop-data";
import type { FloatingCustomButton } from "@/lib/types";
import ImageField from "./ImageField";
import LinkField from "./LinkField";
import RowList from "./RowList";
import { TEXT_INPUT } from "./styles";

interface Props {
  value: unknown;
  onChange: (value: unknown) => void;
}

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const uid = () => `x-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function PickedRows({ value, onChange, options, noun, empty }: Props & { options: { value: string; label: string }[]; noun: string; empty: string }) {
  const ids = list<string>(value).map(String);
  const left = options.filter((o) => !ids.includes(o.value));
  return (
    <RowList
      items={ids}
      onChange={onChange}
      keyOf={(id) => id}
      title={(id) => options.find((o) => o.value === id)?.label ?? `This ${noun} was deleted`}
      empty={empty}
      addLabel={
        left.length > 0 ? (
          <Combobox value="" onChange={(id) => id && onChange([...ids, id])} options={left} placeholder={`Add a ${noun}`} searchPlaceholder="Search" ariaLabel={`Add a ${noun}`} />
        ) : null
      }
    />
  );
}

export function CollectionsField(props: Props) {
  const options = useCollections().map((c) => ({ value: String(c.id), label: c.name }));
  return <PickedRows {...props} options={options} noun="collection" empty="All collections are shown." />;
}

export function BrandsField(props: Props) {
  const options = useBrands().map((b) => ({ value: String(b.id), label: b.name }));
  return <PickedRows {...props} options={options} noun="brand" empty="All brands are shown." />;
}

interface Tab {
  id: string;
  label: string;
  collectionId: number;
}

export function TabsField({ value, onChange }: Props) {
  const collections = useCollections();
  const options = collections.map((c) => ({ value: String(c.id), label: c.name }));
  const tabs = list<Tab>(value);
  const left = options.filter((o) => !tabs.some((t) => String(t.collectionId) === o.value));
  return (
    <RowList<Tab>
      items={tabs}
      onChange={onChange}
      keyOf={(t) => t.id}
      title={(t) => t.label || options.find((o) => o.value === String(t.collectionId))?.label || "Choose a collection"}
      empty="Add a collection to make the first tab."
      body={(t, set) => (
        <>
          <Combobox value={t.collectionId ? String(t.collectionId) : ""} onChange={(id) => set({ ...t, collectionId: Number(id) })} options={options} placeholder="Choose a collection" ariaLabel="Collection" />
          <input value={t.label} onChange={(e) => set({ ...t, label: e.target.value })} placeholder="Name of the tab" aria-label="Name of the tab" className={TEXT_INPUT} />
        </>
      )}
      addLabel={
        left.length > 0 ? (
          <Combobox
            value=""
            onChange={(id) => {
              const c = collections.find((x) => String(x.id) === id);
              if (c) onChange([...tabs, { id: uid(), label: c.name, collectionId: c.id }]);
            }}
            options={left}
            placeholder="Add a tab"
            ariaLabel="Add a tab"
          />
        ) : null
      }
    />
  );
}

export function LinksField({ value, onChange }: Props) {
  return (
    <RowList<{ label?: string; url?: string }>
      items={list(value)}
      onChange={onChange}
      keyOf={(_, i) => String(i)}
      title={(l) => l.label || "New link"}
      empty="No links yet."
      add={() => ({ label: "", url: "/" })}
      addLabel="Add a link"
      body={(l, set) => (
        <>
          <input value={l.label ?? ""} onChange={(e) => set({ ...l, label: e.target.value })} placeholder="Words" aria-label="Words of the link" className={TEXT_INPUT} />
          <LinkField label="Opens" value={l.url} onChange={(url) => set({ ...l, url: url ?? "" })} />
        </>
      )}
    />
  );
}

const NETWORKS = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["tiktok", "TikTok"],
  ["snapchat", "Snapchat"],
  ["youtube", "YouTube"],
  ["x", "X"],
  ["linkedin", "LinkedIn"],
];

export function SocialsField({ value, onChange }: Props) {
  return (
    <RowList<{ platform?: string; url?: string }>
      items={list(value)}
      onChange={onChange}
      keyOf={(_, i) => String(i)}
      title={(l) => NETWORKS.find(([k]) => k === l.platform)?.[1] ?? l.platform ?? "Link"}
      empty="No links yet."
      add={() => ({ platform: "instagram", url: "" })}
      addLabel="Add a page"
      body={(l, set) => (
        <>
          <select value={l.platform ?? "instagram"} onChange={(e) => set({ ...l, platform: e.target.value })} aria-label="Network" className={`${TEXT_INPUT} cursor-pointer`}>
            {l.platform && !NETWORKS.some(([k]) => k === l.platform) && <option value={l.platform}>{l.platform}</option>}
            {NETWORKS.map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
          <input type="url" inputMode="url" value={l.url ?? ""} onChange={(e) => set({ ...l, url: e.target.value })} placeholder="https://" aria-label="Address of your page" className={TEXT_INPUT} />
        </>
      )}
    />
  );
}

export function MessagesField({ value, onChange }: Props) {
  const items = list<string>(value);
  const box = useRef<HTMLDivElement>(null);
  const count = useRef(items.length);
  // A new message is ready to type in.
  useEffect(() => {
    if (items.length > count.current) box.current?.querySelectorAll<HTMLInputElement>("input").item(items.length - 1)?.focus();
    count.current = items.length;
  }, [items.length]);
  return (
    <div ref={box}>
      <RowList<string>
        items={items}
        onChange={onChange}
        keyOf={(_, i) => String(i)}
        title={(_, i) => `Message ${i + 1}`}
        empty="Write a message and it shows at the top of every page."
        add={() => ""}
        addLabel="Add a message"
        body={(m, set) => <input value={m} onChange={(e) => set(e.target.value)} placeholder="Write your news here" aria-label="Message" className={TEXT_INPUT} />}
      />
    </div>
  );
}

interface Slide {
  id?: number;
  url: string;
  alt?: string;
  linkUrl?: string | null;
  order?: number;
}

export function SlidesField({ value, onChange }: Props) {
  const slides = list<Slide>(value);
  const send = (next: Slide[]) => onChange(next.map((x, order) => ({ ...x, order })));
  return (
    <RowList<Slide>
      items={slides}
      onChange={send}
      keyOf={(x, i) => `${x.url}-${i}`}
      title={(_, i) => `Photo ${i + 1}`}
      body={(x, set) => (
        <>
          <ImageField label="photo" compact value={x.url} onChange={(url) => (url ? set({ ...x, url }) : send(slides.filter((y) => y !== x)))} />
          <input value={x.alt ?? ""} onChange={(e) => set({ ...x, alt: e.target.value })} placeholder="Describe the photo" aria-label="Describe the photo" className={TEXT_INPUT} />
          <LinkField label="Opens when tapped" placeholder="Opens nothing" value={x.linkUrl ?? undefined} onChange={(linkUrl) => set({ ...x, linkUrl: linkUrl ?? null })} />
        </>
      )}
      addLabel={<ImageField label={slides.length ? "another photo" : "photo"} compact value={undefined} onChange={(url) => url && send([...slides, { url, order: slides.length }])} />}
    />
  );
}

export function FloatingButtonsField({ value, onChange }: Props) {
  return (
    <RowList<FloatingCustomButton>
      items={list(value)}
      onChange={onChange}
      keyOf={(x) => x.id}
      title={(x) => x.label || "New button"}
      add={() => ({ id: uid(), label: "", url: "/", position: "bottom_right" })}
      addLabel="Add a button"
      body={(x, set) => (
        <>
          <input value={x.label} onChange={(e) => set({ ...x, label: e.target.value })} placeholder="Name, for example: Our map" aria-label="Name of the button" className={TEXT_INPUT} />
          <LinkField label="Opens" value={x.url} onChange={(url) => set({ ...x, url: url ?? "" })} />
          <ImageField label="icon" compact value={x.iconUrl} onChange={(iconUrl) => set({ ...x, iconUrl })} />
          <select value={x.position ?? "bottom_right"} onChange={(e) => set({ ...x, position: e.target.value as FloatingCustomButton["position"] })} aria-label="Side" className={`${TEXT_INPUT} cursor-pointer`}>
            <option value="bottom_right">At the end side</option>
            <option value="bottom_left">At the start side</option>
          </select>
        </>
      )}
    />
  );
}
