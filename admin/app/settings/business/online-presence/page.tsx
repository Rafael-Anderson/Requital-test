"use client";

import ActionBar from "@/components/phone/ActionBar";
import { useEffect, useState } from "react";
import { Camera, Check, Ghost, MessageCircle, Music2, Pin, Play, Send, Users, X } from "lucide-react";
import { getShop, updateShop } from "@/lib/api";
import { SOCIAL_PLATFORMS, type Shop, type SocialPlatform } from "@/lib/types";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Card from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import PageShell from "@/components/ui/PageShell";
import SettingsContentSkeleton, { SettingsLoadFailed } from "@/components/SettingsContentSkeleton";
import { normalizeSocialUrl, readSocialLinks, socialUrlProblem } from "@/lib/social-links";

// lucide-react has no brand/social icons (removed upstream for trademark
// reasons — confirmed against the installed version) — these are generic
// icons that loosely evoke each platform instead of a logo mark.
const PLATFORM_META: Record<SocialPlatform, { label: string; icon: typeof Camera }> = {
  instagram: { label: "Instagram", icon: Camera },
  facebook: { label: "Facebook", icon: Users },
  tiktok: { label: "TikTok", icon: Music2 },
  telegram: { label: "Telegram", icon: Send },
  snapchat: { label: "Snapchat", icon: Ghost },
  x: { label: "X (Twitter)", icon: X },
  threads: { label: "Threads", icon: MessageCircle },
  youtube: { label: "YouTube", icon: Play },
  pinterest: { label: "Pinterest", icon: Pin },
};

export default function OnlinePresencePage() {
  const [shop, setShop] = useState<Shop | null>(null);
  const [enabled, setEnabled] = useState<Set<SocialPlatform>>(new Set());
  const [urls, setUrls] = useState<Partial<Record<SocialPlatform, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<SocialPlatform, string>>>({});
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  // Try again bumps `reloadKey`; a failed request ends in an error with Try
  // again, never the skeleton for good.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    getShop()
      .then((s) => {
        if (!live) return;
        setLoadError(null);
        setShop(s);
        // Only known platforms, whatever shape the row is in: a legacy
        // JSON-string value used to turn into "platforms" 0, 1, 2... that the
        // page could not show, and Save then refused without a word.
        const links = readSocialLinks(s.socialLinks);
        setEnabled(new Set(Object.keys(links) as SocialPlatform[]));
        setUrls(links);
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "Failed to load settings");
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  function toggle(platform: SocialPlatform) {
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(platform)) {
        next.delete(platform);
        setUrls((u) => {
          const { [platform]: _removed, ...rest } = u;
          return rest;
        });
        setErrors((e) => {
          const { [platform]: _removed, ...rest } = e;
          return rest;
        });
      } else {
        next.add(platform);
      }
      return next;
    });
  }

  async function handleSave() {
    const nextErrors: Partial<Record<SocialPlatform, string>> = {};
    const socialLinks: Record<string, string> = {};
    const normalised: Partial<Record<SocialPlatform, string>> = {};
    for (const platform of SOCIAL_PLATFORMS) {
      if (!enabled.has(platform)) continue;
      const url = normalizeSocialUrl(platform, urls[platform] ?? "");
      if (url === null) {
        nextErrors[platform] = "Enter a link or an @handle, or switch this platform off";
        continue;
      }
      const problem = socialUrlProblem(platform, url, PLATFORM_META[platform].label);
      if (problem) nextErrors[platform] = problem;
      normalised[platform] = url;
      socialLinks[platform] = url;
    }
    setUrls((u) => ({ ...u, ...normalised }));
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast("Some links need fixing. Check the highlighted fields.", "error");
      return;
    }

    setSaving(true);
    try {
      const saved = await updateShop({ socialLinks });
      const links = readSocialLinks(saved.socialLinks);
      setEnabled(new Set(Object.keys(links) as SocialPlatform[]));
      setUrls(links);
      toast("Social links saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save online presence", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!shop) {
    return loadError ? (
      <SettingsLoadFailed
        onRetry={() => {
          setLoadError(null);
          setReloadKey((k) => k + 1);
        }}
      />
    ) : (
      <SettingsContentSkeleton />
    );
  }

  return (
    // "wide", not "form" — same PageShell variant-misclassification as
    // Business Information: this page's own Cards manage real
    // sm:grid-cols-4 (platform toggles) and lg:grid-cols-3 (social link
    // inputs) grids that a max-w-3xl outer cap left cramped into far fewer
    // effective columns' worth of width.
    <PageShell variant="wide">
      <div className="space-y-4">
      <Card>
        <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50 mb-1">Platforms</h3>
        <p className="text-xs text-text-faint mb-3">
          Toggle the platforms you&apos;re active on to add a link for each.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {SOCIAL_PLATFORMS.map((platform) => {
            const { label, icon: Icon } = PLATFORM_META[platform];
            const active = enabled.has(platform);
            return (
              <button
                key={platform}
                type="button"
                onClick={() => toggle(platform)}
                className={`flex flex-col items-center justify-center gap-2 rounded-lg border p-4 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-black/40 dark:border-white/40 bg-black/[0.02] dark:bg-white/[0.03] text-black dark:text-white"
                    : "border-border dark:border-white/15 text-text-muted hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                }`}
              >
                <Icon className="size-5" strokeWidth={1.5} />
                {label}
              </button>
            );
          })}
        </div>
      </Card>

      {enabled.size > 0 && (
        <Card>
          <h3 className="text-[15px] font-bold text-text-primary dark:text-zinc-50 mb-3">Social Media Links</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {SOCIAL_PLATFORMS.filter((p) => enabled.has(p)).map((platform) => (
              <Input
                key={platform}
                label={PLATFORM_META[platform].label}
                placeholder="https:// or @handle"
                value={urls[platform] ?? ""}
                onChange={(e) => {
                  setUrls((u) => ({ ...u, [platform]: e.target.value }));
                  setErrors((err) => ({ ...err, [platform]: undefined }));
                }}
                error={errors[platform]}
              />
            ))}
          </div>
        </Card>
      )}

      <ActionBar>
        <Button variant="primary" onClick={handleSave} disabled={saving}>
          <Check className="size-4 inline -mt-0.5 me-1" />
          Save changes
        </Button>
      </ActionBar>
      </div>
    </PageShell>
  );
}
