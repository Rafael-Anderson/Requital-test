"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PenLine } from "lucide-react";
import { getPolicyPages, getShop, updatePolicyPage } from "@/lib/api";
import { POLICY_PAGE_TYPES, POLICY_PAGE_LABELS, type PolicyPage, type PolicyPageType } from "@/lib/types";
import ArabicSection from "@/components/arabic/ArabicSection";
import { useArabicEditor } from "@/lib/useArabicEditor";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import RichTextEditor from "@/components/ui/RichTextEditor";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import SearchEngineListingCard from "@/components/SearchEngineListingCard";
import { draftPolicy } from "@/lib/policy-drafts";
import { useAuth } from "@/lib/auth-context";
import { useGettingReady } from "@/lib/useGettingReady";
import { useStorefrontBaseUrl } from "@/lib/useStorefrontBaseUrl";

// The three a new shop needs before it opens (backend READY_POLICIES).
const NEEDED: PolicyPageType[] = ["TERMS", "PRIVACY", "REFUND"];

function plainText(html: string | null | undefined): string {
  return (html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export default function PolicyPagesSettingsPage() {
  const toast = useToast();
  const [pages, setPages] = useState<PolicyPage[] | null>(null);
  const [selected, setSelected] = useState<PolicyPageType>("TERMS");
  const [draft, setDraft] = useState("");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [isDraft, setIsDraft] = useState(false);
  const gettingReady = useGettingReady();
  const { user } = useAuth();
  const router = useRouter();
  const storefrontBase = useStorefrontBaseUrl();

  function loadDraft(rows: PolicyPage[] | null, type: PolicyPageType) {
    setIsDraft(false);
    const row = rows?.find((p) => p.type === type);
    setDraft(row?.content ?? "");
    setMetaTitle(row?.metaTitle ?? "");
    setMetaDescription(row?.metaDescription ?? "");
  }
  const [saving, setSaving] = useState(false);
  const arabic = useArabicEditor("policypage", pages?.find((p) => p.type === selected)?.id ?? null);

  // Try again bumps `reloadKey`; a failed request ends in an error with Try
  // again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    getPolicyPages()
      .then((rows) => {
        if (!live) return;
        setLoadError(null);
        setPages(rows);
        loadDraft(rows, selected);
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load settings");
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  function selectType(type: PolicyPageType) {
    setSelected(type);
    loadDraft(pages, type);
  }

  // Fills the editor only. Nothing is saved or shown to a customer until the owner presses Save.
  async function startDraft() {
    setDrafting(true);
    try {
      const s = await getShop();
      const phone = s.whatsappNumber ? `${s.whatsappCountryCode ?? ""}${s.whatsappNumber}` : null;
      setDraft(draftPolicy(selected, { name: s.displayName || s.name, email: s.email || user?.email, phone, address: s.address, country: s.country }));
      setIsDraft(true);
    } catch {
      toast("Could not write the draft. Try again.", "error");
    } finally {
      setDrafting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await updatePolicyPage(selected, draft, { metaTitle, metaDescription });
      await arabic.save();
      const rows = (pages ?? []).map((p) =>
        p.type === selected
          ? {
              id: updated.id ?? p.id,
              type: p.type,
              content: updated.content,
              metaTitle: updated.metaTitle ?? null,
              metaDescription: updated.metaDescription ?? null,
              updatedAt: updated.updatedAt,
            }
          : p,
      );
      setPages(rows);
      setIsDraft(false);
      // A new shop goes straight on to the next one it needs.
      const next = gettingReady ? NEEDED.find((type) => !rows.find((p) => p.type === type)?.content) : undefined;
      toast(`${POLICY_PAGE_LABELS[selected]} saved${next ? `. Next: ${POLICY_PAGE_LABELS[next]}` : ""}`);
      if (next && next !== selected) {
        setSelected(next);
        loadDraft(rows, next);
        window.scrollTo({ top: 0 });
      } else if (gettingReady && NEEDED.includes(selected)) router.push("/");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save policy page", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!pages) {
    return loadError ? (
      <SettingsLoadFailed
        onRetry={() => {
          setLoadError(null);
          setReloadKey((k) => k + 1);
        }}
      />
    ) : (
      <SettingsContentSkeleton cards={5} fieldsPerCard={1} />
    );
  }

  return (
    <PageShell variant="wide">
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4 items-start">
        <Card className="p-2">
          <nav className="space-y-1">
            {POLICY_PAGE_TYPES.map((type) => {
              const written = !!pages.find((p) => p.type === type)?.content;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => selectType(type)}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm text-start cursor-pointer transition-colors ${
                    selected === type
                      ? "bg-accent/10 text-accent-text dark:text-accent font-medium"
                      : "hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  <span>{POLICY_PAGE_LABELS[type]}</span>
                  <span
                    className={`size-1.5 rounded-full shrink-0 ${written ? "bg-green-500" : "bg-zinc-300 dark:bg-zinc-600"}`}
                    title={written ? "Published" : "Not written yet"}
                  />
                </button>
              );
            })}
          </nav>
        </Card>

        <div className="space-y-4 min-w-0">
        <Card className="space-y-4">
          <div>
            <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50">{POLICY_PAGE_LABELS[selected]}</h3>
            <p className="text-xs text-text-faint mt-1">
              Publicly viewable on your storefront once saved, and linked from the footer&apos;s Useful Links column.
              Left blank, the footer simply won&apos;t link to it: no broken or empty page.
            </p>
          </div>
          {!plainText(draft) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-accent-tint p-3.5 dark:bg-accent/15">
              <p className="min-w-0 flex-1 basis-60 text-sm text-text-secondary dark:text-zinc-300">Not sure what to write? Start from a text for flower and gift shops and change what is different for you.</p>
              <Button variant="primary" onClick={() => void startDraft()} loading={drafting} className="max-md:min-h-11">
                {!drafting && <PenLine className="size-4" aria-hidden="true" />}
                Write a first draft
              </Button>
            </div>
          )}
          {isDraft && <p className="rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm font-medium text-warning-text dark:bg-amber-500/15 dark:text-amber-300">This is a starting point, not legal advice. Read it and change anything that is not true for your shop. Customers see it after you save.</p>}
          <RichTextEditor label="Content" value={draft} onChange={setDraft} />
        </Card>
        <SearchEngineListingCard
          title={metaTitle}
          onTitleChange={setMetaTitle}
          description={metaDescription}
          onDescriptionChange={setMetaDescription}
          fallbackTitle={POLICY_PAGE_LABELS[selected]}
          fallbackDescription={plainText(draft)}
          baseUrl={storefrontBase}
          path={`/policies/${selected.toLowerCase()}`}
        />
        <ArabicSection editor={arabic} />
        <ActionBar desktop="md:flex md:justify-end">
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </ActionBar>
        </div>
      </div>
    </PageShell>
  );
}
