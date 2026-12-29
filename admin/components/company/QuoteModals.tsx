"use client";

import { useState } from "react";
import { askLimits } from "@/lib/company-limits";
import { sales, type CompanyAddress, type Quote } from "@/lib/company-sales";
import Money from "@/components/Money";
import Checkbox from "@/components/ui/Checkbox";
import Input from "@/components/ui/Input";
import { FormModal } from "@/components/buying/OrderModals";
import DeliveryFields, { whereOf } from "@/components/company/DeliveryFields";
import { smallText } from "@/components/company/parts";

type Props = { quote: Quote; onClose: () => void; onDone: (q: Quote) => void };

// They said yes on the phone or in the shop: staff write down who said it.
export function AcceptModal({ quote, onClose, onDone }: Props) {
  const extras = quote.content.lines.filter((l) => l.kind === "item" && l.optional);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState(quote.person?.name ?? (quote.company.kind === "person" ? quote.company.name : ""));
  const [note, setNote] = useState("");
  return (
    <FormModal
      title="They said yes"
      save="Accept and make the order"
      done="Order made"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (!name.trim()) return "Enter who said yes.";
        const q = await askLimits((allow) => sales.acceptFor(quote.id, { extras: chosen, name: name.trim(), note: note.trim() || null, ...allow }));
        if (!q) return "Nothing was made.";
        onDone(q);
      }}
    >
      <p className={smallText}>For a yes you got by phone, by message or in the shop. Your name is saved with it, not a signature.</p>
      {extras.length > 0 && (
        <fieldset className="space-y-2.5">
          <legend className="mb-2 text-[13px] font-medium text-text-secondary dark:text-zinc-400">Extras they want</legend>
          {extras.map((l) => (
            <Checkbox key={l.id} label={`${l.quantity} × ${l.name}`} checked={chosen.includes(l.id)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, l.id] : c.filter((x) => x !== l.id)))} />
          ))}
        </fieldset>
      )}
      <Input label="Who said yes" value={name} maxLength={190} onChange={(e) => setName(e.target.value)} />
      <Input label="Note (optional)" value={note} maxLength={500} placeholder="For example: by phone at 10:30" onChange={(e) => setNote(e.target.value)} />
    </FormModal>
  );
}

export function DeliveryModal({ quote, addresses, onClose, onDone }: Props & { addresses?: CompanyAddress[] }) {
  const [where, setWhere] = useState(() => whereOf(quote.content));
  const pickup = quote.content.orderType === "pickup";
  return (
    <FormModal
      title={pickup ? "Pickup" : "Where and when"}
      save="Save"
      done="Saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (Boolean(where.receiverName?.trim()) !== Boolean(where.receiverPhone?.trim())) return "Enter the name and the phone number of the receiver, or neither.";
        onDone(await sales.delivery(quote.id, where));
      }}
    >
      <p className={smallText}>The price the customer agreed to stays the same.</p>
      <DeliveryFields value={where} onChange={(c) => setWhere((w) => ({ ...w, ...c }))} addresses={addresses} pickup={pickup} />
    </FormModal>
  );
}

export function TemplateModal({ quote, onClose }: Omit<Props, "onDone">) {
  const [name, setName] = useState(quote.title ?? "");
  return (
    <FormModal
      title="Save as a template"
      save="Save template"
      done="Template saved"
      onClose={onClose}
      onDone={() => {}}
      submit={async () => {
        if (!name.trim()) return "Give the template a name.";
        await sales.saveTemplate(quote.id, name.trim());
      }}
    >
      <p className={smallText}>The text, items, prices and photos are kept. The customer, the address and the dates are not.</p>
      <Input label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
    </FormModal>
  );
}

// What the customer reads, in the order they read it.
export function QuoteDocument({ quote }: { quote: Quote }) {
  const { content: c, bill } = quote;
  const currency = bill?.currency ?? "";
  return (
    <div>
      {c.intro && <p className="mb-4 max-w-prose whitespace-pre-line break-words text-[15px] text-text-secondary dark:text-zinc-300">{c.intro}</p>}
      <ul>
        {c.lines.map((l) => {
          if (l.kind === "section")
            return (
              <li key={l.id} className="pb-1 pt-5 text-[15px] font-bold text-text-primary first:pt-0 dark:text-zinc-50">
                {l.text}
              </li>
            );
          if (l.kind === "note")
            return (
              <li key={l.id} className={`whitespace-pre-line py-1.5 ${smallText}`}>
                {l.text}
              </li>
            );
          const taken = quote.extras?.includes(l.id);
          return (
            <li key={l.id} className="flex items-start justify-between gap-4 border-t border-border-light py-2.5 text-sm first:border-0 dark:border-white/10">
              <span className="min-w-0">
                <span className="block break-words font-semibold text-text-primary dark:text-zinc-100">
                  {l.quantity} × {l.name}
                </span>
                <span className={smallText}>
                  {[l.variantLabel, l.discountPercent > 0 ? `${l.discountPercent}% off` : null, l.optional ? (quote.extras ? (taken ? "Extra, they want it" : "Extra, not chosen") : "Extra, they choose") : null].filter(Boolean).join(", ")}
                </span>
              </span>
              {currency && (
                <span className={`shrink-0 tabular-nums ${l.optional && !taken ? "text-text-muted dark:text-zinc-400" : "font-semibold"}`}>
                  <Money amount={l.price} currency={currency} /> each
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {c.lines.length === 0 && <p className={smallText}>There is nothing on this quote yet.</p>}
      {c.terms && (
        <details className="mt-3 border-t border-border-light pt-3 text-sm dark:border-white/10">
          <summary className="cursor-pointer font-semibold text-text-primary max-md:min-h-11 max-md:py-2.5 dark:text-zinc-100">Terms they accept</summary>
          <p className="mt-2 max-w-prose whitespace-pre-line break-words text-text-secondary dark:text-zinc-300">{c.terms}</p>
        </details>
      )}
    </div>
  );
}
