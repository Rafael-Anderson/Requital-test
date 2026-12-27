"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { canOpen, isAdminOrManager } from "@/lib/access";
import BackButton from "@/components/ui/BackButton";
import SettingsAbout from "@/components/SettingsAbout";
import SettingsNav from "@/components/SettingsNav";
import SettingsContentSkeleton from "@/components/SettingsContentSkeleton";
import { SETTINGS_GROUPS } from "@/lib/settings-registry";
import PageTitle from "@/components/ui/PageTitle";

const OWN_PAGES: Record<string, string> = { "/settings/security": "Security", "/settings/notifications": "Notifications" };

// Admin and Store manager (which pages, page by page, is lib/access.ts), with two exceptions that are about the signed-in person: /settings/security (password,
// sessions, two-factor) and /settings/notifications (new orders on this phone). Every role
// that works in the shop reaches them. Their endpoints are scoped to the caller server-side.
// Anyone else gets bounced home from anything else, and (unlike the
// original gate, which only hid the page for a user it already knew was
// not an admin) nothing under here renders until the user is known to be an
// admin, so a new settings page can never mount and fetch for the wrong
// role. UX redirect only; every endpoint behind these pages (shop, outlets,
// branch users, jobs, webhook-log) is independently @Roles('admin')-gated
// server-side regardless of what this check does.
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const own = OWN_PAGES[pathname] && canOpen(user, pathname) ? OWN_PAGES[pathname] : null;

  useEffect(() => {
    if (!loading && user && !isAdminOrManager(user) && !own) router.replace("/");
  }, [loading, user, own, router]);

  // While the session resolves, render the chrome and a skeleton instead of
  // nothing, but never the page itself: no settings page may mount (and fetch)
  // before the user is known to be an admin.
  const resolving = loading && !user;

  if (!isAdminOrManager(user) && !resolving) {
    if (!own) return null;
    return (
      <div className="page-transition">
        <BackButton href="/" />
        <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50 mb-[18px]">{own}</PageTitle>
        <SettingsAbout />
        {children}
      </div>
    );
  }

  // The landing page is the hub, and the outlet editor has its own sidebar;
  // a second one beside it would squeeze the form.
  const isOutletEditor = /^\/settings\/outlets\/[^/]+/.test(pathname);
  // On a phone the list is the whole first page and each setting opens on its own
  // (settings/page.tsx), so the title there names the page, not the section.
  const label = SETTINGS_GROUPS.flatMap((g) => g.pages).find((p) => p.href === pathname)?.label;
  const showNav = pathname !== "/settings" && !isOutletEditor;
  const body = resolving ? <SettingsContentSkeleton /> : children;

  return (
    <div className="page-transition">
      <BackButton href={pathname === "/settings" ? "/" : "/settings"} />
      <PageTitle className="text-2xl font-extrabold tracking-[-0.015em] text-text-primary dark:text-zinc-50 mb-[18px]" phone={label}>Settings</PageTitle>
      {showNav ? (
        // Two columns from md up. A phone shows the page alone.
        <div className="md:overflow-x-auto">
          <div className="md:flex md:gap-8">
            <SettingsNav />
            <div className="min-w-0 md:flex-1">
              <SettingsAbout />
              {body}
            </div>
          </div>
        </div>
      ) : (
        body
      )}
    </div>
  );
}
