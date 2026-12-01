"use client";

import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";

// Written from Udora's seller API documentation. Where the docs are silent (the
// place to register the webhook URL and signing secret) the guide says so and
// points the merchant at Udora support rather than inventing a menu path.
const STEPS = [
  {
    title: "Create an API token in Udora",
    body: "Sign in to your Udora seller account, open Profile, then API integration, and press Create token. Udora shows the token once. Copy it straight away. Refreshing the token in Udora stops the old one working, so paste the new one here if you ever refresh it.",
  },
  {
    title: "Paste it here and connect",
    body: "Paste the token into API token on this card, pick the branch Udora orders should go to, and press Connect. If the token sees more than one Udora shop, link the ones that belong to this Requital shop, each to its branch, with a name you will recognise on your orders. A shop in another Udora account needs its own connection (its own token).",
  },
  {
    title: "Give Udora your webhook address",
    body: "Copy the webhook address shown on this card into the webhook setting of your Udora seller account. If you also set a signing secret there, paste the same secret into Webhook signing secret here. Udora's documentation does not say where this setting lives in the seller account: if you cannot find it, ask Udora support to set the address and secret for your shop.",
  },
  {
    title: "Check it",
    body: "Press Test connection, then Preview on a linked shop: it shows how your recent Udora orders would look in Requital without importing or changing anything. Then send Udora's test event to your webhook address (Udora support can do this too). New Udora orders appear on your Orders page tagged with the shop's name.",
  },
];

const NOTES = [
  "Requital also checks Udora for new orders every few minutes, so an order still arrives if a webhook is missed.",
  "Orders keep the prices Udora charged. Udora does not send a delivery fee, so none is added.",
  "Write-back is off until you turn it on, shop by shop. While it is off, Requital never tells Udora anything: accept, refuse and mark orders in your Udora account as you do today, and Requital follows their status.",
  "Stock, products and prices are not synced with Udora yet.",
  "To stop syncing, press Disconnect here and remove the webhook address in Udora.",
];

export default function UdoraGuideModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      onClose={onClose}
      size="md"
      title="How to connect Udora"
      footer={(close) => (
        <div className="flex justify-end">
          <Button variant="primary" onClick={close}>
            Got it
          </Button>
        </div>
      )}
    >
      <ol className="space-y-3" data-testid="udora-guide-steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-tint text-xs font-bold text-accent-text dark:bg-accent/15 dark:text-accent">
              {i + 1}
            </span>
            <div>
              <p className="text-sm font-semibold text-text-primary dark:text-zinc-100">{s.title}</p>
              <p className="text-[13px] text-text-secondary dark:text-zinc-300">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <h4 className="mt-5 mb-2 text-[13px] font-semibold text-text-primary dark:text-zinc-100">Good to know</h4>
      <ul className="list-disc space-y-1 ps-5 text-[13px] text-text-secondary dark:text-zinc-300">
        {NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Modal>
  );
}
