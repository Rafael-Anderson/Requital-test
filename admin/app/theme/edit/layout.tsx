import BackButton from "@/components/ui/BackButton";
import ThemeTabs from "@/components/ThemeTabs";
import PageTitle from "@/components/ui/PageTitle";

// The actual tabbed editor (Site Settings / Appearance Color / Advanced) —
// nested under the plain admin-role-guard layout at /theme/layout.tsx.
export default function ThemeEditLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <BackButton href="/theme" />
      <PageTitle className="text-2xl font-semibold mb-1">Edit theme</PageTitle>
      <p className="text-sm text-text-muted mb-6">
        Controls what customers see on your storefront. The admin panel itself always stays teal.
      </p>
      <ThemeTabs />
      {children}
    </div>
  );
}
