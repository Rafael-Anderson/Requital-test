import type { Metadata } from "next";
import Link from "next/link";
import PageShell from "@/components/ui/PageShell";
import RequitalLogo from "@/components/brand/RequitalLogo";
import { BACKUP_RETENTION_TEXT, PRIVACY_LAST_UPDATED, RAW_PAYLOAD_RETENTION_DAYS, SUPPORT_EMAIL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy policy | Requital",
  description: "How Requital handles merchant and customer data, including data from the Requital Shopify app.",
};

// Public page (no sign-in): linked from the Shopify App Store listing, the
// embedded Shopify app and the support page. DRAFT legal text for the owner to
// review; the facts below describe what the code does today.

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-8 mb-2 text-lg font-bold text-text-primary dark:text-zinc-50">{children}</h2>;
}

export default function PrivacyPage() {
  return (
    <PageShell variant="form">
      <article className="text-[15px] leading-relaxed text-text-secondary dark:text-zinc-300">
        <RequitalLogo variant="wordmark-r" className="mb-8 h-7 w-auto" />
        <div role="note" className="mb-6 rounded-[10px] bg-warning-bg px-4 py-3 text-sm text-warning-text dark:bg-amber-500/15 dark:text-amber-400">
          Draft for review. This text has not been approved yet and may change before it takes effect.
        </div>
        <h1 className="text-2xl font-bold text-text-primary dark:text-zinc-50">Privacy policy</h1>
        <p className="mt-1 text-sm text-text-muted">Last updated {PRIVACY_LAST_UPDATED}</p>

        <p className="mt-4">
          Requital is an order management service for florists and gift shops. This policy explains what data Requital processes
          when a merchant uses Requital, including the Requital app for Shopify, why, how long it is kept and how it is deleted.
          For data of their own customers, the merchant is the controller and Requital processes it on the merchant&apos;s behalf.
        </p>

        <H2>Data we process from Shopify</H2>
        <p>When a merchant installs the Requital app in their Shopify store and links it to their Requital shop, Requital receives:</p>
        <ul className="mt-2 list-disc space-y-1 ps-5">
          <li>
            Order details: order number and identifiers, dates, line items (title, variant, SKU, quantity, price, discount, tax),
            subtotal, delivery fee, tax, discounts, total, currency, payment and fulfilment status, payment method names, the order
            note and order attributes (for example a gift message or delivery date).
          </li>
          <li>Customer details on those orders: name, email address, phone number and the Shopify customer ID.</li>
          <li>The shipping address and the delivery contact on the order (name and phone).</li>
          <li>The store&apos;s myshopify.com address and store name, and an access token that lets Requital read orders and mark them fulfilled or cancelled.</li>
        </ul>
        <p className="mt-2">
          Requital does not copy the billing address onto its orders, does not receive payment card details, and does not read
          products, inventory or customers beyond the orders listed above.
        </p>

        <H2>Why we process it</H2>
        <ul className="list-disc space-y-1 ps-5">
          <li>To show each Shopify order in the merchant&apos;s Requital dashboard so the merchant can prepare and deliver it.</li>
          <li>To mark an order fulfilled in Shopify when it is delivered, and to cancel it in Shopify when the merchant chooses to.</li>
          <li>To keep the merchant&apos;s own customer records in Requital so they can contact the customer about the order.</li>
        </ul>
        <p className="mt-2">
          Requital does not sell personal data, does not use it to advertise, and does not use it to train models. Requital does not
          send marketing to a merchant&apos;s customers; any marketing a merchant sends from Requital requires that customer&apos;s recorded consent.
        </p>

        <H2>How long we keep it</H2>
        <ul className="list-disc space-y-1 ps-5">
          <li>Orders are kept in the merchant&apos;s Requital account as business records while the merchant uses Requital.</li>
          <li>Raw messages received from Shopify are kept for {RAW_PAYLOAD_RETENTION_DAYS} days for troubleshooting, then their contents are deleted.</li>
          <li>
            Access tokens are deleted when the merchant disconnects Shopify in Requital or uninstalls the app in Shopify.
          </li>
          <li>Nightly backups are kept for {BACKUP_RETENTION_TEXT}; deleted data leaves the backups within that period.</li>
        </ul>

        <H2>Deletion and privacy requests</H2>
        <ul className="list-disc space-y-1 ps-5">
          <li>
            When a store uninstalls the app, Shopify sends a shop deletion request 48 hours later. Requital then removes the
            customer personal data (names, contact details, addresses, notes and gift messages) from every order imported from that
            store, and deletes the store details, tokens and stored messages. The order amounts and dates are kept as the
            merchant&apos;s business records.
          </li>
          <li>When a customer asks a store to delete their data, Shopify tells Requital and Requital removes that customer&apos;s personal data from the orders imported from that store.</li>
          <li>When a customer asks a store for their data, Requital tells the merchant which orders hold it so the merchant can answer.</li>
          <li>Requital completes these requests within 30 days, except where the law requires a record to be kept.</li>
        </ul>

        <H2>Security</H2>
        <p>
          Data is sent over HTTPS. Access tokens and other credentials are encrypted at rest. Access is limited to the merchant&apos;s
          own staff accounts, with roles, optional two-factor sign-in and an activity log; Requital staff access is limited to the
          people who operate the service and is recorded. Test data is kept apart from live data.
        </p>

        <H2>Reading supplier invoices (Scan to Stock)</H2>
        <p>
          When a merchant uses Scan to Stock with AI reading switched on, the photo or PDF of the supplier invoice or receipt is sent to
          Anthropic (the Claude API) so the line items can be read. Before a photo is sent it is turned upright and its metadata, such as
          location, is removed. Nothing else about the shop or its customers is sent with it. A merchant can switch AI reading off in
          Scan settings; the document is then read on Requital&apos;s own servers only.
        </p>
        <ul className="mt-2 list-disc space-y-1 ps-5">
          <li>
            Anthropic states that it does not retain API prompts and answers by default, may keep content its safety systems flag
            for up to 2 years, and does not use API data to train models without permission.
          </li>
          <li>
            Requital keeps the uploaded photo or PDF in the merchant&apos;s file storage as the record behind the stock that was received.
            It is not deleted automatically; it stays while the merchant uses Requital.
          </li>
          <li>
            For each AI reading Requital records only the time, the number of pages, token counts, an estimated cost and whether it
            worked. No text or image from the document is kept in that record.
          </li>
        </ul>

        <H2>People who receive a gift</H2>
        <ul className="list-disc space-y-1 ps-5">
          <li>
            When a shopper sends a gift, the shop keeps the name, phone number and address of the person who receives it, and the
            card message, to deliver that order. They are never used for marketing, and neither the shop&apos;s campaigns nor
            its advertising tools receive them.
          </li>
          <li>
            A shopper with an account can save the people they send gifts to and dates such as a birthday (day and month, no
            year). Reminders of those dates go only to the shopper, by email, only when the shopper asked for them, and every
            email has a link to stop.
          </li>
          <li>
            These details are part of the shopper&apos;s own data: they are in the copy a shopper can download, and deleting the
            account deletes the saved people and clears them from finished orders. A person who received a gift can ask the shop,
            or Requital, to remove their details.
          </li>
        </ul>

        <H2>The phone app</H2>
        <ul className="list-disc space-y-1 ps-5">
          <li>
            Rider location: when a rider agrees, their phone reports where it is from the moment they pick an order up until the
            delivery ends, also with the screen off. Only the shop they work for sees it. Requital keeps only the newest place, no
            route, deletes it when the delivery ends and never keeps it longer than one hour. A rider can refuse and still deliver.
          </li>
          <li>
            Alerts: when a person turns alerts on, Requital keeps an address for that phone until they turn them off or sign out.
            Alerts are delivered by Google (Android), Apple (iPhone) or the browser maker, and never contain a customer&apos;s name,
            phone number, address or an amount.
          </li>
          <li>
            Deliveries on a rider&apos;s phone: so that a rider can carry on with no signal, the app keeps their current deliveries on
            the phone, encrypted, for one day at most. Signing out deletes them.
          </li>
          <li>Fingerprint and face are checked by the phone itself. Requital never receives them.</li>
        </ul>

        <H2>Service providers</H2>
        <p>
          Requital uses service providers to host the service, store backups, send email and WhatsApp notifications, and read supplier
          invoices for Scan to Stock (Anthropic). Alerts on a phone are delivered by Google (Firebase Cloud Messaging) and Apple
          (Apple Push Notification service). They process data only to provide those services to Requital.
        </p>

        <H2>Contact</H2>
        <p>
          Questions or requests about this policy:{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-accent-text hover:underline dark:text-accent">
            {SUPPORT_EMAIL}
          </a>
          . See also the{" "}
          <Link href="/support" className="font-semibold text-accent-text hover:underline dark:text-accent">
            support page
          </Link>
          .
        </p>
      </article>
    </PageShell>
  );
}
