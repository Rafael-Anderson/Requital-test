import Link from "next/link";
import RequitalLogo from "@/components/brand/RequitalLogo";
import PageTitle from "@/components/ui/PageTitle";

// Admin 404 (admin.requital.io only; storefronts have their own branded
// not-found pages and never render this one).
export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="text-center">
        <RequitalLogo variant="wordmark-r" className="mx-auto mb-8 h-8 w-auto" />
        <PageTitle className="text-2xl font-bold text-text-primary dark:text-zinc-50">Page not found</PageTitle>
        <p className="mt-2 text-sm text-text-muted">This page does not exist or has moved.</p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
        >
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}
