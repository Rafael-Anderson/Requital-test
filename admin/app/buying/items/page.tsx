"use client";

import { useState } from "react";
import { countText, type BuyingItem, unitText } from "@/lib/buying";
import { useBuyingItems } from "@/lib/useBuying";
import { CardList, CardListItem } from "@/components/ui/CardList";
import Input from "@/components/ui/Input";
import LoadFailed from "@/components/ui/LoadFailed";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/Table";
import Button from "@/components/ui/Button";
import Frame, { Hint } from "@/components/buying/Frame";
import ItemModal from "@/components/buying/ItemModal";
import { ListEmpty, smallText } from "@/components/buying/parts";

const SHOWN = 100;
const units = (i: BuyingItem) => (i.units.length ? i.units.map((u) => unitText(u.name, u.factor)).join(", ") : null);

export default function BuyingItemsPage() {
  const { items, error, reload } = useBuyingItems();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<BuyingItem | null>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (items ?? []).filter((i) => words.every((w) => i.name.toLowerCase().includes(w)));
  return (
    <Frame title="Items">
      <Hint>Say how you buy each item: the box or bunch it comes in, which supplier comes first, and how its bills are checked. Your stock keeps counting single pieces.</Hint>
      {!items ? (
        error ? <LoadFailed what="your items" onRetry={reload} /> : <TableSkeleton rows={6} cols={3} />
      ) : items.length === 0 ? (
        <ListEmpty title="Nothing to buy yet" text="Ingredients and products with stock show here. Add them under Inventory or Products first." />
      ) : (
        <>
          <div className="mb-4 max-w-sm">
            <Input label="Find an item" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {found.length === 0 ? (
            <ListEmpty title="Nothing found" text="Try another part of the name." />
          ) : (
            <>
              <CardList>
                {found.slice(0, SHOWN).map((i) => (
                  <CardListItem key={i.id} onOpen={() => setOpen(i)} openLabel={`Open ${i.name}`}>
                    <div className="truncate text-[15px] font-semibold text-text-primary dark:text-zinc-100">{i.name}</div>
                    <div className={smallText}>
                      Counted by {i.unit}
                      {units(i) ? `, bought by ${units(i)}` : ""}
                    </div>
                  </CardListItem>
                ))}
              </CardList>
              <Table className="hidden md:block [&_td.text-end]:whitespace-nowrap">
                <THead>
                  <TR>
                    <TH className="text-start">Item</TH>
                    <TH className="text-start">Kind</TH>
                    <TH className="text-start">Counted by</TH>
                    <TH className="text-start">Also bought by</TH>
                    <TH className="w-28"></TH>
                  </TR>
                </THead>
                <TBody>
                  {found.slice(0, SHOWN).map((i) => (
                    <TR key={i.id}>
                      <TD className="font-semibold text-text-primary dark:text-zinc-100">{i.name}</TD>
                      <TD>{i.product ? "Product" : "Ingredient"}</TD>
                      <TD>{i.unit}</TD>
                      <TD>{units(i) ?? <span className="text-text-muted">Only single pieces</span>}</TD>
                      <TD className="text-end">
                        <Button size="sm" onClick={() => setOpen(i)} aria-label={`Open ${i.name}`}>
                          Open
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {found.length > SHOWN && <p className={`mt-3 ${smallText}`}>The first {SHOWN} of {countText(found.length)}. Type a name to find the others.</p>}
            </>
          )}
        </>
      )}
      {open && <ItemModal item={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </Frame>
  );
}
