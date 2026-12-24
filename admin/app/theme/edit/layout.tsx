"use client";

import BackButton from "@/components/ui/BackButton";
import ThemeTabs from "@/components/ThemeTabs";
import PageTitle from "@/components/ui/PageTitle";
import { useLiveTheme } from "@/lib/useLiveTheme";

// The classic look's settings, for a shop that has not published a theme. Once it has, the theme builder
// owns the look and only the shop's name and contact details are left here.
export default function ThemeEditLayout({ children }: { children: React.ReactNode }) {
  const live = useLiveTheme();
  return (
    <div>
      <BackButton href="/theme" />
      <PageTitle className="text-2xl font-semibold mb-1">{live ? "Shop name and contact" : "Edit classic look"}</PageTitle>
      <p className="text-sm text-text-muted mb-6">
        {live ? "Shown on your shop, on order pages and in Google." : "What your customers see on your shop. A change is live as soon as you save it."}
      </p>
      {!live && <ThemeTabs />}
      {children}
    </div>
  );
}
