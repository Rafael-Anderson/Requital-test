"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShop } from "@/lib/shop-context";
import { useAuth } from "@/lib/auth";
import { createMyAddress, deleteMyAddress, listMyAddresses, updateMyAddress } from "@/lib/api";
import type { CustomerAddress } from "@/lib/types";
import { FIELD_CLASS, TEXTAREA_CLASS, BUTTON_PRIMARY_CLASS, BUTTON_OUTLINE_CLASS } from "@/lib/form-styles";
import StorefrontPageShell from "@/components/StorefrontPageShell";
import MapPicker from "@/components/MapPicker";
import RegionSelect from "@/components/checkout/RegionSelect";
import { useT, comma, useLanguage } from "@/lib/i18n";

interface AddressFormState {
  label: string;
  address: string;
  regionId: number | null;
  area: string;
  latitude: number | null;
  longitude: number | null;
}

const EMPTY_FORM: AddressFormState = { label: "", address: "", regionId: null, area: "", latitude: null, longitude: null };

export default function AddressesPage() {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { shopSlug, shopBasePath } = useShop();
  const { customer, loading: authLoading } = useAuth();

  const [addresses, setAddresses] = useState<CustomerAddress[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<AddressFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!authLoading && !customer) router.replace(`${shopBasePath}/account/login`);
  }, [authLoading, customer, shopBasePath, router]);

  function refresh() {
    return listMyAddresses(shopSlug)
      .then(setAddresses)
      .catch((err) => setError(err instanceof Error ? err.message : t("Failed to load addresses")));
  }

  useEffect(() => {
    if (customer) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopSlug, customer]);

  function startNew() {
    setForm(EMPTY_FORM);
    setEditingId("new");
  }

  function startEdit(address: CustomerAddress) {
    setForm({
      label: address.label ?? "",
      address: address.address,
      regionId: address.regionId ?? null,
      area: address.area ?? "",
      latitude: address.latitude ?? null,
      longitude: address.longitude ?? null,
    });
    setEditingId(address.id);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        label: form.label || undefined,
        address: form.address,
        regionId: form.regionId ?? undefined,
        area: form.area || undefined,
        latitude: form.latitude ?? undefined,
        longitude: form.longitude ?? undefined,
      };
      if (editingId === "new") {
        await createMyAddress(shopSlug, payload);
      } else if (editingId) {
        await updateMyAddress(shopSlug, editingId, payload);
      }
      setEditingId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save this address"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteMyAddress(shopSlug, id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not delete this address"));
    }
  }

  if (authLoading || !customer) {
    return <p className="text-zinc-500">{t("Loading…")}</p>;
  }

  return (
    <StorefrontPageShell variant="medium">
      <Link href={`${shopBasePath}/account`} className="tap text-sm text-zinc-500 hover:text-accent-text mb-3 inline-block">
        {t("← Back to account")}
      </Link>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-semibold">{t("Saved addresses")}</h1>
        {editingId === null && (
          <button onClick={startNew} className={`h-9 max-md:h-11 px-3 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}>
            {t("+ Add address")}
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

      {editingId !== null && (
        <form onSubmit={handleSave} className="rounded-lg border border-black/10 p-4 space-y-3 mb-4">
          <div>
            <label className="text-sm font-medium block mb-1">{t("Label (optional)")}</label>
            <input
              value={form.label}
              onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
              placeholder={t("e.g. Home, Office")}
              className={FIELD_CLASS}
            />
          </div>
          <MapPicker
            shopSlug={shopSlug}
            addressQuery={form.address}
            latitude={form.latitude}
            longitude={form.longitude}
            onPick={(coords, address) =>
              setForm((f) => ({
                ...f,
                latitude: coords.latitude,
                longitude: coords.longitude,
                address: address ?? f.address,
              }))
            }
          />
          <div>
            <label className="text-sm font-medium block mb-1">{t("Address")}</label>
            <textarea
              required
              rows={2}
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              className={TEXTAREA_CLASS}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <RegionSelect value={form.regionId} onChange={(regionId) => setForm((f) => ({ ...f, regionId }))} />
            <div>
              <label className="text-sm font-medium block mb-1">{t("Area (optional)")}</label>
              <input value={form.area} onChange={(e) => setForm((f) => ({ ...f, area: e.target.value }))} className={FIELD_CLASS} />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className={BUTTON_PRIMARY_CLASS}>
              {saving ? t("Saving…") : t("Save address")}
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className={`h-10 max-md:h-11 px-4 rounded-lg text-sm cursor-pointer ${BUTTON_OUTLINE_CLASS}`}
            >
              {t("Cancel")}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {addresses?.length === 0 && editingId === null && (
          <p className="text-zinc-500">{t("No saved addresses yet.")}</p>
        )}
        {addresses?.map((a) => (
          <div key={a.id} className="rounded-lg border border-black/10 p-4 flex justify-between gap-3">
            <div className="min-w-0">
              {a.label && <p className="font-medium"><bdi>{a.label}</bdi></p>}
              <p className="text-sm text-zinc-600"><bdi>{a.address}</bdi></p>
              <p className="text-xs text-zinc-500">
                {[a.area, language === "ar" ? a.region?.nameAr : a.region?.nameEn].filter(Boolean).join(comma(language))}
              </p>
            </div>
            <div className="flex flex-col gap-1 shrink-0">
              <button onClick={() => startEdit(a)} className="text-xs text-accent-text hover:underline cursor-pointer">
                {t("Edit")}
              </button>
              <button onClick={() => handleDelete(a.id)} className="text-xs text-red-600 hover:underline cursor-pointer">
                {t("Delete")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </StorefrontPageShell>
  );
}
