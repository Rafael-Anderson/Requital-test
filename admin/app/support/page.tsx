import type { Metadata } from "next";
import Link from "next/link";
import PageShell from "@/components/ui/PageShell";
import RequitalLogo from "@/components/brand/RequitalLogo";
import { SUPPORT_EMAIL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Support | Requital",
  description: "Get help with Requital and the Requital app for Shopify.",
};

// Public page (no sign-in): the support URL of the Shopify App Store listing and
// of the embedded Shopify app. DRAFT copy for the owner to review.

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-8 mb-2 text-lg font-bold text-text-primary dark:text-zinc-50">{children}</h2>;
}

export default function SupportPage() {
  return (
    <PageShell variant="form">
      <article className="text-[15px] leading-relaxed text-text-secondary dark:text-zinc-300">
        <RequitalLogo variant="horizontal" className="mb-8 h-8 w-auto" />
        <div role="note" className="mb-6 rounded-[10px] bg-warning-bg px-4 py-3 text-sm text-warning-text dark:bg-amber-500/15 dark:text-amber-400">
          Draft for review. This page has not been approved yet.
        </div>
        <h1 className="text-2xl font-bold text-text-primary dark:text-zinc-50">Support</h1>
        <p className="mt-4">
          Email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-accent-text hover:underline dark:text-accent">
            {SUPPORT_EMAIL}
          </a>{" "}
          with your Requital shop name and, for Shopify questions, your store&apos;s myshopify.com address. We answer on business days.
        </p>

        <H2>Connect your Shopify store</H2>
        <ol className="list-decimal space-y-1 ps-5">
          <li>Install the Requital app from the Shopify App Store and approve its permissions.</li>
          <li>Sign in to Requital as an admin. Open Integrations, Sales channels and press Get link code in the Shopify card.</li>
          <li>Open the Requital app in your Shopify admin (it opens after the install, and stays under Apps), enter the code and press Link store.</li>
        </ol>
        <p className="mt-2">
          The code works once and expires after 15 minutes. Requital imports your orders from the last 60 days, then every new
          order as it is placed.
        </p>

        <H2>Common questions</H2>
        <dl className="space-y-3">
          <div>
            <dt className="font-semibold text-text-primary dark:text-zinc-100">The app says Requital needs access again.</dt>
            <dd>Open the Requital app in your Shopify admin. Opening it reconnects your store. If it keeps happening, reinstall the app.</dd>
          </div>
          <div>
            <dt className="font-semibold text-text-primary dark:text-zinc-100">The code is not accepted.</dt>
            <dd>Codes expire after 15 minutes and work once. Press Get a new code in Requital and enter the new one.</dd>
          </div>
          <div>
            <dt className="font-semibold text-text-primary dark:text-zinc-100">My store is linked to another Requital account.</dt>
            <dd>Disconnect Shopify in that Requital account first, or contact us.</dd>
          </div>
          <div>
            <dt className="font-semibold text-text-primary dark:text-zinc-100">How do I stop syncing?</dt>
            <dd>
              Press Disconnect in the Shopify card in Requital, or uninstall the app in your Shopify admin. Orders already imported stay
              in Requital; see the privacy policy for what is deleted after an uninstall.
            </dd>
          </div>
        </dl>

        <H2>Security</H2>
        <p>
          To report a security problem or a suspected data incident, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-accent-text hover:underline dark:text-accent">
            {SUPPORT_EMAIL}
          </a>{" "}
          with &quot;Security&quot; in the subject. Every report is investigated under Requital&apos;s incident response policy, and affected
          merchants are told what happened and what to do.
        </p>

        <H2>Privacy and data requests</H2>
        <p>
          Read the{" "}
          <Link href="/legal/privacy" className="font-semibold text-accent-text hover:underline dark:text-accent">
            privacy policy
          </Link>{" "}
          to see what data Requital keeps and how it is deleted. Send data requests to {SUPPORT_EMAIL}.
        </p>
      </article>
    </PageShell>
  );
}
