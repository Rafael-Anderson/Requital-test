"use client";

import { useState } from "react";
import MapPicker from "@/components/MapPicker";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import InlineErrorMessage from "@/components/ui/InlineErrorMessage";
import { saveDropoffPin, searchDropoffLocation, type DropoffSearchResult } from "@/lib/api";

// Shown when the delivery address cannot be found on the map (External Delivery
// > Calculate), and from the order's "Address not verified" notice. The merchant
// either searches another text or drops the pin; the point is saved on the order
// (the address then counts as verified) and every later quote uses it.
export default function DropoffPinPicker({
  orderId,
  initialQuery = "",
  heading = "We couldn't find this address on the map",
  onSaved,
}: {
  orderId: number;
  initialQuery?: string;
  heading?: string;
  onSaved: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<DropoffSearchResult[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [pinLabel, setPinLabel] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function handleSearch() {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const found = await searchDropoffLocation(orderId, query.trim());
      setResults(found);
      if (found.length === 1) choose(found[0]);
    } catch (err) {
      setResults(null);
      setSearchError(err instanceof Error ? err.message : "Search failed. Try again");
    } finally {
      setSearching(false);
    }
  }

  function choose(r: DropoffSearchResult) {
    setPin({ latitude: r.latitude, longitude: r.longitude });
    setPinLabel(r.displayName);
  }

  async function handleSave() {
    if (!pin) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveDropoffPin(orderId, pin.latitude, pin.longitude);
      onSaved();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save the location");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-4" data-testid="dropoff-pin-picker">
      <div>
        <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{heading}</p>
        <p className="text-xs text-text-muted mt-1">
          Search another address or area, or move the pin to the delivery point, then save it.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSearch();
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            label="Search another address"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="For example: International City, Dubai"
          />
        </div>
        <Button type="submit" variant="secondary" loading={searching} disabled={searching || !query.trim()}>
          Search
        </Button>
      </form>
      {searchError && <InlineErrorMessage>{searchError}</InlineErrorMessage>}
      {results && results.length === 0 && (
        <p className="text-sm text-text-muted">Nothing found for that search. Try a nearby landmark, or place the pin on the map.</p>
      )}
      {results && results.length > 1 && (
        <ul className="space-y-1" aria-label="Search results">
          {results.map((r) => (
            <li key={`${r.latitude},${r.longitude}`}>
              <button
                type="button"
                onClick={() => choose(r)}
                className="w-full rounded-md border border-border dark:border-white/10 px-3 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/5"
              >
                {r.displayName}
              </button>
            </li>
          ))}
        </ul>
      )}
      <MapPicker
        latitude={pin?.latitude ?? null}
        longitude={pin?.longitude ?? null}
        onPick={(coords, address) => {
          setPin(coords);
          setPinLabel(address);
        }}
      />
      {pin && (
        <p className="text-xs text-text-muted" data-testid="dropoff-pin-chosen">
          Chosen point: {pinLabel ?? `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`}
        </p>
      )}
      {saveError && <InlineErrorMessage>{saveError}</InlineErrorMessage>}
      <div className="flex justify-end">
        <Button variant="primary" onClick={handleSave} disabled={!pin || saving} loading={saving}>
          Save location
        </Button>
      </div>
    </div>
  );
}
