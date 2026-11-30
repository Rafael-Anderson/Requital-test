"use client";

import Modal from "@/components/ui/Modal";
import Button from "@/components/ui/Button";

const STEPS = [
  {
    title: "Install Requital from the Shopify App Store",
    body: "Open the Requital listing in the Shopify App Store and press Install. Shopify shows what Requital may do: read your orders and mark them fulfilled or cancelled. Approve it.",
  },
  {
    title: "Get a link code here",
    body: "Press Get link code on this card. Pick the outlet your Shopify orders should go to if you have more than one. The code works once and expires after 15 minutes.",
  },
  {
    title: "Enter the code in Shopify",
    body: "Shopify opens Requital inside your Shopify admin after the install (you can also find it under Apps). Enter the code there and press Link store.",
  },
  {
    title: "Your orders arrive",
    body: "Requital imports your orders from the last 60 days, and every new Shopify order appears on your Orders page with a Shopify tag.",
  },
];

const NOTES = [
  "Orders keep the prices, tax and delivery fee Shopify charged. To change items, edit the order in Shopify and the change comes through.",
  "Marking an order Delivered in Requital marks it fulfilled in Shopify.",
  "When you cancel a Shopify order in Requital you choose whether to cancel it in Shopify too. Requital never refunds anyone.",
  "Stock is not changed by Shopify orders yet.",
  "To stop syncing, press Disconnect here and also remove the app in your Shopify admin. Removing the app in Shopify also stops syncing.",
];

export default function ShopifyGuideModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      onClose={onClose}
      size="md"
      title="How to connect Shopify"
      footer={(close) => (
        <div className="flex justify-end">
          <Button variant="primary" onClick={close}>
            Got it
          </Button>
        </div>
      )}
    >
      <ol className="space-y-3" data-testid="shopify-guide-steps">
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
