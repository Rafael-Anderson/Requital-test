"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Checkbox from "@/components/ui/Checkbox";
import MultiCombobox from "@/components/ui/MultiCombobox";
import Select from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { listCollections, listOutlets, pos } from "@/lib/api";
import type { PosSettings } from "@/lib/pos-types";

type Guests = Pick<PosSettings, "guestOrders" | "kioskOn" | "bookingOn" | "bookingAuto" | "bookingMinutes" | "bookingMaxGuests" | "bookingDays" | "bookingNoticeMinutes">;

const HEAD = "mb-2 text-[15px] font-bold text-text-primary dark:text-zinc-50";
const HINT = "mt-1.5 text-xs text-text-faint max-md:text-sm";
const TO = "inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline max-md:text-base dark:text-accent";
const hours = (m: number) => (m < 60 ? `${m} minutes` : `${m / 60} ${m === 60 ? "hour" : "hours"}`);

function Pick({ label, value, list, onChange, children }: { label: string; value: number; list: number[]; onChange: (n: number) => void; children: (n: number) => ReactNode }) {
  // A value set some other way still shows.
  const all = [...new Set([...list, value])].sort((a, b) => a - b);
  return (
    <Select label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {all.map((n) => (
        <option key={n} value={n}>
          {children(n)}
        </option>
      ))}
    </Select>
  );
}

/** What guests can do themselves: order from the table, at a kiosk, and book a table. */
export default function GuestsCard({ restaurant, form, onChange }: { restaurant: boolean; form: Guests; onChange: (next: Partial<Guests>) => void }) {
  const [noHours, setNoHours] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    listOutlets().then((all) => live && setNoHours(all.filter((o) => o.active && !o.businessHours).map((o) => o.name)), () => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <Card>
      <h3 className={HEAD}>Guests order themselves</h3>
      <div className="space-y-5">
        {restaurant && (
          <div>
            <Select label="QR code on the table" value={form.guestOrders} onChange={(e) => onChange({ guestOrders: e.target.value as Guests["guestOrders"] })}>
              <option value="off">Off</option>
              <option value="menu">Guests see the menu</option>
              <option value="ask">Guests order, staff say yes first</option>
              <option value="direct">Guests order, straight to the kitchen</option>
            </Select>
            <p className={HINT}>
              {form.guestOrders === "off"
                ? "Nobody can use the codes."
                : form.guestOrders === "menu"
                  ? "Only to look. They can also call a waiter or ask for the bill."
                  : form.guestOrders === "ask"
                    ? "The till rings. Accept puts it on the bill of the table and sends it to the kitchen."
                    : "Only at a table your staff have opened. At an empty table staff still say yes first, so nobody can order from home."}{" "}
              Guests pay with your staff.
            </p>
          </div>
        )}
        <div>
          <Checkbox label="Kiosk: a tablet where guests order alone" checked={form.kioskOn} onChange={(e) => onChange({ kioskOn: e.target.checked })} />
          <p className={HINT}>Each order gets a number and waits at the till under Bills on hold. They pay there, then the kitchen starts.</p>
        </div>
        {(form.kioskOn || (restaurant && form.guestOrders !== "off")) && <Categories />}
        {restaurant && (
          <div>
            <Checkbox label="Guests can book a table on your website" checked={form.bookingOn} onChange={(e) => onChange({ bookingOn: e.target.checked })} />
            {form.bookingOn && (
              <div className="mt-3 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Pick label="A table is kept for" value={form.bookingMinutes} list={[60, 90, 120, 150, 180, 240]} onChange={(bookingMinutes) => onChange({ bookingMinutes })}>
                    {hours}
                  </Pick>
                  <Pick label="Biggest group" value={form.bookingMaxGuests} list={[2, 4, 6, 8, 10, 12, 16, 20]} onChange={(bookingMaxGuests) => onChange({ bookingMaxGuests })}>
                    {(n) => `${n} guests`}
                  </Pick>
                  <Pick label="How far ahead" value={form.bookingDays} list={[7, 14, 30, 60, 90]} onChange={(bookingDays) => onChange({ bookingDays })}>
                    {(n) => `${n} days`}
                  </Pick>
                  <Pick label="At the latest" value={form.bookingNoticeMinutes} list={[0, 30, 60, 120, 240, 1440]} onChange={(bookingNoticeMinutes) => onChange({ bookingNoticeMinutes })}>
                    {(n) => (n ? `${n === 1440 ? "1 day" : hours(n)} before` : "Any free table, also now")}
                  </Pick>
                </div>
                <Checkbox label="Say yes by itself when a table is free" checked={form.bookingAuto} onChange={(e) => onChange({ bookingAuto: e.target.checked })} />
                <p className={HINT}>Otherwise your staff answer each one. Times come from the opening hours of the branch, the last one an hour before closing. No email or message is sent by itself: staff get a WhatsApp button.</p>
                {noHours.length > 0 && <p className="text-sm font-medium text-warning-text dark:text-amber-300">{noHours.join(", ")}: no opening hours, so nobody can book there. Add them under Settings, Branches.</p>}
                <Link href="/pos/bookings" className={TO}>
                  See the bookings
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        )}
        <Link href="/pos/codes" className={TO}>
          QR codes and links
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}

/** Saved by itself: it is a list, not one of the switches above. */
function Categories() {
  const toast = useToast();
  const [ids, setIds] = useState<string[] | null>(null);
  const [saved, setSaved] = useState("");
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([pos.guestMenu(), listCollections()]).then(
      ([m, c]) => {
        if (!live) return;
        const now = m.collectionIds.map(String);
        setIds(now);
        setSaved(now.join());
        setOptions(c.map(({ id, name }) => ({ value: String(id), label: name })));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  if (!ids) return null;
  async function save() {
    setBusy(true);
    try {
      const now = (await pos.saveGuestMenu(ids!.map(Number))).collectionIds.map(String);
      setIds(now);
      setSaved(now.join());
      toast("Categories saved");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <MultiCombobox label="Categories guests see" value={ids} onChange={setIds} options={options} placeholder="All categories" />
      <p className={HINT}>Leave it empty to show everything on sale.</p>
      {ids.join() !== saved && (
        <Button className="mt-2" disabled={busy} onClick={() => void save()}>
          Save the categories
        </Button>
      )}
    </div>
  );
}
